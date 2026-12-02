// Builds a skate scene (skate-scenes.ts) on the lab's world (tools/decide/world.ts: a host with no clock, every chunk
// awake) and plays it through the game: a civilian on a street skateboard, ridden by server/flight-skate.ts with keys the
// board's own step reads, as a player's. `pilot` rides with the look-ahead, `base` with the plain carve alone, straight at
// the next gate. tools/flight/play.ts plays one scene (`--craft skate`); tools/flight/audit.ts plays them all.

import { CORE_CONTENT } from "../../content/core.ts";
import { BOARD, BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { openAt, rideRoute, type Skater } from "../../server/flight-skate.ts";
import { createHost } from "../../server/host.ts";
import { compileContent, type Registry } from "../../shared/content/registry.ts";
import type { Def } from "../../shared/content/defs.ts";
import { measureSkate, type SkateEnvelope } from "../../shared/flight/skate-measure.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { writeMap, type MapData } from "../../shared/world/mapfile.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { plainRules } from "../../tests/fixtures/net.ts";
import { corePack } from "../../tests/fixtures/pack.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { CENTRE, SkateCraft, headingOf, pointsGained, rollingUnder } from "../../shared/flight/skate.ts";
import { Body } from "../../shared/sim/character.ts";
import { F_ALIVE } from "../../shared/sim/entities.ts";
import { GRADE_CLEAN, GRADE_PERFECT, GRADE_SLOPPY } from "../../shared/sim/skate-tricks.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { castWorld, HIT_NONE, rayHit } from "../../shared/world/ray.ts";
import { lab, stateHash, type Lab } from "../decide/world.ts";
import { freeAt, mapOf, LAB_PRICES, LAB_RULES, LAB_TRAITS } from "./lab.ts";
import { BOLD, EVEN, TIMID, traitsOf, type Traits } from "../../shared/flight/traits.ts";
import type { Mode, Played } from "./played.ts";
import { LAB_PACE, SKATE_FAMILIES, skateScene, type SkateFamily, type SkateScene } from "./skate-scenes.ts";
import { touchesOf, watchTouches } from "./touch.ts";
import { SheetKeeper } from "./sheet.ts";
import { BTN_CROUCH, BTN_JUMP } from "../../shared/sim/character.ts";

const RIDER = "core:civilian";
const WALKER = "core:civilian";
const CAR = "core:compact";

export interface BuiltSkate {
  scene: SkateScene;
  lab: Lab;
  skater: Skater;
  board: number;
  rider: number;
  /** Walkers and cars on the way, by entity. */
  others: number[];
  /** Boards ridden elsewhere on the map at once, sharing the riding's cap, each up and down a lap of its own. */
  laps: Lap[];
  faults: string[];
}

/** A board ridden up and down its own way, far from the scene's. */
export interface Lap {
  skater: Skater;
  x: number[];
  z: number[];
  back: boolean;
}

/**
 * How many boards the lab rides at once (`SKATE_BOARDS`, the scene's among them), and the riding's cap
 * (`SKATE_STEPS`, FlightSkateStepsPerTick), read from the environment so every audit worker sees them.
 */
export const LAB_BOARDS = { n: Number(process.env.SKATE_BOARDS ?? 1), steps: process.env.SKATE_STEPS ?? "" };

/** Metres every other board's lap keeps from the scene's way, and the length of a lap. */
const LAP_CLEAR = 45, LAP_LENGTH = 24;

/** The other boards' laps: open ground far from all the scene puts down, a way a board rides between its ends. */
function lapsFor(l: Lab, s: SkateScene, n: number, show: boolean, traits: Traits): Lap[] {
  const w = l.world, host = l.host, reg = w.reg, env = boardEnvelope(l), out: Lap[] = [];
  const near: { x: number; z: number }[] = [s.start, ...s.gates, ...s.pieces, ...s.cars, ...s.walkers];
  const side = s.map.chunks * CHUNK_SIZE, used: { x: number; z: number }[] = [];
  for (let gz = 20; gz < side - 20 && out.length < n; gz += 13) {
    for (let gx = 20; gx < side - 20 && out.length < n; gx += 17) {
      if (near.some((p) => Math.hypot(p.x - gx, p.z - gz) < LAP_CLEAR) || used.some((p) => Math.hypot(p.x - gx, p.z - gz) < LAP_LENGTH + 12)) continue;
      const a = openAt(w, env, gx, gz), b = a && openAt(w, env, a.x + LAP_LENGTH, a.z);
      if (!a || !b || near.some((p) => Math.hypot(p.x - b.x, p.z - b.z) < LAP_CLEAR)) continue;
      const r = rideRoute(w, env, a.x, a.z, b.x, b.z);
      if (!r) continue;
      const y = topAt(l, a.x, a.z, w.hf.heightAt(a.x, a.z) + 1.2);
      const board = host.spawnVehicle(BOARD_ID, a.x, a.z, 0, Math.atan2(b.x - a.x, b.z - a.z), { y });
      if (board < 0) continue;
      const door = [0, 0, 0];
      host.urban.door(board, reg.vehicle[w.ents.kind[board]!]!.seats[0]!, reg.move[reg.index.get(RIDER)!]!.radius, door);
      const rider = host.creatures.spawn(reg.index.get(RIDER)!, door[0]!, door[2]!, 1, "admin", topAt(l, door[0]!, door[2]!, y + 0.6));
      const skater = rider >= 0 ? host.skating.ride(board, rider, show) : null;
      if (!skater) continue;
      skater.pilot.traits = traits;
      skater.pilot.prices = { ...skater.pilot.prices, ...LAB_PRICES };
      used.push(a);
      out.push({ skater, x: [a.x, ...r.x, b.x], z: [a.z, ...r.z, b.z], back: true });
    }
  }
  return out;
}

/** Sends a lap's board along its way, the other way from the last time. */
function sendLap(l: Lab, lap: Lap): void {
  const c = lap.skater.course, w = l.world, n = lap.x.length;
  lap.back = !lap.back;
  c.clear();
  for (let i = 1; i < n; i++) {
    const k = lap.back ? n - 1 - i : i, x = lap.x[k]!, z = lap.z[k]!;
    c.add(i === n - 1 ? GATE_STOP : GATE_PASS, x, topAt(l, x, z, w.hf.heightAt(x, z) + 1.2) + 0.9, z, 0, 1, 2, 1.6, 1.5);
  }
  c.faceAlong(lap.x[lap.back ? n - 1 : 0]!, lap.z[lap.back ? n - 1 : 0]!);
}

/** The height of what is under (x, z) from `above`, or the ground's. */
function topAt(l: Lab, x: number, z: number, above: number): number {
  const w = l.world;
  return castWorld(w, x, above, z, 0, -1, 0, above - w.hf.heightAt(x, z) + 1, true) !== HIT_NONE ? above - rayHit.t : w.hf.heightAt(x, z);
}

/** A streets scene's course: its start and stop moved into the open, and gates along a way a board can ride between them. */
function alongStreets(l: Lab, s: SkateScene, faults: string[]): void {
  const end = s.gates[s.gates.length - 1]!;
  const env = boardEnvelope(l);
  const a = openAt(l.world, env, s.start.x, s.start.z), b = openAt(l.world, env, end.x, end.z);
  if (!a || !b) throw new Error("no open ground near the start or the stop");
  if (Math.hypot(a.x - s.start.x, a.z - s.start.z) > 0.5 || Math.hypot(b.x - end.x, b.z - end.z) > 0.5) faults.push("moved into the open");
  const r = rideRoute(l.world, env, a.x, a.z, b.x, b.z);
  if (!r) throw new Error("no way to ride between the start and the stop");
  s.start.x = a.x;
  s.start.z = a.z;
  const gates: SkateScene["gates"] = [];
  let way = 0, px = a.x, pz = a.z;
  for (let i = 0; i < r.x.length; i++) {
    way += Math.hypot(r.x[i]! - px, r.z[i]! - pz);
    px = r.x[i]!;
    pz = r.z[i]!;
    gates.push({ kind: GATE_PASS, x: px, y: NaN, z: pz, hw: 2, hh: 1.6, radius: 0 });
  }
  way += Math.hypot(b.x - px, b.z - pz);
  gates.push({ ...end, x: b.x, z: b.z });
  s.gates = gates;
  const first = gates[0]!;
  s.start.yaw = Math.atan2(first.x - a.x, first.z - a.z);
  s.way = Math.round(way * 100) / 100;
  s.bound = Math.round((way / LAB_PACE) * 100) / 100;
  s.limit = Math.round((3 * s.bound + 10) * TICK_RATE);
}

/** The rider's character as the lab is asked (`--traits`): even unless told otherwise. */
function traitsFor(seed: number): Traits {
  const n = LAB_TRAITS.name;
  return n === "bold" ? BOLD : n === "timid" ? TIMID : n === "seeded" ? traitsOf(seed) : EVEN;
}

/** The board this lab's world has, as its riding measured it. */
function boardEnvelope(l: Lab): SkateEnvelope {
  const reg = l.world.reg, def = reg.vehicle[reg.index.get(BOARD_ID)!]!;
  return l.host.skating.envelope(def as typeof BOARD);
}

const tunedRegs = new Map<string, Registry>();
/** The core content with the board's spec changed by `spec`, compiled once a process, as a server whose content tunes it. */
function boardTuned(spec: Partial<typeof BOARD.spec>): Registry {
  const key = JSON.stringify(spec);
  let reg = tunedRegs.get(key);
  if (!reg) {
    const defs = CORE_CONTENT.map((d): Def => (d.type === "species" && d.id === BOARD_ID ? { ...d, vehicle: { ...BOARD, spec: { ...BOARD.spec, ...spec } } } : d));
    const made = compileContent(defs);
    if (!made.registry) throw new Error(made.errors.join("\n"));
    tunedRegs.set(key, (reg = made.registry));
  }
  return reg;
}

/** A lab world (tools/decide/world.ts) on content `reg`: a host with no clock, every chunk awake. */
function labOn(map: MapData, seed: number, reg: Registry): Lab {
  const pack = corePack();
  const host = createHost(reg, { map: writeMap(map), seed, dev: true, wild: false, config: plainRules(), clips: pack.clips, rigs: pack.header.rigs });
  for (let chunk = 0; chunk < map.dims.chunksX * map.dims.chunksZ; chunk++) {
    host.creatures.watch(chunk, 1);
    host.harvest?.retain(chunk, 0, 1);
  }
  return { host, world: host.world, tick: () => host.game.tick() };
}

/** The scene's map, its ground all of class `ground` where the scene says. */
function mapWith(s: SkateScene): MapData {
  const m = mapOf({ map: s.map });
  if (s.tune?.ground === undefined) return m;
  const n = (s.map.chunks * CHUNK_SIZE) / TERRAIN_CELL + 1, cells = ((n + 1) >> 1) * ((n + 1) >> 1);
  return { ...m, ground: new Uint8Array(cells).fill(s.tune.ground) };
}

/** The scene set down on its own world, the board ridden and given its course; the scene's own faults found and, where they can be, mended. */
export function buildSkate(s0: SkateScene, mode: Mode): BuiltSkate {
  const s: SkateScene = structuredClone(s0);
  const t = s.tune;
  const l = t?.board || t?.ground !== undefined ? labOn(mapWith(s), s.seed, t.board ? boardTuned(t.board) : coreRegistry()) : lab(mapOf({ map: s.map }), s.seed);
  for (const [name, value] of Object.entries(LAB_RULES)) l.host.rules.assign(name, value, "console");
  if (LAB_BOARDS.steps) l.host.rules.assign("FlightSkateStepsPerTick", LAB_BOARDS.steps, "console");
  // A server's settings, as its console sets them: the ground's grip.
  for (const [name, value] of Object.entries(t?.rules ?? {})) l.host.rules.assign(name, value, "console");
  const w = l.world, reg = w.reg, host = l.host, ents = w.ents, faults: string[] = [];
  const env = boardEnvelope(l), riderR = env.riderR, riderH = env.riderH;
  for (const p of s.pieces) {
    const kind = reg.index.get(p.id);
    const y = p.y === p.y ? p.y : w.hf.heightAt(p.x, p.z) + (kind !== undefined ? reg.halfY[kind]! : 0);
    if (kind === undefined || w.structs.add(kind, p.x, y, p.z, Math.round((p.yaw / (2 * Math.PI)) * 65536) & 0xffff, 0, 10000) < 0) faults.push(`piece ${p.id} not set down`);
  }
  if (s.family === "streets") alongStreets(l, s, faults);
  // Gates on the ground take its height there.
  for (const g of s.gates) if (g.y !== g.y) g.y = topAt(l, g.x, g.z, w.hf.heightAt(g.x, g.z) + 1.2) + 0.9;
  // A start inside something built is moved to the nearest free place.
  const above = (s.start.y === s.start.y ? s.start.y : w.hf.heightAt(s.start.x, s.start.z)) + 0.6;
  let y = topAt(l, s.start.x, s.start.z, above);
  if (!capsuleFree(w, s.start.x, y + 0.2, s.start.z, riderR + 0.6, riderH)) {
    const at = freeAt(l, s.start.x, y + 0.2, s.start.z, riderR, riderH);
    if (!at) throw new Error("start inside something built");
    faults.push("start moved");
    s.start.x = at.x;
    s.start.z = at.z;
    y = topAt(l, at.x, at.z, y + 0.6);
  }
  if (s.start.y === s.start.y && Math.abs(y - s.start.y) > 0.1) faults.push(`start at ${y.toFixed(2)} not ${s.start.y}`);
  for (const g of s.gates) {
    const gy = topAt(l, g.x, g.z, g.y + 1);
    if (capsuleFree(w, g.x, gy + 0.2, g.z, riderR, riderH)) continue;
    const at = g.kind === GATE_PASS ? null : freeAt(l, g.x, gy + 0.2, g.z, riderR, riderH);
    if (!at) faults.push(`gate at ${g.x.toFixed(1)},${g.z.toFixed(1)} blocked`);
    else {
      faults.push("stop moved");
      g.x = at.x;
      g.z = at.z;
      g.y = topAt(l, at.x, at.z, gy + 1) + 0.9;
    }
  }
  const board = host.spawnVehicle(BOARD_ID, s.start.x, s.start.z, 0, s.start.yaw, { y });
  if (board < 0) throw new Error("no room for the board");
  const door = [0, 0, 0];
  host.urban.door(board, reg.vehicle[ents.kind[board]!]!.seats[0]!, reg.move[reg.index.get(RIDER)!]!.radius, door);
  let rider = host.creatures.spawn(reg.index.get(RIDER)!, door[0]!, door[2]!, 1, "admin", topAt(l, door[0]!, door[2]!, y + 0.6));
  // No room at the board's door: round the board, a metre or two off.
  for (let k = 0; rider < 0 && k < 16; k++) {
    const a = (k / 8) * Math.PI, d = k < 8 ? 1 : 2, x = s.start.x + Math.sin(a) * d, z = s.start.z + Math.cos(a) * d;
    rider = host.creatures.spawn(reg.index.get(RIDER)!, x, z, 1, "admin", topAt(l, x, z, y + 0.6));
    if (rider >= 0) faults.push("rider set down beside the door");
  }
  if (rider < 0) throw new Error("no room for the rider");
  const others: number[] = [];
  for (const c of s.cars) {
    const e = host.spawnVehicle(CAR, c.x, c.z, 0, c.yaw);
    if (e < 0) faults.push("no room for a car");
    else others.push(e);
  }
  for (const p of s.walkers) {
    const e = host.spawnCreature(WALKER, p.x, p.z, 1, "admin");
    if (e < 0) faults.push("no room for a walker");
    else others.push(e);
  }
  // Blind: ridden by what the content's own board measures, whatever this world's board is.
  const skater = host.skating.ride(board, rider, s.show, t?.blind ? new SkateCraft(measureSkate(BOARD, reg, w.structs.parts), w, s.show ? 1 : 0) : undefined);
  if (skater) watchTouches(skater.pilot, w, rider, skater.craft.env.riderR, skater.craft.env.riderH, board);
  if (!skater) throw new Error("the rider could not get on");
  skater.pilot.prices = { ...skater.pilot.prices, ...LAB_PRICES };
  const laps = LAB_BOARDS.n > 1 ? lapsFor(l, s, LAB_BOARDS.n - 1, s.show, traitsFor(s.seed)) : [];
  if (laps.length < LAB_BOARDS.n - 1) faults.push(`${laps.length + 1} boards of ${LAB_BOARDS.n}`);
  for (let t = 0; t < 60 && !host.urban.seatedNpc(rider); t++) l.tick();
  if (!host.urban.seatedNpc(rider)) throw new Error("the rider never sat down");
  for (const lap of laps) sendLap(l, lap);
  // The scene's own setup: the board rolling as it starts.
  ents.vx[board] = Math.fround(Math.sin(s.start.yaw) * s.start.speed);
  ents.vz[board] = Math.fround(Math.cos(s.start.yaw) * s.start.speed);
  if (mode === "base") skater.pilot.only = CENTRE;
  skater.pilot.traits = traitsFor(s.seed);
  for (const g of s.gates) skater.course.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  skater.course.faceAlong(s.start.x, s.start.z);
  return { scene: s, lab: l, skater, board, rider, others, laps, faults };
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Whether the board at (x, z) touches entity `o`: a body by its radius, a car by its box. */
function touches(l: Lab, o: number, x: number, z: number, r: number): boolean {
  const ents = l.world.ents, reg = l.world.reg, v = reg.vehicle[ents.kind[o]!];
  const dx = x - ents.x[o]!, dz = z - ents.z[o]!;
  if (!v) return Math.hypot(dx, dz) < r + (reg.move[ents.kind[o]!]?.radius ?? 0.4);
  const yaw = ents.vehicleYaw[ents.vrow[o]!]!, c = Math.cos(yaw), sn = Math.sin(yaw);
  const along = Math.max(0, Math.abs(dx * sn + dz * c) - v.spec.halfLength), side = Math.max(0, Math.abs(dx * c - dz * sn) - v.spec.halfWidth);
  return Math.hypot(along, side) < r;
}

/** Plays a built scene to its end or its limit. */
export function playSkateBuilt(b: BuiltSkate, mode: Mode, trace?: string[]): Played {
  const { scene: s, lab: l, skater, board, rider } = b;
  const w = l.world, ents = w.ents, pilot = skater.pilot;
  const rec = l.host.records.byPid.get(ents.pid[rider]!)!;
  const health0 = rec.vitals ? rec.vitals.at(V_HEALTH, w.tick) : 0;
  const body = new Body(), last = new Body();
  ents.loadBody(board, last);
  let t = 0, arrivedAt = -1, turn = 0, stopped = 0, speedSum = 0, speedTicks = 0, topSum = 0, points = 0, crowdHits = 0, lastDecisions = 0;
  const env = skater.craft.env;
  let jerk = 0, paceJerk = 0, lastRate = 0, lastAccel = 0, smoothTicks = 0;
  const grades = [0, 0, 0], touching = new Set<number>();
  const held = skater.keys, view = new Body();
  const keys = () => [held.moveZ / 127, -held.moveX / 127, -held.moveZ / 127, held.moveX / 127, held.buttons & BTN_JUMP ? 1 : 0, held.buttons & BTN_CROUCH ? 1 : 0];
  const yaw = () => (ents.loadBody(board, view), headingOf(view));
  const keeper = new SheetKeeper(w, `skate ${s.family}:${s.seed}`, "skate", s.family, s.seed, ["none"], ["W", "A", "S", "D", "Space", "Crouch"], [{ role: "board", e: board, pilot, keys, yaw }], pilot.course, { kind: { energy: false, coast: false, kite: false, afoot: false, top: 0 } });
  for (; t < s.limit; t++) {
    l.tick();
    keeper.tick(t);
    for (const lap of b.laps) if (lap.skater.pilot.done) sendLap(l, lap);
    ents.loadBody(board, body);
    const sk = body.skate, speed = Math.hypot(body.vx, body.vz);
    const dh = wrap(headingOf(body) - headingOf(last));
    turn += Math.abs(dh);
    // Smoothness, over the ride: the change of its turn rate and of its acceleration along the ground.
    const rate = (dh * 180 / Math.PI) * TICK_RATE, accel = (speed - Math.hypot(last.vx, last.vz)) * TICK_RATE;
    if (t > 0 && !pilot.done) {
      jerk += Math.abs(rate - lastRate) * TICK_RATE;
      paceJerk += Math.abs(accel - lastAccel) * TICK_RATE;
      smoothTicks++;
    }
    lastRate = rate;
    lastAccel = accel;
    if (speed < 0.5 && !pilot.done) stopped++;
    speedSum += speed;
    speedTicks++;
    // What the board could hold where it is: its measured top speed on that ground.
    topSum += env.cruiseFor(rollingUnder(w, body));
    if (sk && last.skate && sk.banks !== last.skate.banks) points += sk.bank;
    // The trick tally counts landings that paid points. A plain ollie also shows a grade.
    if (sk && sk.landed === 0 && sk.grade !== 0 && sk.points > (last.skate?.points ?? 0)) {
      if (sk.grade === GRADE_PERFECT) grades[0]!++;
      else if (sk.grade === GRADE_CLEAN) grades[1]!++;
      else if (sk.grade === GRADE_SLOPPY) grades[2]!++;
    }
    for (const o of b.others) {
      if ((ents.flags[o]! & F_ALIVE) === 0) continue;
      const now = touches(l, o, body.x, body.z, skater.craft.env.riderR);
      if (now && !touching.has(o)) {
        crowdHits++;
        skater.pilot.contact?.(Math.hypot(ents.vx[board]!, ents.vz[board]!));
      }
      if (now) touching.add(o);
      else touching.delete(o);
    }
    if (trace) {
      if (pilot.counts.decisions !== lastDecisions) {
        lastDecisions = pilot.counts.decisions;
        trace.push(`  look: ${Array.from(pilot.scores, (v, i) => (v === v ? `${pilot.craft.manoeuvres[i]!.name} ${v.toFixed(2)}` : "")).filter((x) => x).join(", ")}`);
      }
      trace.push(`${t} x ${body.x.toFixed(2)} y ${body.y.toFixed(2)} z ${body.z.toFixed(2)} v ${speed.toFixed(2)} vy ${body.vy.toFixed(2)} move ${sk?.move ?? 0} trick ${sk?.trick ?? 0} bal ${sk?.balance ?? 0} gate ${pilot.gate}/${pilot.course.n} hand ${pilot.hand >= 0 ? pilot.craft.manoeuvres[pilot.hand]!.name : "-"} keys ${skater.keys.moveX} ${skater.keys.moveZ} ${skater.keys.buttons} seated ${l.host.urban.seatedNpc(rider) ? 1 : 0} hits ${pilot.counts.hits} bails ${skater.bails} pts ${points + pointsGained(null, sk)}`);
    }
    last.copy(body);
    if (pilot.done && arrivedAt < 0) {
      arrivedAt = t + 1;
      break;
    }
  }
  if (body.skate) points += pointsGained(null, body.skate);
  const alive = ents.pid[rider] === rec.pid && (ents.flags[rider]! & F_ALIVE) !== 0;
  const max = rec.vitals?.max[V_HEALTH] ?? 0;
  const health = max <= 0 ? 0 : !alive ? 100 : (100 * Math.max(0, Math.min(health0, health0 - rec.vitals!.at(V_HEALTH, w.tick)))) / max;
  const played = Math.max(1, t) / TICK_RATE;
  const c = pilot.counts;
  const out: Played = {
    family: s.family, seed: s.seed, mode,
    gates: pilot.gate, of: pilot.course.n, arrived: arrivedAt >= 0, seconds: arrivedAt >= 0 ? arrivedAt / TICK_RATE : NaN, bound: s.bound,
    contacts: Math.max(0, c.hits - skater.bails) + crowdHits, worst: Math.round(c.worst * 100) / 100, health: Math.round(health * 10) / 10,
    reserve: 0, stamina: 0,
    switches: Math.round((c.switches / played) * 100) / 100, turn: Math.round(((turn * 180) / Math.PI) / played), stopped,
    decisions: c.decisions, steps: c.steps, faults: b.faults, hash: stateHash(w), touched: touchesOf(skater.pilot),
    bails: skater.bails, speedKept: Math.round((speedSum / Math.max(1, speedTicks)) * 100) / 100,
    speedTop: Math.round((topSum / Math.max(1, speedTicks)) * 100) / 100, points, grades,
    jerk: Math.round(jerk / Math.max(1, smoothTicks)), paceJerk: Math.round((paceJerk / Math.max(1, smoothTicks)) * 10) / 10,
    kept: Math.round((speedSum / Math.max(1, topSum)) * 100) / 100,
    ...(skater.pilot.traits !== EVEN ? { traits: LAB_TRAITS.name } : {}),
  };
  keeper.finish(out);
  return out;
}

export function playSkate(s: SkateScene, mode: Mode, trace?: string[]): Played {
  let b: BuiltSkate;
  try {
    b = buildSkate(s, mode);
  } catch (err) {
    return { family: s.family, seed: s.seed, mode, gates: 0, of: s.gates.length, arrived: false, seconds: NaN, bound: s.bound, contacts: 0, worst: 0, health: 0, reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: [`not built: ${(err as Error).message}`], hash: 0 };
  }
  try {
    return playSkateBuilt(b, mode, trace);
  } finally {
    b.lab.host.shutdown();
  }
}

/** The skate lab as tools/flight/crafts.ts lists it: its families, and seed `seed` of one played. */
export const SKATE_LAB = {
  families: SKATE_FAMILIES,
  play: (family: string, seed: number, mode: Mode, trace?: string[]): Played => playSkate(skateScene(family as SkateFamily, seed), mode, trace),
};
