// The decider's bench (server/decide): what its row costs a tick with many movers in trouble, beside the parts it moves
// cost between, for each policy. Scenes are seeded and the lab's world has no players, so two runs of a scene do the same
// work; "near" marks every chunk as close to a player (the front queue), "none" leaves every mover in the background.
//
//   bun tools/bench/decide.ts [--scenes pen,u,...] [--movers 100,500,2000] [--near none,near] [--policies off,watch,rule]
//                             [--rounds 3] [--seconds 10] [--out .cache/decide/bench/runs.json]
//   bun tools/bench/decide.ts --answers [--scenes ...] [--movers 500]    one answer: first time, least of six, work done
//   bun tools/bench/decide.ts --alloc [--scenes mix] [--movers 500]      bytes allocated a tick and by the row alone (unpinned)
//   bun tools/bench/decide.ts --pools                                    the decider's fixed memory
//   bun tools/bench/decide.ts --log                                      the decision log's lines and bytes a day
//   bun tools/bench/decide.ts --flight                                   8 and 32 suits, a board, a helicopter, on worlds of their own
//   bun tools/bench/decide.ts --scenes u --flyers 32 ...                 suits flying beside the movers: both parts and the worst tick
//
// Each run is a child process, so one policy's compiled code never serves the next; it keeps the parent's cores, so pin the
// parent (`taskset -c 2`) and run it again on another core. The rounds alternate the policies: off, watch, rule, off, ...

import { fullGC } from "bun:jsc";
import { mkdirSync, openSync, readSync, writeFileSync, writeSync } from "node:fs";
import { loadavg } from "node:os";
import { dirname } from "node:path";
import { PART } from "../../server/admin/parts.ts";
import { GOAL_WALK } from "../../server/behavior.ts";
import { BodyBlocking } from "../../server/blocking.ts";
import { Driver, type CarState } from "../../server/cast/drive.ts";
import type { CastWorld } from "../../server/cast/world.ts";
import { COST_PROBE, COST_RING, COST_YES, Decide, type Ask } from "../../server/decide/decide.ts";
import { DriveArc } from "../../server/decide/drive-arc.ts";
import { LineLog } from "../../server/decide/log.ts";
import { Fan } from "../../server/decide/nav-fan.ts";
import type { Nav } from "../../server/decide/nav.ts";
import { Probe } from "../../server/decide/nav-probe.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { scoreTable } from "../../shared/decide/forward.ts";
import { RULES } from "../../shared/decide/rules.ts";
import { Rng } from "../../shared/rng.ts";
import type { Objective } from "../../shared/world/course.ts";
import { PathFinder } from "../../shared/world/path.ts";
import { MapWater } from "../../shared/world/water.ts";
import type { MapData } from "../../shared/world/mapfile.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { miamiSlice } from "../../tests/fixtures/cityslice.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { miamiStreets, seat } from "../decide/streets.ts";
import { lab, type Lab } from "../decide/world.ts";
import { bench as flightBench } from "../flight/bench.ts";
import { buildHeli } from "../flight/heli-lab.ts";
import { heliScene } from "../flight/heli-scenes.ts";
import { suitUp } from "../flight/lab.ts";
import { scene as flightScene } from "../flight/scenes.ts";
import { buildSkate } from "../flight/skate-lab.ts";
import { skateScene } from "../flight/skate-scenes.ts";

type Section = (title: string) => void;
type Row = (name: string, value: number, unit: string, budget?: number | null) => void;

export const SCENES = ["pen", "u", "trees", "ford", "hunt", "pick", "cars", "mix"] as const;
export type SceneName = (typeof SCENES)[number];
export const POLICIES = { off: "", watch: "*=watch", rule: "*=rule" } as const;
export type PolicyName = keyof typeof POLICIES;

export interface Spec {
  scene: SceneName;
  movers: number;
  near: boolean;
  policy: PolicyName;
  seed: number;
  /** Seconds played before measuring, and measured. */
  warm: number;
  seconds: number;
  /** Cars on the streets of `cars` and `mix`. */
  cars: number;
  /** Marks each tick in the collection log with the decide part and its time on the run queue (`--why`). */
  why?: boolean;
  /** Caps of each cost and the row's milliseconds a tick, in place of the decider's own (`--caps 64,32,4 --budget 0.35`). */
  caps?: number[];
  budget?: number;
  /** Counts the movers each point was asked about and answered for (`--fair`). */
  fair?: boolean;
  /** False leaves the lane with no clock, so nothing gives way for time and two runs do the same work (`--no-clock`). */
  clock?: boolean;
  /** Suited flyers going round slaloms in a band of their own beside the movers, on the scenes of flat ground (`--flyers 8`). */
  flyers?: number;
}

/** A scene built: its world, its movers, and what is done between ticks (new goals, the drivers' turns). */
interface Built {
  lab: Lab;
  movers: number[];
  /** Called before each tick with the tick's number from the start; returns the microseconds the drivers took. */
  before(t: number): number;
  /** Goals reached, prey killed and routes driven since the start. */
  done(): number;
}

/** Map sides in chunks for so many movers: about thirty a chunk. */
const sideFor = (n: number): number => Math.max(4, Math.min(10, Math.ceil(Math.sqrt(n / 30))));
const KINDS = ["core:raptor", "core:parasaur", "core:dodo", "core:rex", "core:trike", "core:stego"];
const HUNTERS = ["core:raptor", "core:rex"];
const PREY = ["core:dodo", "core:parasaur", "core:trike"];
const WALKERS = ["core:civilian", "core:dodo", "core:raptor", "core:parasaur"];
/** Metres between the centres of pens, U's and fords. */
const CELL = 40;

function stone(w: Lab, x: number, z: number, quarter: number, storeys = 2): void {
  const wall = w.world.reg.index.get("core:wall_stone")!, hf = w.world.hf;
  for (let y = 0; y < storeys; y++) w.world.structs.add(wall, x, hf.heightAt(x, z) + 1.5 + 3 * y, z, quarter * 16384, 0, 10000);
}

/** The centres of a grid of cells CELL apart that keep 30 m off the map's edges, and south of `top`. */
function cells(w: Lab, top = Infinity): [number, number][] {
  const out: [number, number][] = [], hf = w.world.hf;
  for (let cz = 30; cz <= Math.min(top, hf.sizeZ) - 30; cz += CELL) for (let cx = 30; cx <= hf.sizeX - 30; cx += CELL) out.push([cx, cz]);
  return out;
}

/** A pen 18 m square round (cx, cz), a 3 m gap in its south side. */
function pen(w: Lab, cx: number, cz: number): void {
  for (let u = -7.5; u <= 7.5; u += 3) {
    stone(w, cx + u, cz + 9, 0);
    if (u !== -1.5) stone(w, cx + u, cz - 9, 0);
    stone(w, cx - 9, cz + u, 1);
    stone(w, cx + 9, cz + u, 1);
  }
}

/** A U round (cx, cz), closed to the north and open to the south. */
function ushape(w: Lab, cx: number, cz: number): void {
  for (let u = -7.5; u <= 7.5; u += 3) stone(w, cx + u, cz + 6, 0);
  for (let v = -4.5; v <= 7.5; v += 3) {
    stone(w, cx - 9, cz + v, 1);
    stone(w, cx + 9, cz + v, 1);
  }
}

function woodMap(side: number, perChunk: number, seed: number): MapData {
  return flatMap(side, { nodes: [{ seed, perChunk, kinds: [["core:tree", 2], ["core:banyan", 1], ["core:rock", 1]], allowCell: 0, allow: null }] });
}

/** Flat ground with a strip of water 10 m wide and `depth` deep across the map every CELL metres. */
function fordMap(side: number, depth: number): MapData {
  const dims = { chunksX: side, chunksZ: side }, cell = 2, n = (side * 64) / cell, grid = new Uint16Array(n * n);
  for (let cz = 30; cz <= side * 64 - 30; cz += CELL) for (let j = Math.floor((cz - 5) / cell); j < Math.ceil((cz + 5) / cell); j++) for (let i = 0; i < n; i++) grid[j * n + i] = 1;
  return flatMap(side, { water: MapWater.fromGrid(dims, -32, 1 / 256, cell, [{ name: "Ford", level: Math.round((depth + 32) * 256) }], grid) });
}

