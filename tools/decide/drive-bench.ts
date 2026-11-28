// The driving bench: what Cast's driver costs the server. Run it pinned to one core, as every later change is measured:
//
//   taskset -c 2 bun tools/decide/drive-bench.ts [--cars 8] [--seconds 20]
//
// It prints, in microseconds: one driver's turn (median and 99th percentile; a turn is every third tick, so a car's
// share of a tick is a third of it), a tick with that many driven cars against the same cars parked, the same with the
// steering point decided by its rule, and a route between places on asphalt 50, 100 and 200 m apart, on the lab's
// street grid and on the Miami slice.

import { Driver, route, type CarState } from "../../server/cast/drive.ts";
import type { ArcQuestion } from "../../server/cast/world.ts";
import { BASE } from "../../server/cast/style.ts";
import { scoreTable } from "../../shared/decide/forward.ts";
import type { Profile } from "../../shared/decide/profile.ts";
import { RULE_ARC } from "../../shared/decide/rules.ts";
import type { Table } from "../../shared/decide/table.ts";
import type { CastWorld } from "../../server/cast/world.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { Rng } from "../../shared/rng.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { SIDE, TURN, miamiStreets, seat } from "./streets.ts";
import { lab, type Lab } from "./world.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const q = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : NaN;
};
const r1 = (v: number) => Math.round(v * 10) / 10;

/** A grid of streets 10 m wide every 48 m, open ground between: room for many cars to drive at once. */
export function grid(): Lab {
  const n = SIDE / 4 + 1, ground = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if ((i * 4 + 1) % 48 < 10 || (j * 4 + 1) % 48 < 10) ground[j * n + i] = GROUND_CLASS.ASPHALT;
  return lab(flatMap(SIDE / 64, { ground }), 1);
}

/** Places on asphalt `far` metres apart, drawn from `rng`. */
function pairs(w: CastWorld, rng: Rng, far: number, n: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (let tries = 0; out.length < n && tries < n * 400; tries++) {
    const x = rng.range(20, w.sizeX - 20), z = rng.range(20, w.sizeZ - 20), a = rng.float() * 2 * Math.PI;
    const gx = x + Math.sin(a) * far, gz = z + Math.cos(a) * far;
    if (gx < 20 || gz < 20 || gx > w.sizeX - 20 || gz > w.sizeZ - 20) continue;
    if (w.ground(x, z) !== GROUND_CLASS.ASPHALT || w.ground(gx, gz) !== GROUND_CLASS.ASPHALT || w.blocked(x, z, 1.4) || w.blocked(gx, gz, 1.4)) continue;
    out.push([x, z, gx, gz]);
  }
  return out;
}

/** Microseconds of a route at each distance: median, 99th percentile, and how many found none. */
function routes(name: string, w: CastWorld): void {
  const rng = new Rng(7);
  for (const far of [50, 100, 200]) {
    const list = pairs(w, rng, far, 60), times: number[] = [];
    let none = 0;
    for (const [x, z, gx, gz] of list) {
      route(w, x, z, gx, gz);
      const from = performance.now();
      if (!route(w, x, z, gx, gz)) none++;
      times.push((performance.now() - from) * 1000);
    }
    console.log(`a route of ${far} m on ${name}: ${r1(q(times, 0.5))} µs, 99th percentile ${r1(q(times, 0.99))}, of ${list.length}; none found ${none}`);
  }
}