/** Spawns `n` creatures, each where `where` says, trying again elsewhere where one does not fit. */
function spawn(w: Lab, n: number, kinds: readonly string[], where: (i: number) => [number, number]): number[] {
  const out: number[] = [];
  for (let tries = 0; out.length < n && tries < n * 20; tries++) {
    const [x, z] = where(out.length);
    const e = w.host.spawnCreature(kinds[out.length % kinds.length]!, x, z, 1);
    if (e >= 0) out.push(e);
  }
  return out;
}

/** A free point on the map `far` metres or so from (x, z), where a body of radius `r` stands. */
function freeFrom(cw: CastWorld, rng: Rng, x: number, z: number, near: number, far: number, r = 1): [number, number] {
  for (let tries = 0; tries < 60; tries++) {
    const a = rng.float() * 2 * Math.PI, d = rng.range(near, far);
    const gx = x + Math.sin(a) * d, gz = z + Math.cos(a) * d;
    if (gx < 12 || gz < 12 || gx > cw.sizeX - 12 || gz > cw.sizeZ - 12 || cw.blocked(gx, gz, r)) continue;
    return [gx, gz];
  }
  return [Math.max(12, Math.min(cw.sizeX - 12, x)), Math.max(12, Math.min(cw.sizeZ - 12, z))];
}

/** A free point on asphalt `near` to `far` metres from (x, z), else anywhere free. */
function onRoad(cw: CastWorld, rng: Rng, x: number, z: number, near: number, far: number): [number, number] {
  for (let tries = 0; tries < 80; tries++) {
    const p = freeFrom(cw, rng, x, z, near, far, 0.6);
    if (cw.ground(p[0], p[1]) === GROUND_CLASS.ASPHALT) return p;
  }
  return freeFrom(cw, rng, x, z, near, far, 0.6);
}

/** Walkers that make for goals `near` to `far` metres away, a new one each time they arrive; returns the goals reached. */
function walkers(w: Lab, movers: readonly number[], rng: Rng, near: number, far: number, goal?: (e: number) => [number, number]): () => number {
  const mind = w.host.creatures.mind, ents = w.world.ents, cw = w.host.cast.cast.world;
  let reached = 0;
  const aim = (e: number): void => {
    const [gx, gz] = goal ? goal(e) : freeFrom(cw, rng, ents.x[e]!, ents.z[e]!, near, far);
    mind.goTo(e, gx, gz, GOAL_WALK);
  };
  for (const e of movers) aim(e);
  return () => {
    for (const e of movers) if ((ents.flags[e]! & 1) !== 0 && mind.arrived(e)) {
      reached++;
      aim(e);
    }
    return reached;
  };
}

/** Hunters each after a prey; prey flee the nearest hunter. Returns the prey killed so far. */
function hunts(w: Lab, hunters: readonly number[], prey: readonly number[], rng: Rng): () => number {
  const mind = w.host.creatures.mind, ents = w.world.ents, cr = w.host.creatures;
  const alive = (e: number) => (ents.flags[e]! & 1) !== 0;
  const target = (h: number): void => {
    const live = prey.filter(alive);
    if (live.length > 0) mind.attack(h, live[rng.int(live.length)]!);
  };
  for (const h of hunters) target(h);
  return () => {
    for (const h of hunters) if (alive(h) && mind.wants(h) !== 3) target(h);
    for (const p of prey) {
      if (!alive(p)) continue;
      let best = -1, d = 30;
      for (const h of hunters) {
        const dh = Math.hypot(ents.x[h]! - ents.x[p]!, ents.z[h]! - ents.z[p]!);
        if (dh < d) [best, d] = [h, dh];
      }
      if (best >= 0) cr.provoke(p, ents.x[best]!, ents.z[best]!, best);
    }
    return prey.filter((p) => !alive(p)).length;
  };
}

/** Movers on objectives of three choices 8 to 40 m off, a new one each time one runs out; returns the objectives done. */
function objectives(w: Lab, movers: readonly number[], rng: Rng): () => number {
  const courses = w.host.courses, ents = w.world.ents, cw = w.host.cast.cast.world;
  const objective = (e: number): Objective => ({
    choices: Array.from({ length: 3 }, () => {
      const [x, z] = freeFrom(cw, rng, ents.x[e]!, ents.z[e]!, 8, 40);
      return { place: { x, z, radius: 1.5, kind: 0, priority: 1 + rng.int(3), pull: 0 }, detour: false };
    }),
  });
  const again = (e: number): void => void courses.aim(e, objective(e), { ended: () => again(e) });
  for (const e of movers) again(e);
  const from = courses.finished;
  return () => courses.finished - from;
}

/** Cars driven by Cast's plain driver between places on asphalt 150 m apart, turned as the stage turns them. */
function cars(w: Lab, n: number, rng: Rng): { turn(t: number): number; routes(): number } {
  const h = w.host, cw = h.cast.cast.world, ents = w.world.ents;
  const pair = (): [number, number, number, number] | null => {
    for (let tries = 0; tries < 400; tries++) {
      const x = rng.range(20, cw.sizeX - 20), z = rng.range(20, cw.sizeZ - 20), a = rng.float() * 2 * Math.PI;
      const gx = x + Math.sin(a) * 150, gz = z + Math.cos(a) * 150;
      if (gx < 20 || gz < 20 || gx > cw.sizeX - 20 || gz > cw.sizeZ - 20) continue;
      if (cw.ground(x, z) !== GROUND_CLASS.ASPHALT || cw.ground(gx, gz) !== GROUND_CLASS.ASPHALT || cw.blocked(x, z, 1.4) || cw.blocked(gx, gz, 1.4)) continue;
      return [x, z, gx, gz];
    }
    return null;
  };
  const list: { e: number; d: Driver; gx: number; gz: number }[] = [];
  for (let tries = 0; list.length < n && tries < n * 8; tries++) {
    const p = pair();
    if (!p) break;
    const [x, z, gx, gz] = p;
    if (list.some((c) => Math.hypot(ents.x[c.e]! - x, ents.z[c.e]! - z) < 12)) continue;
    const e = h.spawnVehicle("core:compact", x, z, 0, Math.atan2(gx - x, gz - z));
    if (e < 0 || seat(w, e) < 0) continue;
    list.push({ e, d: new Driver(), gx, gz });
  }
  const car: CarState = { x: 0, z: 0, yaw: 0, speed: 0 }, none = () => false;
  let routes = 0;
  return {
    turn: () => {
      const from = performance.now();
      for (const c of list) {
        if ((ents.pid[c.e]! + w.world.tick) % 3 !== 0) continue;
        car.x = ents.x[c.e]!;
        car.z = ents.z[c.e]!;
        car.yaw = ents.vehicleYaw[ents.vrow[c.e]!]!;
        car.speed = Math.hypot(ents.vx[c.e]!, ents.vz[c.e]!);
        car.self = ents.pid[c.e]!;
        car.along = ents.vx[c.e]! * Math.sin(car.yaw) + ents.vz[c.e]! * Math.cos(car.yaw);
        const r = c.d.turn(cw, w.world.tick, car, c.gx, c.gz, none);
        h.urban.drive(c.e, c.d.moveX, c.d.moveZ, c.d.handbrake ? 1 : 0);
        if (r === "done" || r === "none") {
          if (r === "done") routes++;
          const p = pair();
          if (p) [, , c.gx, c.gz] = p;
          c.d.reset();
        }
      }
      return (performance.now() - from) * 1000;
    },
    routes: () => routes,
  };
}

/** `n` suited flyers round slaloms in lanes 50 m apart north of `z0`, as tools/flight/bench.ts flies them; returns what sends each round again. */
function suits(w: Lab, n: number, z0: number): () => void {
  const world = w.world, reg = world.reg, lanes = Math.min(8, n), laps: { e: number; seed: number; dx: number; dz: number }[] = [];
  for (let k = 0; k < lanes; k++) {
    const sc = flightScene("slalom", 100 + k), dx = 20 + 40 * k - sc.start.x, dz = z0 + 20 - sc.start.z;
    for (const p of sc.pieces) world.structs.add(reg.index.get(p.id)!, p.x + dx, p.y, p.z + dz, Math.round((p.yaw / (2 * Math.PI)) * 65536), 0, 10000);
  }
  for (let i = 0; i < n; i++) {
    const k = i % lanes, sc = flightScene("slalom", 100 + k), dx = 20 + 40 * k - sc.start.x, dz = z0 + 20 - sc.start.z;
    const e = suitUp(w, sc.start.x + dx, 3, sc.start.z + dz, true, sc.start.yaw, 31, 0);
    if (e >= 0) laps.push({ e, seed: 100 + k, dx, dz });
  }
  const send = (lap: (typeof laps)[number]): void => {
    const sc = flightScene("slalom", lap.seed), f = w.host.flight.fly(lap.e);
    if (!f) return;
    f.course.clear();
    for (const g of sc.gates) f.course.add(g.kind, g.x + lap.dx, g.y, g.z + lap.dz, 0, 1, g.hw, g.hh, g.radius);
    f.course.faceAlong(sc.start.x + lap.dx, sc.start.z + lap.dz);
  };
  for (const lap of laps) send(lap);
  return () => {
    for (const lap of laps) {
      const f = w.host.flight.get(lap.e);
      if (f && f.pilot.done) {
        world.ents.jetSpent[lap.e] = 0;
        send(lap);
      }
    }
  };
}

/** Builds scene `s`. */
export function build(s: Spec): Built {
  const rng = new Rng(s.seed * 7919 + SCENES.indexOf(s.scene)), n = s.movers, city = s.scene === "cars" || s.scene === "mix";
  // Flyers have a band of three chunks to the north, and their slaloms are 100 m long.
  const fly = !city && (s.flyers ?? 0) > 0, side = sideFor(n) + (fly ? 3 : 0), top = fly ? (side - 3) * 64 : Infinity;
  const map = city ? miamiStreets() : s.scene === "trees" ? woodMap(side, 160, s.seed) : s.scene === "hunt" ? woodMap(side, 60, s.seed) : s.scene === "ford" ? fordMap(side, 1.6) : flatMap(side);
  const w = lab(map, s.seed), mind = w.host.creatures.mind, cw = w.host.cast.cast.world;
  const grid = city ? [] : cells(w, top);
  const any = (): [number, number] => [rng.range(15, cw.sizeX - 15), rng.range(15, Math.min(top, cw.sizeZ) - 15)];
  let done: () => number = () => 0, turn: (t: number) => number = () => 0, movers: number[] = [];
  if (s.scene === "pen") {
    for (const [cx, cz] of grid) pen(w, cx, cz);
    // Twelve a pen, pressed toward its closed north side by a goal 25 m beyond it: the way out is the gap behind them.
    const at = (i: number): [number, number] => {
      const [cx, cz] = grid[Math.floor(i / 12) % grid.length]!;
      return [cx + rng.range(-7, 7), cz + rng.range(-7, 7)];
    };
    movers = spawn(w, n, KINDS, at);
    done = walkers(w, movers, rng, 0, 0, (e) => {
      const ents = w.world.ents, [cx, cz] = grid.reduce((b, c) => Math.hypot(c[0] - ents.x[e]!, c[1] - ents.z[e]!) < Math.hypot(b[0] - ents.x[e]!, b[1] - ents.z[e]!) ? c : b);
      return Math.abs(ents.z[e]! - cz) < 10 && Math.abs(ents.x[e]! - cx) < 10 ? [cx + rng.range(-6, 6), cz + 25] : freeFrom(cw, rng, ents.x[e]!, ents.z[e]!, 20, 60);
    });
  } else if (s.scene === "u") {
    for (const [cx, cz] of grid) ushape(w, cx, cz);
    const at = (i: number): [number, number] => {
      const [cx, cz] = grid[i % grid.length]!;
      return [cx + rng.range(-6, 6), cz + rng.range(-3, 4)];
    };
    movers = spawn(w, n, KINDS, at);
    // A goal straight behind the closed end, then another behind the U it stands nearest.
    done = walkers(w, movers, rng, 0, 0, (e) => {
      const ents = w.world.ents, [cx, cz] = grid.reduce((b, c) => Math.hypot(c[0] - ents.x[e]!, c[1] - ents.z[e]!) < Math.hypot(b[0] - ents.x[e]!, b[1] - ents.z[e]!) ? c : b);
      return [cx + rng.range(-4, 4), Math.min(cw.sizeZ - 12, cz + 20)];
    });
  } else if (s.scene === "trees") {
    movers = spawn(w, n, KINDS, any);
    done = walkers(w, movers, rng, 40, 100);
  } else if (s.scene === "ford") {
    // Each starts 4 to 12 m short of a ford, its goal 15 to 25 m past it.
    const at = (i: number): [number, number] => {
      const [cx, cz] = grid[i % grid.length]!;
      return [cx + rng.range(-15, 15), cz - rng.range(9, 17)];
    };
    movers = spawn(w, n, KINDS, at);
    done = walkers(w, movers, rng, 0, 0, (e) => {
      const ents = w.world.ents, x = ents.x[e]!, z = ents.z[e]!;
      const row = Math.round((z - 30) / CELL), cz = 30 + CELL * row, across = z < cz ? cz + rng.range(20, 30) : cz - rng.range(20, 30);
      return [Math.max(12, Math.min(cw.sizeX - 12, x + rng.range(-10, 10))), Math.max(12, Math.min(cw.sizeZ - 12, across))];
    });
  } else if (s.scene === "hunt") {
    for (const [cx, cz] of grid) if (rng.int(2) === 0) ushape(w, cx, cz);
    const hunters = spawn(w, Math.ceil(n / 2), HUNTERS, any), prey = spawn(w, Math.floor(n / 2), PREY, any);
    movers = [...hunters, ...prey];
    done = hunts(w, hunters, prey, rng);
  } else if (s.scene === "pick") {
    for (const [cx, cz] of grid) ushape(w, cx, cz);
    movers = spawn(w, n, KINDS, any);
    done = objectives(w, movers, rng);
  } else {
    const drive = cars(w, s.cars, rng);
    turn = drive.turn;
    // Walkers start on the streets and walk them, so the cars meet them.
    const street = () => onRoad(cw, rng, cw.sizeX / 2, cw.sizeZ / 2, 0, cw.sizeX / 2 - 15);
    const streets = (movers: readonly number[]) => walkers(w, movers, rng, 0, 0, (e) => onRoad(cw, rng, w.world.ents.x[e]!, w.world.ents.z[e]!, 30, 100));
    if (s.scene === "cars") {
      movers = spawn(w, n, WALKERS, street);
      const walked = streets(movers);
      done = () => walked() + drive.routes();
    } else {
      // Two in five walk to goals across the city, one in five is on an objective, one in five hunts or is hunted, and
      // one in five wanders where it likes.
      const free = () => freeFrom(cw, rng, cw.sizeX / 2, cw.sizeZ / 2, 0, cw.sizeX / 2 - 15, 0.6);
      const walking = spawn(w, Math.round(n * 0.4), WALKERS, street), picking = spawn(w, Math.round(n * 0.2), KINDS, free);
      const hunters = spawn(w, Math.round(n * 0.1), HUNTERS, free), prey = spawn(w, Math.round(n * 0.1), PREY, free);
      const wandering = spawn(w, n - walking.length - picking.length - hunters.length - prey.length, KINDS, free);
      movers = [...walking, ...picking, ...hunters, ...prey, ...wandering];
      const walked = streets(walking), picked = objectives(w, picking, rng), killed = hunts(w, hunters, prey, rng);
      done = () => walked() + picked() + killed() + drive.routes();
    }
  }
  // Near: every chunk is close to a player, for the creatures' questions and for the cars'.
  if (s.near) {
    mind.close?.fill(1);
    cw.seen = () => true;
  }
  w.host.decide.set(POLICIES[s.policy]);
  if (s.caps) for (let c = 0; c < 3; c++) w.host.decide.caps[c] = s.caps[c]!;
  if (s.budget !== undefined) w.host.decide.budget = s.budget;
  // The lane is timed as in a game, so the decider gives way where the tick has no room.
  if (s.clock !== false) w.host.game.lane.setClock(() => performance.now());
  const flyers = fly ? suits(w, s.flyers!, top) : null;
  let last = 0;
  return {
    lab: w,
    movers,
    before: (t) => {
      if (t % (2 * TICK_RATE) === 0) last = done();
      flyers?.();
      return turn(t);
    },
    done: () => Math.max(last, done()),
  };
}

const PARTS_SEEN = ["creatures", "decide", "spawner", "cast", "flight", "riders"] as const;