/** `cars` cars on the grid driving between far places for `seconds`, or parked there: tick times, and the drivers' turns. */
function drive(cars: number, seconds: number, driven: boolean, arc = "off"): { tick: number[]; turn: number[]; asked: number } {
  const w = grid(), h = w.host, cw = h.cast.cast.world, ents = w.world.ents, rng = new Rng(3);
  h.decide.set(`drive.arc=${arc}`);
  const list: { e: number; d: Driver; gx: number; gz: number }[] = [];
  for (const [x, z, gx, gz] of pairs(cw, rng, 160, cars * 4)) {
    if (list.length >= cars || list.some((c) => Math.hypot(ents.x[c.e]! - x, ents.z[c.e]! - z) < 12)) continue;
    const e = h.spawnVehicle("core:compact", x, z, 0, Math.atan2(gx - x, gz - z));
    if (e < 0) continue;
    if (seat(w, e) < 0) continue;
    list.push({ e, d: new Driver(), gx, gz });
  }
  for (let t = 0; t < 60; t++) w.tick();
  const tick: number[] = [], turn: number[] = [], car: CarState = { x: 0, z: 0, yaw: 0, speed: 0 };
  const none = () => false;
  for (let t = 0; t < seconds * TICK_RATE; t++) {
    const from = performance.now();
    if (driven) for (const c of list) {
      if ((ents.pid[c.e]! + w.world.tick) % TURN !== 0) continue;
      const v = ents.vrow[c.e]!;
      car.x = ents.x[c.e]!;
      car.z = ents.z[c.e]!;
      car.yaw = ents.vehicleYaw[v]!;
      car.speed = Math.hypot(ents.vx[c.e]!, ents.vz[c.e]!);
      car.self = ents.pid[c.e]!;
      car.along = ents.vx[c.e]! * Math.sin(car.yaw) + ents.vz[c.e]! * Math.cos(car.yaw);
      const at = performance.now();
      const r = c.d.turn(cw, w.world.tick, car, c.gx, c.gz, none);
      // A route asked for is counted apart, by `routes`.
      if (c.d.routes === 1 && r !== "none" && t > 0) turn.push((performance.now() - at) * 1000);
      h.urban.drive(c.e, c.d.moveX, c.d.moveZ, c.d.handbrake ? 1 : 0);
      if (r === "done") [c.gx, c.gz] = [car.x + rng.range(-150, 150), car.z + rng.range(-150, 150)];
    }
    w.tick();
    tick.push((performance.now() - from) * 1000);
  }
  const asked = h.decide.report().points.find((p) => p.name === "drive.arc")?.counts.answered ?? 0;
  h.shutdown();
  return { tick, turn: turn.length ? turn : [NaN], asked };
}

/** Microseconds of one answer of drive.arc by its rule, for a car with a creature standing 12 m ahead in its lane. */
function answers(n: number): number[] {
  const w = grid(), h = w.host, cw = h.cast.cast.world, ents = w.world.ents;
  h.decide.set("drive.arc=rule");
  const car = h.spawnVehicle("core:compact", 25, 100, 0, 0);
  h.spawnCreature("core:trike", 25, 112, 1);
  w.tick();
  const point = h.decide.points.find((p) => p.name === "drive.arc")!, ask = (p: Profile, t: Table) => (scoreTable(RULE_ARC, p, t), 1);
  const q: ArcQuestion = { car: { x: 25, z: 100, yaw: 0, speed: 6, self: ents.pid[car]!, along: 6 }, aimX: 25, aimZ: 140, want: 9, steer: 0, cruise: 9, style: BASE.cruise, brake: 5, stuck: false, held: 0, ahead: true, seen: { x: 25, z: 112, r: 1.2, yaw: 0, half: 0, along: 0 }, answer: () => {} };
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    cw.arc!.ask(q);
    const from = performance.now();
    point.answer(car, w.world.tick, 1, ask);
    times.push((performance.now() - from) * 1000);
  }
  h.shutdown();
  return times;
}

/**
 * `cars` cars driving across the Miami slice among `crowd` creatures and people, for `seconds`, with drive.arc set to
 * `arc`: each driver's turn and each tick, in microseconds.
 */