export interface Stat {
  median: number;
  p99: number;
  most: number;
  mean: number;
}

export interface Result {
  spec: Spec;
  load: [number, number];
  ticks: number;
  movers: number;
  /**
   * Microseconds: the whole tick with the drivers' turns, the parts, Courses' row, and the drivers. `row` is the
   * decider's step timed alone, and `rowOwn` and `tickOwn` the same less the main thread's time on the run queue.
   */
  tick: Stat;
  tickOwn: Stat;
  parts: Record<(typeof PARTS_SEEN)[number] | "courses" | "drivers" | "row" | "rowOwn", Stat>;
  /** Ticks in which the lane had the work that can wait give way. */
  yielded: number;
  /** By point over the ticks measured. */
  points: { name: string; put: number; answered: number; cut: number; over: number; late: number; backCut: number; stale: number; none: number; applied: number }[];
  overflow: number;
  /** The most answers of each cost one tick gave, and the mean. */
  perTick: { yes: Stat; probe: Stat; ring: Stat };
  /** Movers stuck or pinned, summed over the ticks, and goals reached, prey killed and routes driven while measured. */
  stuckTicks: number;
  done: number;
  /** With `fair`: by point, the movers asked about, those answered at least once, and those asked in 30 ticks or more and never answered. */
  fair?: { name: string; asked: number; answered: number; starved: number }[];
}

export function stat(v: readonly number[]): Stat {
  if (v.length === 0) return { median: NaN, p99: NaN, most: NaN, mean: NaN };
  const s = Float64Array.from(v).sort();
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(s.length * q))]!;
  let sum = 0;
  for (const x of s) sum += x;
  return { median: at(0.5), p99: at(0.99), most: s[s.length - 1]!, mean: sum / s.length };
}

/** Plays scene `s` and measures every tick of its last `seconds`. */
export function run(s: Spec): Result {
  const b = build(s), w = b.lab, host = w.host, d = host.decide, parts = host.game.parts, courses = host.courses;
  const mind = host.creatures.mind;
  let coursesUs = 0;
  const cstep = courses.step.bind(courses);
  courses.step = (tick) => {
    const from = performance.now();
    cstep(tick);
    coursesUs += (performance.now() - from) * 1000;
  };
  // Answers of each cost given this tick, counted from each point's own count.
  const costOf = d.points.map((p) => p.cost);
  const warm = s.warm * TICK_RATE, ticks = s.seconds * TICK_RATE;
  let t = 0;
  for (; t < warm; t++) {
    b.before(t);
    w.tick();
  }
  const load0 = loadavg()[0]!;
  const before = d.report();
  const done0 = b.done();
  const tick: number[] = [], drivers: number[] = [], courseRow: number[] = [];
  const part: Record<string, number[]> = Object.fromEntries(PARTS_SEEN.map((p) => [p, []]));
  const per = { yes: [] as number[], probe: [] as number[], ring: [] as number[] };
  const answered = d.counts.map((c) => c.answered + c.none);
  const was = new Float64Array(parts.all.length);
  let stuck = 0, queued = 0, rowUs = 0;
  const sched = schedClock(), row: number[] = [], rowOwn: number[] = [], tickOwn: number[] = [];
  const askedTicks = d.points.map(() => new Map<number, number>()), heard = d.points.map(() => new Set<number>());
  if (s.fair) {
    const put = d.put.bind(d), lastAt = d.points.map(() => new Map<number, number>());
    d.put = (point, e, rung, back = false) => {
      if (d.on(point) && lastAt[point]!.get(e) !== w.world.tick) {
        lastAt[point]!.set(e, w.world.tick);
        askedTicks[point]!.set(e, (askedTicks[point]!.get(e) ?? 0) + 1);
      }
      put(point, e, rung, back);
    };
    d.tap = (point, e) => void heard[point]!.add(e);
  }
  const step = d.step.bind(d);
  d.step = (tick) => {
    const q0 = sched()[1], from = performance.now();
    step(tick);
    rowUs = (performance.now() - from) * 1000;
    queued = sched()[1] - q0;
  };
  const yielded = host.game.lane.yielded;
  for (let i = 0; i < ticks; i++, t++) {
    was.set(parts.all);
    coursesUs = 0;
    const q0 = sched()[1];
    const from = performance.now();
    const drove = b.before(t);
    w.tick();
    const us = (performance.now() - from) * 1000;
    tick.push(us);
    tickOwn.push(Math.max(0, us - (sched()[1] - q0)));
    row.push(rowUs);
    rowOwn.push(Math.max(0, rowUs - queued));
    drivers.push(drove);
    courseRow.push(coursesUs);
    for (const p of PARTS_SEEN) part[p]!.push((parts.all[PART[p]]! - was[PART[p]]!) * 1000);
    if (s.why) writeSync(2, `@@tick ${rowUs.toFixed(0)} ${queued.toFixed(0)}\n`);
    const spent = [0, 0, 0];
    for (let k = 0; k < d.counts.length; k++) {
      const now = d.counts[k]!.answered + d.counts[k]!.none;
      spent[costOf[k]!]! += now - answered[k]!;
      answered[k] = now;
    }
    per.yes.push(spent[COST_YES]!);
    per.probe.push(spent[COST_PROBE]!);
    per.ring.push(spent[COST_RING]!);
    for (const e of b.movers) if (mind.stuck[e]! > 0 || mind.pinned[e]! > 0) stuck++;
  }
  const after = d.report();
  const result: Result = {
    spec: s, load: [load0, loadavg()[0]!], ticks, movers: b.movers.length,
    tick: stat(tick),
    tickOwn: stat(tickOwn),
    parts: { creatures: stat(part.creatures!), decide: stat(part.decide!), spawner: stat(part.spawner!), cast: stat(part.cast!), flight: stat(part.flight!), riders: stat(part.riders!), courses: stat(courseRow), drivers: stat(drivers), row: stat(row), rowOwn: stat(rowOwn) },
    yielded: host.game.lane.yielded - yielded,
    points: after.points.map((p, i) => {
      const a = p.counts, o = before.points[i]!.counts;
      return { name: p.name, put: a.put - o.put, answered: a.answered - o.answered, cut: a.cut - o.cut, over: a.over - o.over, late: a.late - o.late, backCut: a.backCut - o.backCut, stale: a.stale - o.stale, none: a.none - o.none, applied: a.applied - o.applied };
    }),
    overflow: after.overflow - before.overflow,
    perTick: { yes: stat(per.yes), probe: stat(per.probe), ring: stat(per.ring) },
    stuckTicks: stuck,
    done: b.done() - done0,
    ...(s.fair ? { fair: d.points.map((p, i) => ({ name: p.name, asked: askedTicks[i]!.size, answered: heard[i]!.size, starved: [...askedTicks[i]!].filter(([e, n]) => n >= 30 && !heard[i]!.has(e)).length })) } : {}),
  };
  host.shutdown();
  return result;
}

// ---------------------------------------------------------------- one answer

/** What the answers being timed did: pieces gathered, rays cast, body queries and bodies found, straight lines tried, movers a car weighed. */
const work = { gathers: 0, pieces: 0, casts: 0, arounds: 0, bodies: 0, sights: 0, movers: 0 };
let counting = false;

/** Counts the work of every answer from here on (prototypes wrapped; nothing in the game is changed). */
function countWork(): void {
  if (counting) return;
  counting = true;
  const gather = Fan.prototype.gather, cast = Fan.prototype.cast, around = BodyBlocking.prototype.around, sight = PathFinder.prototype.sight;
  Fan.prototype.gather = function (this: Fan, ...a: Parameters<Fan["gather"]>) {
    gather.apply(this, a);
    work.gathers++;
    work.pieces += this.count();
  };
  Fan.prototype.cast = function (this: Fan, ...a: Parameters<Fan["cast"]>) {
    work.casts++;
    return cast.apply(this, a);
  };
  BodyBlocking.prototype.around = function (this: BodyBlocking, ...a: Parameters<BodyBlocking["around"]>) {
    work.arounds++;
    const r = around.apply(this, a);
    work.bodies += r ? r.count : 0;
    return r;
  };
  PathFinder.prototype.sight = function (this: PathFinder, ...a: Parameters<PathFinder["sight"]>) {
    work.sights++;
    return sight.apply(this, a);
  };
}

/** The main thread's time on a core and on the run queue, µs, from the kernel's scheduler counts. */
function schedClock(): () => [number, number] {
  let fd = -1;
  try {
    fd = openSync(`/proc/self/task/${process.pid}/schedstat`, "r");
  } catch {
    return () => [0, 0];
  }
  const buf = Buffer.alloc(96);
  return () => {
    const n = readSync(fd, buf, 0, 96, 0), text = buf.toString("utf8", 0, n), a = text.indexOf(" "), b = text.indexOf(" ", a + 1);
    return [Number(text.slice(0, a)) / 1000, Number(text.slice(a + 1, b)) / 1000];
  };
}

export interface AnswerRow {
  point: string;
  answers: number;
  /** As the row gave them, and the least of six on the same input, µs. */
  first: Stat;
  least: Stat;
  /** Answers over SLOW µs as given, and of those: slow again on the same input; on the run queue for half the time or more; neither. */
  slow: number;
  again: number;
  queued: number;
  other: number;
  /** Means of the work an answer did, and the most of each in one answer. */
  work: Record<keyof typeof work, number>;
  most: Record<keyof typeof work, number>;
  /** The heaviest answers by the least of six, with their work. */
  heaviest: { least: number; first: number; work: Record<keyof typeof work, number> }[];
}

/** First-time answers above this many µs are looked into. */
const SLOW = 200;

/** Every answer of scene `s` timed as given and five times more on the same input, with the work each did. */
export function answers(s: Spec): { rows: AnswerRow[]; load: [number, number]; tickOwn: Stat; tickRings: Stat } {
  countWork();
  const b = build(s), w = b.lab, host = w.host, d = host.decide, ents = w.world.ents;
  const nav = host.creatures.mind.ladder as unknown as Nav;
  // What moves that a car's arcs are weighed against.
  const cw = host.cast.cast.world, movers = cw.movers?.bind(cw);
  if (movers) cw.movers = (x, z, r, self) => {
    const out = movers(x, z, r, self);
    work.movers += out.length;
    return out;
  };
  // Answers timed six times over would spend the row's time: here nothing gives way, so every answer of the scene is seen.
  d.budget = Infinity;
  host.game.lane.setClock(() => 0);
  const rules = new Map(RULES.map((m) => [m.profile, m]));
  const rule: Ask = (p, t) => (scoreTable(rules.get(p.name)!, p, t), 1);
  const sched = schedClock();
  const rows = new Map<string, { first: number[]; least: number[]; slow: number; again: number; queued: number; other: number; sum: Record<string, number>; most: Record<string, number>; heavy: AnswerRow["heaviest"] }>();
  const warm = s.warm * TICK_RATE, ticks = s.seconds * TICK_RATE;
  let measuring = false, own = 0, ringsOwn = 0;
  for (const p of d.points) {
    const answer = p.answer, row = { first: [] as number[], least: [] as number[], slow: 0, again: 0, queued: 0, other: 0, sum: {} as Record<string, number>, most: {} as Record<string, number>, heavy: [] as AnswerRow["heaviest"] };
    rows.set(p.name, row);
    (p as { answer: typeof answer }).answer = (e, tick, rung, ask) => {
      if (!measuring) return answer(e, tick, rung, ask);
      // A ring's passes are kept by slot; each repeat fills them again as the first did.
      const slot = p.name === "nav.ring" ? (nav.pool.find(e, ents.gen[e]!) >= 0 ? nav.pool.find(e, ents.gen[e]!) : nav.pool.size) : -1;
      const fa = slot >= 0 ? nav.rings.farAt[slot]! : 0, ma = slot >= 0 ? nav.rings.midAt[slot]! : 0, na = slot >= 0 ? nav.rings.nearAt[slot]! : 0;
      for (const k in work) work[k as keyof typeof work] = 0;
      const queue0 = sched()[1];
      const from = performance.now();
      const pick = answer(e, tick, rung, ask);
      const first = (performance.now() - from) * 1000;
      const queue1 = sched()[1];
      const did = { ...work };
      let least = first;
      for (let r = 0; r < 5; r++) {
        if (slot >= 0) {
          nav.rings.farAt[slot] = fa;
          nav.rings.midAt[slot] = ma;
          nav.rings.nearAt[slot] = na;
        }
        const at = performance.now();
        answer(e, tick, rung, rule);
        least = Math.min(least, (performance.now() - at) * 1000);
      }
      if (first > SLOW) {
        row.slow++;
        // Slow again on the same input, after a pause long enough to leave a scheduler's slice: the answer's own work.
        let again = Infinity;
        for (let r = 0; r < 40; r++) {
          if (slot >= 0) {
            nav.rings.farAt[slot] = fa;
            nav.rings.midAt[slot] = ma;
            nav.rings.nearAt[slot] = na;
          }
          const at = performance.now();
          answer(e, tick, rung, rule);
          again = Math.min(again, (performance.now() - at) * 1000);
        }
        least = Math.min(least, again);
        if (again > SLOW / 2) row.again++;
        else if (queue1 - queue0 >= first / 2) row.queued++;
        else row.other++;
      }
      row.first.push(first);
      row.least.push(least);
      own += least;
      if (p.cost === COST_RING) ringsOwn += least;
      for (const k in did) {
        row.sum[k] = (row.sum[k] ?? 0) + did[k as keyof typeof work];
        row.most[k] = Math.max(row.most[k] ?? 0, did[k as keyof typeof work]);
      }
      if (row.heavy.length < 8 || least > row.heavy[row.heavy.length - 1]!.least) {
        row.heavy.push({ least, first, work: did });
        row.heavy.sort((a, c) => c.least - a.least);
        row.heavy.length = Math.min(row.heavy.length, 8);
      }
      // The answer acted on is the one the row asked for, last, so its tables are what it applies.
      if (slot >= 0) {
        nav.rings.farAt[slot] = fa;
        nav.rings.midAt[slot] = ma;
        nav.rings.nearAt[slot] = na;
      }
      void pick;
      return answer(e, tick, rung, ask);
    };
  }
  let t = 0;
  for (; t < warm; t++) {
    b.before(t);
    w.tick();
  }
  const load0 = loadavg()[0]!;
  measuring = true;
  const tickOwn: number[] = [], tickRings: number[] = [];
  for (let i = 0; i < ticks; i++, t++) {
    own = ringsOwn = 0;
    b.before(t);
    w.tick();
    tickOwn.push(own);
    tickRings.push(ringsOwn);
  }
  measuring = false;
  const out: AnswerRow[] = [];
  for (const [point, r] of rows) {
    if (r.first.length === 0) continue;
    const n = r.first.length, mean = Object.fromEntries(Object.keys(work).map((k) => [k, (r.sum[k] ?? 0) / n])) as AnswerRow["work"];
    out.push({ point, answers: n, first: stat(r.first), least: stat(r.least), slow: r.slow, again: r.again, queued: r.queued, other: r.other, work: mean, most: r.most as AnswerRow["most"], heaviest: r.heavy });
  }
  host.shutdown();
  return { rows: out, load: [load0, loadavg()[0]!], tickOwn: stat(tickOwn), tickRings: stat(tickRings) };
}

// ---------------------------------------------------------------- allocation

/** Marks a place in the engine's collection log (BUN_JSC_logGC=1), after a full collection. */
function mark(name: string): void {
  fullGC();
  // Written at once, so it lands among the engine's own lines where it was made.
  writeSync(2, `@@mark ${name}\n`);
}

/**
 * The allocation runs, marked for the parent to read the log by: whole ticks under each policy, then the decider's row
 * alone, the questions of a few ticks put and answered again and again.
 */