function miami(cars: number, crowd: number, seconds: number, arc: string): { tick: number[]; turn: number[]; asked: number } {
  const w = lab(miamiStreets(), 1), h = w.host, cw = h.cast.cast.world, ents = w.world.ents, rng = new Rng(5);
  h.decide.set(`drive.arc=${arc}`);
  const list: { e: number; d: Driver; gx: number; gz: number }[] = [];
  for (const [x, z, gx, gz] of pairs(cw, rng, 150, cars * 8)) {
    if (list.length >= cars || list.some((c) => Math.hypot(ents.x[c.e]! - x, ents.z[c.e]! - z) < 12)) continue;
    const e = h.spawnVehicle("core:compact", x, z, 0, Math.atan2(gx - x, gz - z));
    if (e < 0 || seat(w, e) < 0) continue;
    list.push({ e, d: new Driver(), gx, gz });
  }
  const kinds = ["core:civilian", "core:dodo", "core:raptor", "core:parasaur"];
  for (let n = 0, tries = 0; n < crowd && tries < crowd * 50; tries++) {
    const x = rng.range(20, cw.sizeX - 20), z = rng.range(20, cw.sizeZ - 20);
    if (cw.blocked(x, z, 0.6)) continue;
    const e = h.spawnCreature(kinds[n % kinds.length]!, x, z, 1);
    if (e >= 0) n++;
  }
  for (let t = 0; t < 60; t++) w.tick();
  const tick: number[] = [], turn: number[] = [], car: CarState = { x: 0, z: 0, yaw: 0, speed: 0 };
  const none = () => false;
  for (let t = 0; t < seconds * TICK_RATE; t++) {
    const from = performance.now();
    for (const c of list) {
      if ((ents.pid[c.e]! + w.world.tick) % TURN !== 0) continue;
      const v = ents.vrow[c.e]!;
      car.x = ents.x[c.e]!;
      car.z = ents.z[c.e]!;
      car.yaw = ents.vehicleYaw[v]!;
      car.speed = Math.hypot(ents.vx[c.e]!, ents.vz[c.e]!);
      car.self = ents.pid[c.e]!;
      car.along = ents.vx[c.e]! * Math.sin(car.yaw) + ents.vz[c.e]! * Math.cos(car.yaw);
      const routes = c.d.routes, at = performance.now();
      const r = c.d.turn(cw, w.world.tick, car, c.gx, c.gz, none);
      if (c.d.routes === routes) turn.push((performance.now() - at) * 1000);
      h.urban.drive(c.e, c.d.moveX, c.d.moveZ, c.d.handbrake ? 1 : 0);
      if (r === "done" || r === "none") {
        const [, , gx, gz] = pairs(cw, rng, 150, 1)[0] ?? [0, 0, c.gx, c.gz];
        c.gx = gx;
        c.gz = gz;
        c.d.reset();
      }
    }
    w.tick();
    tick.push((performance.now() - from) * 1000);
  }
  const asked = h.decide.report().points.find((p) => p.name === "drive.arc")?.counts.answered ?? 0;
  h.shutdown();
  return { tick, turn, asked };
}

if (import.meta.main && process.argv.includes("--miami")) {
  const cars = Number(arg("--cars") ?? 50), crowd = Number(arg("--crowd") ?? 200), seconds = Number(arg("--seconds") ?? 20);
  for (const arc of ["off", "rule"]) {
    const m = miami(cars, crowd, seconds, arc), sum = m.turn.reduce((a, b) => a + b, 0);
    console.log(`Miami, ${cars} cars among ${crowd} creatures and people, drive.arc ${arc}: a turn ${r1(q(m.turn, 0.5))} µs, 99th percentile ${r1(q(m.turn, 0.99))}, the drivers' turns ${r1(sum / (seconds * TICK_RATE))} µs a tick all told; a tick ${r1(q(m.tick, 0.5))} µs, 99th percentile ${r1(q(m.tick, 0.99))}; ${m.asked} answers`);
  }
} else if (import.meta.main) {
  const cars = Number(arg("--cars") ?? 8), seconds = Number(arg("--seconds") ?? 20);
  const parked = drive(cars, seconds, false), driven = drive(cars, seconds, true), arcs = drive(cars, seconds, true, "rule");
  console.log(`a driver's turn, with no route asked: ${r1(q(driven.turn, 0.5))} µs, 99th percentile ${r1(q(driven.turn, 0.99))}, of ${driven.turn.length}; a car's share of a tick a third of it`);
  console.log(`a tick with ${cars} cars parked: ${r1(q(parked.tick, 0.5))} µs; driven: ${r1(q(driven.tick, 0.5))} µs, 99th percentile ${r1(q(driven.tick, 0.99))}; a driven car ${r1((q(driven.tick, 0.5) - q(parked.tick, 0.5)) / cars)} µs a tick more than a parked one`);
  console.log(`with drive.arc by its rule: a turn ${r1(q(arcs.turn, 0.5))} µs, 99th percentile ${r1(q(arcs.turn, 0.99))}; a tick ${r1(q(arcs.tick, 0.5))} µs, 99th percentile ${r1(q(arcs.tick, 0.99))}; ${arcs.asked} answers in ${seconds} s`);
  const one = answers(2000);
  console.log(`an answer of drive.arc, a trike 12 m ahead: ${r1(q(one, 0.5))} µs, 99th percentile ${r1(q(one, 0.99))}`);
  routes("the street grid", grid().host.cast.cast.world);
  routes("the Miami slice", lab(miamiStreets(), 1).host.cast.cast.world);
}