function allocChild(s: Spec, ticks: number, replays: number): void {
  for (const policy of ["off", "watch", "rule"] as const) {
    const b = build({ ...s, policy }), w = b.lab;
    let t = 0;
    for (; t < s.warm * TICK_RATE; t++) {
      b.before(t);
      w.tick();
    }
    mark(`ticks ${policy} ${ticks}`);
    for (let i = 0; i < ticks; i++, t++) {
      b.before(t);
      w.tick();
    }
    mark("end");
    if (policy === "rule") {
      // The questions of 30 ticks, as put, then put and answered `replays` times in all.
      const d = w.host.decide, put = d.put.bind(d), asked: number[][] = [];
      let tickAsked: number[] = [];
      d.put = (point, e, rung, back = false) => {
        tickAsked.push(point, e, rung, back ? 1 : 0);
        put(point, e, rung, back);
      };
      for (let i = 0; i < 30; i++, t++) {
        tickAsked = [];
        b.before(t);
        w.tick();
        asked.push(tickAsked);
      }
      d.put = put;
      const tick = w.world.tick;
      const replay = (n: number): void => {
        for (let r = 0; r < n; r++) {
          const q = asked[r % asked.length]!;
          for (let k = 0; k < q.length; k += 4) d.put(q[k]!, q[k + 1]!, q[k + 2]!, q[k + 3] === 1);
          d.step(tick);
        }
      };
      replay(asked.length * 4);
      const given = d.counts.reduce((a, c) => a + c.answered + c.none, 0);
      mark(`row ${replays}`);
      replay(replays);
      mark("end");
      writeSync(2, `@@answers ${(d.counts.reduce((a, c) => a + c.answered + c.none, 0) - given) / replays}\n`);
      writeSync(2, `@@questions ${asked.reduce((a, q) => a + q.length / 4, 0) / asked.length}\n`);
    }
    w.host.shutdown();
  }
}

/** Sums the bytes each marked section of a collection log allocated: every collection's `ca` (allocated this cycle) between its marks. */
export function readAlloc(log: string): { name: string; bytes: number }[] {
  const out: { name: string; bytes: number }[] = [];
  let name: string | null = null, kb = 0;
  for (const line of log.split("\n")) {
    if (line.startsWith("@@mark ")) {
      if (name !== null) out.push({ name, bytes: kb * 1024 });
      const next = line.slice(7).trim();
      name = next === "end" ? null : next;
      kb = 0;
      continue;
    }
    if (name === null) continue;
    const m = /START M [0-9.]+kb => [A-Za-z]+, ca=([0-9.]+)kb/.exec(line);
    if (m) kb += Number(m[1]);
  }
  return out;
}

/**
 * Whose the long decide parts of a `--why` run were, from its marked collection log: on the run queue for half of it or
 * more (the machine's), a collection in that tick pausing half of it or more, or neither (the row's own work).
 */
export function readWhy(log: string, over: number): { slow: number; queued: number; gc: number; own: number; worst: { us: number; queued: number; gc: number }[] } {
  const out = { slow: 0, queued: 0, gc: 0, own: 0, worst: [] as { us: number; queued: number; gc: number }[] };
  let gc = 0;
  for (const line of log.split("\n")) {
    const p = /p=([0-9.]+)ms/.exec(line);
    if (line.includes("START M") && p) gc += Number(p[1]) * 1000;
    if (!line.startsWith("@@tick ")) continue;
    const [, us, q] = line.split(" ").map(Number) as [number, number, number];
    if (us > over) {
      out.slow++;
      if (q >= us / 2) out.queued++;
      else if (gc >= us / 2) out.gc++;
      else out.own++;
      out.worst.push({ us, queued: q, gc });
    }
    gc = 0;
  }
  out.worst.sort((a, b) => b.us - a.us);
  out.worst.length = Math.min(out.worst.length, 10);
  return out;
}

// ---------------------------------------------------------------- memory and the log

/** The classes whose typed arrays are the decider's own: its points' owners and what they keep. */
const OWN = new Set(["Decide", "Nav", "Reach", "Probe", "Pick", "DriveArc", "Actions", "Pool", "Rings", "Fan", "Table", "Asked", "Waiting", "Pricing", "Ahead", "Found", "PathFinder", "Array", "Object"]);

/** Bytes of the typed arrays reachable from `root` through fields of the decider's own classes, each buffer once. */
function typedBytes(root: unknown, seen: Set<ArrayBufferLike>, objects = new Set<object>()): number {
  if (root === null || typeof root !== "object" || objects.has(root)) return 0;
  objects.add(root);
  if (ArrayBuffer.isView(root)) {
    if (seen.has(root.buffer)) return 0;
    seen.add(root.buffer);
    return root.buffer.byteLength;
  }
  if (!OWN.has((root as object).constructor?.name ?? "Object")) return 0;
  let n = 0;
  for (const v of Object.values(root)) n += typedBytes(v, seen, objects);
  return n;
}

/** The decider's fixed memory on a world of the Miami slice: each owner's typed arrays, and in all. */
export function pools(): { name: string; bytes: number }[] {
  const w = lab(miamiSlice().map, 1), host = w.host, mind = host.creatures.mind, nav = mind.ladder as unknown as Nav;
  // The world and the systems the points read are not the decider's: never walked into.
  const theirs: object[] = [w.world, host, mind, host.courses, host.cast.cast.world, host.game, host.game.players.blocking, host.decide];
  const seen = new Set<ArrayBufferLike>(), of = (x: unknown) => typedBytes(x, seen, new Set(theirs.filter((o) => o !== x)));
  const scratch = new Decide({ world: w.world, lane: host.game.lane, weights: null });
  const rows = [
    { name: "nav: pool, ladder, rings, actions", bytes: of(nav) },
    { name: "nav.reach", bytes: of(mind.reacher) },
    { name: "nav.probe", bytes: of(new Probe(w.world, mind)) },
    { name: "nav.pick", bytes: of(host.courses.pick) },
    { name: "drive.arc", bytes: of(new DriveArc(scratch, w.world, host.cast.cast.world, () => -1, () => false)) },
    { name: "the decider: queues, waiting rings, the tables left", bytes: of(host.decide) },
  ];
  host.shutdown();
  return [...rows, { name: "in all", bytes: rows.reduce((a, r) => a + r.bytes, 0) }];
}

/** The decision log at its default sample over a run of scene `s`: lines and bytes, a day's megabytes at that pace, and the writes. */
export async function logRun(s: Spec, dir: string): Promise<{ lines: number; bytes: number; dropped: number; seconds: number; perDayMB: number; writes: number }> {
  // With no clock, so a busy machine's lane does not cut the answers the log would sample.
  const b = build({ ...s, policy: "rule", clock: false }), w = b.lab, d = w.host.decide;
  const log = new LineLog(dir, "decide-bench");
  const ctx = (d as unknown as { ctx: { log: LineLog | null; settings?: () => { policy: string; sample: number; megabytes: number } } }).ctx;
  ctx.log = log;
  ctx.settings = () => ({ policy: "*=rule", sample: 256, megabytes: 64 });
  let writes = 0;
  const flush = log.flush.bind(log);
  log.flush = () => (writes++, flush());
  const ticks = s.seconds * TICK_RATE;
  for (let t = 0; t < ticks; t++) {
    b.before(t);
    w.tick();
    // The game's loop waits between ticks; so the writes under way end.
    if (t % 10 === 0) await Bun.sleep(0);
  }
  await d.flush();
  const seconds = ticks / TICK_RATE;
  w.host.shutdown();
  return { lines: log.written, bytes: log.bytes, dropped: log.dropped, seconds, perDayMB: ((log.bytes / seconds) * 86400) / 1048576, writes };
}

// ---------------------------------------------------------------- the gates

/** The median of `v`. */
const mid = (v: readonly number[]): number => (v.length ? Float64Array.from(v).sort()[v.length >> 1]! : NaN);

/**
 * The gates from runs of the matrix (one file a core): for each scene, mover count and nearness, each policy's decide
 * part (the median over rounds of each run's median, and the worst of any run's 99th percentile and worst tick), the
 * whole tick's median against the policy off's, with the spread of the off rounds as its noise, and the answers a tick.
 */
export function summary(results: readonly Result[]): string[] {
  const out: string[] = [];
  const groups = new Map<string, Result[]>();
  for (const r of results) {
    const k = `${r.spec.scene} ${r.spec.movers} ${r.spec.near ? "near" : "none"}${r.spec.flyers ? ` ${r.spec.flyers} flyers` : ""}${r.spec.caps ? ` caps ${r.spec.caps.join("/")}` : ""}${r.spec.budget !== undefined ? ` budget ${r.spec.budget}` : ""}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const [k, rs] of groups) {
    const of = (p: PolicyName) => rs.filter((r) => r.spec.policy === p);
    const off = of("off"), offTicks = off.map((r) => r.tick.median / 1000), noise = offTicks.length > 1 ? Math.max(...offTicks) - Math.min(...offTicks) : NaN;
    const loads = rs.map((r) => r.load[0]), load = `load ${Math.min(...loads).toFixed(1)} to ${Math.max(...loads).toFixed(1)}`;
    out.push(`${k} (${rs.length} runs, ${load}${Math.max(...loads) >= 6 ? ", INDICATIVE" : ""}):`);
    for (const p of ["off", "watch", "rule"] as const) {
      const r = of(p);
      if (r.length === 0) continue;
      const dMed = mid(r.map((x) => x.parts.row.median)) / 1000, dP99 = Math.max(...r.map((x) => x.parts.row.p99)) / 1000, dMost = Math.max(...r.map((x) => x.parts.row.most)) / 1000;
      const oP99 = Math.max(...r.map((x) => x.parts.rowOwn.p99)) / 1000, oMost = Math.max(...r.map((x) => x.parts.rowOwn.most)) / 1000;
      const tick = mid(r.map((x) => x.tick.median / 1000)), vsOff = tick - mid(offTicks);
      const gate = p === "off" ? "" : `; decide median ${dMed <= 0.1 ? "met" : "NOT met"} (0.1), worst ${dMost <= 0.5 ? "met" : "NOT met"} (0.5), worst off the run queue ${oMost <= 0.5 ? "met" : "NOT met"}; tick ${Number.isNaN(noise) ? "?" : Math.abs(vsOff) <= Math.max(noise, 0.05) ? "within noise" : vsOff < 0 ? "cheaper" : "DEARER"}`;
      const per = r[0]!.perTick, cuts = r.flatMap((x) => x.points).reduce((a, q) => ({ over: a.over + q.over, late: a.late + q.late }), { over: 0, late: 0 });
      out.push(`  ${p.padEnd(5)} decide ${dMed.toFixed(3)} ms median, 99th ${dP99.toFixed(3)}, worst ${dMost.toFixed(3)} (off the run queue ${oP99.toFixed(3)}, ${oMost.toFixed(3)}); tick ${tick.toFixed(2)} ms (${vsOff >= 0 ? "+" : ""}${vsOff.toFixed(2)} on off, noise ${noise.toFixed(2)}); creatures ${(mid(r.map((x) => x.parts.creatures.median)) / 1000).toFixed(2)}, courses ${(mid(r.map((x) => x.parts.courses.median)) / 1000).toFixed(3)}, cast ${(mid(r.map((x) => (x.parts.cast?.median ?? 0) + x.parts.drivers.median)) / 1000).toFixed(3)}, flight ${(mid(r.map((x) => x.parts.flight?.median ?? 0)) / 1000).toFixed(3)} (worst ${(Math.max(...r.map((x) => x.parts.flight?.most ?? 0)) / 1000).toFixed(3)}); worst tick ${(Math.max(...r.map((x) => x.tick.most)) / 1000).toFixed(2)} (off the run queue ${(Math.max(...r.map((x) => x.tickOwn?.most ?? NaN)) / 1000).toFixed(2)}); a tick yes ${per.yes.mean.toFixed(1)} (most ${per.yes.most}), probes ${per.probe.mean.toFixed(1)} (${per.probe.most}), rings ${per.ring.mean.toFixed(1)} (${per.ring.most}); cut over ${cuts.over}, late ${cuts.late}; stuck ${mid(r.map((x) => x.stuckTicks))}, done ${mid(r.map((x) => x.done))}${gate}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- the matrix

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const list = <T extends string>(name: string, all: readonly T[], dflt: readonly T[]): T[] => (arg(name)?.split(",").filter((v): v is T => all.includes(v as T)) ?? [...dflt]);
const f1 = (v: number): string => (Number.isFinite(v) ? v.toFixed(1) : "-");

function child(args: string[], env: Record<string, string> = {}): { out: string; err: string } {
  const p = Bun.spawnSync(["bun", import.meta.path, ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
  if (p.exitCode !== 0) throw new Error(`a run failed (${args.join(" ")}): ${p.stderr.toString().slice(-2000)}`);
  // A map may say something as it loads: the result is the last line.
  const lines = p.stdout.toString().trim().split("\n");
  return { out: lines[lines.length - 1] ?? "", err: p.stderr.toString() };
}

function line(r: Result): string {
  const p = r.parts, pts = r.points.filter((q) => q.put > 0).map((q) => `${q.name} ${q.answered}/${q.put}${q.cut ? ` cut ${q.cut}${q.late ? ` (late ${q.late})` : ""}` : ""}`).join(", ");
  const fair = r.fair ? `; heard ${r.fair.filter((q) => q.asked > 0).map((q) => `${q.name} ${q.answered}/${q.asked}${q.starved ? ` starved ${q.starved}` : ""}`).join(", ")}` : "";
  return `${r.spec.scene} ${r.movers} ${r.spec.near ? "near" : "none"} ${r.spec.policy.padEnd(5)}${r.spec.caps ? ` caps ${r.spec.caps.join("/")}` : ""}${r.spec.budget !== undefined ? ` budget ${r.spec.budget}` : ""}${r.spec.clock === false ? " no clock" : ""}${r.spec.flyers ? ` ${r.spec.flyers} flyers` : ""} load ${r.load[0].toFixed(1)}: tick ${f1(r.tick.median / 1000)} ms; decide ${f1(p.row.median)} µs, 99th ${f1(p.row.p99)}, most ${f1(p.row.most)} (off the run queue: 99th ${f1(p.rowOwn.p99)}, most ${f1(p.rowOwn.most)});${r.yielded ? ` lane gave way in ${r.yielded} ticks;` : ""} creatures ${f1(p.creatures.median)}, courses ${f1(p.courses.median)}, cast ${f1(p.cast.median + p.drivers.median)};${r.spec.flyers ? ` flight ${f1(p.flight.median)}, 99th ${f1(p.flight.p99)}, most ${f1(p.flight.most)}; tick 99th ${f1(r.tick.p99 / 1000)} ms, most ${f1(r.tick.most / 1000)} (off the run queue ${f1(r.tickOwn.most / 1000)});` : ""} a tick rings ${f1(r.perTick.ring.mean)} probes ${f1(r.perTick.probe.mean)} yes ${f1(r.perTick.yes.mean)}; stuck ${r.stuckTicks}, done ${r.done}; ${pts}${fair}`;
}

export function benchDecide(section: Section, record: Row): void {
  section("The decider: 500 movers of the mix on the Miami streets with 50 cars, every chunk near a player, today's code and the rule");
  for (const policy of ["off", "rule"] as const) {
    const r = run({ scene: "mix", movers: 500, near: true, policy, seed: 1, warm: 5, seconds: 10, cars: 50 });
    const gate = (v: number) => (policy === "rule" ? v : null);
    record(`${policy}: the decider's step, median`, r.parts.row.median / 1000, "ms", gate(0.1));
    record(`${policy}: the decider's step, worst tick off the run queue`, r.parts.rowOwn.most / 1000, "ms", gate(0.5));
    record(`${policy}: the decider's step, worst tick`, r.parts.row.most / 1000, "ms");
    record(`${policy}: whole tick, median`, r.tick.median / 1000, "ms");
    record(`${policy}: rings answered a tick, most`, r.perTick.ring.most, "", gate(4));
  }
}

if (import.meta.main) {
  const at = process.argv.indexOf("--child");
  if (at >= 0) {
    const mode = process.argv[at + 1]!, spec = JSON.parse(process.argv[at + 2]!) as Spec;
    if (mode === "run") console.log(JSON.stringify(run(spec)));
    else if (mode === "answers") console.log(JSON.stringify(answers(spec)));
    else if (mode === "alloc") allocChild(spec, Number(arg("--ticks") ?? 3000), Number(arg("--replays") ?? 10000));
    process.exit(0);
  }
  const out = arg("--out") ?? ".cache/decide/bench/runs.json";
  mkdirSync(dirname(out), { recursive: true });
  const scenes = list("--scenes", SCENES, SCENES), movers = (arg("--movers") ?? "100,500,2000").split(",").map(Number);
  const nears = list("--near", ["none", "near"] as const, ["none", "near"]), policies = list("--policies", ["off", "watch", "rule"] as const, ["off", "watch", "rule"]);
  const rounds = Number(arg("--rounds") ?? 3), seconds = Number(arg("--seconds") ?? 10), warm = Number(arg("--warm") ?? 5), cars = Number(arg("--cars") ?? 50);
  const caps = arg("--caps")?.split(",").map(Number), budget = arg("--budget") !== undefined ? Number(arg("--budget")) : undefined;
  const base = (scene: SceneName, n: number, near: boolean, policy: PolicyName): Spec => ({ scene, movers: n, near, policy, seed: 1, warm, seconds, cars, ...(caps ? { caps } : {}), ...(budget !== undefined ? { budget } : {}), ...(process.argv.includes("--fair") ? { fair: true } : {}), ...(process.argv.includes("--no-clock") ? { clock: false } : {}), ...(arg("--flyers") ? { flyers: Number(arg("--flyers")) } : {}) });
  if (process.argv.includes("--pools")) {
    for (const r of pools()) console.log(`${r.name.padEnd(40)} ${(r.bytes / 1024).toFixed(1).padStart(9)} KB`);
  } else if (process.argv.includes("--log")) {
    const dir = ".cache/decide/bench/log";
    const r = await logRun({ ...base("mix", Number(arg("--movers") ?? 500), true, "rule"), seconds: Number(arg("--seconds") ?? 60) }, dir);
    console.log(`the decision log, one answer in 256, ${r.seconds} s of the mix: ${r.lines} lines (${r.dropped} dropped), ${(r.bytes / 1024).toFixed(0)} KB, ${(r.bytes / Math.max(1, r.lines)).toFixed(0)} bytes a line; ${r.perDayMB.toFixed(1)} MB a day at this pace, where the cap is 64; ${r.writes} writes, one in ${(r.seconds / Math.max(1, r.writes)).toFixed(1)} s`);
  } else if (process.argv.includes("--alloc")) {
    const scene = list("--scenes", SCENES, ["mix"])[0]!, n = Number(arg("--movers") ?? 500), ticks = Number(arg("--ticks") ?? 3000), replays = Number(arg("--replays") ?? 10000);
    const { err } = child(["--child", "alloc", JSON.stringify(base(scene, n, true, "rule")), "--ticks", String(ticks), "--replays", String(replays)], { BUN_JSC_logGC: "1" });
    writeFileSync(out.replace(/\.json$/, "-alloc.log"), err);
    // On one core the engine's log leaves out what each cycle allocated.
    if (!err.includes("ca=")) console.log("NOT MEASURED: the collection log says nothing of bytes allocated; run --alloc on more than one core (no taskset)");
    const questions = Number(/@@questions ([0-9.]+)/.exec(err)?.[1] ?? NaN);
    for (const s of readAlloc(err)) {
      const [what, policy, count] = s.name.split(" ");
      if (what === "ticks") console.log(`${scene} ${n}, ${policy}: ${(s.bytes / 1024).toFixed(0)} KB over ${count} ticks, ${(s.bytes / Number(count)).toFixed(0)} bytes a tick`);
      else console.log(`the decider's row alone, ${questions.toFixed(0)} questions a tick put (${Number(/@@answers ([0-9.]+)/.exec(err)?.[1] ?? NaN).toFixed(1)} answered) ${policy} times: ${(s.bytes / 1024).toFixed(0)} KB, ${(s.bytes / Number(policy)).toFixed(1)} bytes a tick`);
    }
  } else if (process.argv.includes("--flight")) {
    // Flyers on worlds of their own: suits round the lab's slaloms, a board along a street, a helicopter round its slalom.
    for (const n of [8, 32]) {
      const r = flightBench(n, seconds, 300);
      console.log(`${n} suits round slaloms, load ${loadavg()[0]!.toFixed(1)}: the flight part ${(r.median * 1000).toFixed(1)} µs median, 99th ${(r.p99 * 1000).toFixed(1)}, 99.9th ${(r.p999 * 1000).toFixed(1)}, worst ${(r.worst * 1000).toFixed(1)}; creatures ${(r.creatures * 1000).toFixed(1)}; ${r.looks.toFixed(2)} looks and ${r.steps.toFixed(1)} steps a tick, ${r.cut} cut`);
    }
    const ride = (name: string, l: Lab, done: () => boolean, limit: number): void => {
      const parts = l.host.game.parts, fl: number[] = [], rd: number[] = [], tk: number[] = [];
      for (let t = 0; t < limit && !done(); t++) {
        const f0 = parts.all[PART.flight]!, r0 = parts.all[PART.riders]!, from = performance.now();
        l.tick();
        tk.push((performance.now() - from) * 1000);
        fl.push((parts.all[PART.flight]! - f0) * 1000);
        rd.push((parts.all[PART.riders]! - r0) * 1000);
      }
      const a = stat(fl), b = stat(rd), c = stat(tk);
      console.log(`${name}, ${tk.length} ticks, load ${loadavg()[0]!.toFixed(1)}: flight part ${f1(a.median)} µs, 99th ${f1(a.p99)}, worst ${f1(a.most)}; riders part ${f1(b.median)}, 99th ${f1(b.p99)}, worst ${f1(b.most)}; tick ${f1(c.median)}, worst ${f1(c.most)}`);
      l.host.shutdown();
    };
    const board = buildSkate(skateScene("streets", 1), "pilot");
    ride("a board along a street", board.lab, () => board.skater.pilot.done, board.scene.limit);
    const heli = buildHeli(heliScene("slalom", 1), "pilot");
    ride("a helicopter round a slalom", heli.lab, () => heli.flyer.pilot.done, heli.scene.limit);
  } else if (process.argv.includes("--summary")) {
    const files = process.argv.slice(process.argv.indexOf("--summary") + 1).filter((a) => !a.startsWith("--"));
    for (const file of files) {
      console.log(`\n${file}`);
      for (const l of summary(JSON.parse(await Bun.file(file).text()) as Result[])) console.log(l);
    }
  } else if (process.argv.includes("--why")) {
    const over = Number(arg("--over") ?? 500);
    for (const scene of scenes) for (const n of movers) for (const near of nears) {
      const { out: text, err } = child(["--child", "run", JSON.stringify({ ...base(scene, n, near === "near", "rule"), why: true })], { BUN_JSC_logGC: "1" });
      const r = JSON.parse(text) as Result, why = readWhy(err, over);
      console.log(line(r));
      console.log(`  decide parts over ${over} µs: ${why.slow}; on the run queue ${why.queued}, in a collection ${why.gc}, the row's own ${why.own}; longest ${why.worst.map((x) => `${x.us.toFixed(0)} (queued ${x.queued.toFixed(0)}, collecting ${x.gc.toFixed(0)})`).join(", ")}`);
    }
  } else if (process.argv.includes("--answers")) {
    const all: unknown[] = [];
    for (const scene of scenes) for (const n of movers) {
      const { out: text } = child(["--child", "answers", JSON.stringify(base(scene, n, true, "rule"))]);
      const r = JSON.parse(text) as ReturnType<typeof answers>;
      all.push({ scene, movers: n, ...r });
      console.log(`\n${scene}, ${n} movers, the rule, load ${r.load[0].toFixed(1)}: the answers' own work a tick ${f1(r.tickOwn.median)} µs, 99th ${f1(r.tickOwn.p99)}, most ${f1(r.tickOwn.most)}; of it the rings' ${f1(r.tickRings.median)}, 99th ${f1(r.tickRings.p99)}, most ${f1(r.tickRings.most)}`);
      for (const a of r.rows) {
        const wk = Object.entries(a.work).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v.toFixed(1)} (most ${a.most[k as keyof typeof work]})`).join(", ");
        console.log(`  ${a.point.padEnd(10)} ${String(a.answers).padStart(6)}: as given ${f1(a.first.median)} µs, 99th ${f1(a.first.p99)}, most ${f1(a.first.most)}; least of six ${f1(a.least.median)}, 99th ${f1(a.least.p99)}, most ${f1(a.least.most)}; over ${SLOW} µs ${a.slow}: slow again ${a.again}, queued ${a.queued}, other ${a.other}${wk ? `; ${wk}` : ""}`);
      }
    }
    writeFileSync(out.replace(/\.json$/, "-answers.json"), JSON.stringify(all, null, 1));
  } else {
    const results: Result[] = [];
    for (const scene of scenes) for (const n of movers) for (const near of nears) for (let round = 0; round < rounds; round++) for (const policy of policies) {
      const { out: text } = child(["--child", "run", JSON.stringify(base(scene, n, near === "near", policy))]);
      const r = JSON.parse(text) as Result;
      results.push(r);
      console.log(line(r));
      writeFileSync(out, JSON.stringify(results, null, 1));
    }
  }
}
