// Builds a creature scene (creature-scenes.ts) on the lab's world (tools/decide/world.ts) and plays it through the game: a
// tame pteranodon flown by server/flight.ts with the buttons its body has, which the creatures' step reads. Its point is
// found as the game finds one (server/courses.ts landing): a place to come down on, or one to hold over. `pilot` flies
// with the look-ahead, `base` with the reflex alone, straight at the next gate.

import type { Flown } from "../../server/flight.ts";
import type { EntityRecord } from "../../server/records.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { GATE_CATCH, GATE_LAND, GATE_NEAR, GATE_STOP } from "../../shared/flight/course.ts";
import { CENTRE, type CreatureCraft } from "../../shared/flight/creature.ts";
import { creatureEnvelope } from "../../shared/flight/creature-measure.ts";
import { flyTo } from "../../shared/flight/creature-route.ts";
import { BOLD, EVEN, TIMID, traitsOf, type Traits } from "../../shared/flight/traits.ts";
import { MODE_FLYER, STAMINA_UNITS, type MoveParams } from "../../shared/sim/character.ts";
import { BODY_KEYS, flownFeed, SheetKeeper } from "./sheet.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { capsuleFree, groundUnder } from "../../shared/world/collide.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import type { MapData } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab, stateHash, type Lab } from "../decide/world.ts";
import { CREATURE_FAMILIES, Frame, creatureScene, type CreatureFamily, type CreatureScene } from "./creature-scenes.ts";
import { freeAt, LAB_PRICES, LAB_RULES, LAB_TRAITS, LAB_TUNE } from "./lab.ts";
import { flightWay } from "./oracle.ts";
import type { Mode, Played } from "./played.ts";
import { touchesOf, watchTouches } from "./touch.ts";

export const CREATURE_SPECIES = "core:pteranodon";
/** The team the lab's tames are of. */
const TEAM = 77;
/** How far the oracle's grid reaches round a scene, and above it, metres; and its cells. */
const ORACLE = { cell: 2, margin: 70, above: 90 };

function traitsFor(seed: number): Traits {
  const n = LAB_TRAITS.name;
  return n === "bold" ? BOLD : n === "timid" ? TIMID : n === "seeded" ? traitsOf(seed) : EVEN;
}

/** The map a scene stands on: flat or a wood, its rises raised. */
function mapOf(s: CreatureScene): MapData {
  if (s.map.kind === "wood") return flatMap(s.map.chunks, { nodes: [{ seed: 11 + s.seed, perChunk: s.map.trees!, kinds: [["core:tree", 2], ["core:banyan", 1]], allowCell: 0, allow: null }] });
  if (s.rises.length === 0) return flatMap(s.map.chunks);
  const side = (s.map.chunks * CHUNK_SIZE) / TERRAIN_CELL + 1, fr = new Frame(s.frame.x0, s.frame.z0, s.frame.quarter);
  const heights = new Uint16Array(side * side);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const x = i * TERRAIN_CELL, z = j * TERRAIN_CELL, f = fr.f(x, z), l = fr.l(x, z);
      let y = 0;
      for (const r of s.rises) if (f >= r.f0 && f <= r.f1 && l >= r.l0 && l <= r.l1 && r.top > y) y = r.top;
      heights[j * side + i] = Math.round((y + 32) * 256);
    }
  }
  return flatMap(s.map.chunks, { heights });
}

/** The tables the creatures' step reads a kind's moves from (server/creatures.ts), for the lab to change as content would. */
interface Tables {
  tameFlight: (MoveParams | null)[];
  wildFlight: (MoveParams | null)[];
}

/** A tame of TEAM at (x, `y` over the ground, z), in its own flight where `aloft`; -1 where there is no room. */
export function tameFlyer(l: Lab, x: number, y: number, z: number, yaw: number, aloft: boolean, team = TEAM): number {
  const host = l.host, ents = l.world.ents, reg = l.world.reg, kind = reg.index.get(CREATURE_SPECIES)!;
  const ground = groundUnder(l.world.hf, x, z, reg.move[kind]!.radius);
  const e = host.creatures.spawn(kind, x, z, 1, "admin", aloft ? ground + y : undefined);
  if (e < 0) return -1;
  const rec = host.records.byPid.get(ents.pid[e]!)!;
  if (team !== 0 && !host.taming.give(rec, { pid: 0, team } as EntityRecord, 0.9, "forced")) return -1;
  ents.yaw[e] = Math.round((yaw / (2 * Math.PI)) * 65536) & 0xffff;
  if (aloft) {
    ents.mode[e] = MODE_FLYER;
    ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
  }
  return e;
}

export interface BuiltCreature {
  scene: CreatureScene;
  lab: Lab;
  flyer: Flown;
  other: Flown | null;
  e: number;
  faults: string[];
}

export function buildCreature(s0: CreatureScene, mode: Mode): BuiltCreature {
  const s: CreatureScene = structuredClone(s0);
  const l = lab(mapOf(s), s.seed);
  for (const [name, value] of Object.entries(LAB_RULES)) l.host.rules.assign(name, value, "console");
  const w = l.world, reg = w.reg, faults: string[] = [], kind = reg.index.get(CREATURE_SPECIES)!;
  for (const p of s.pieces) {
    const k = reg.index.get(p.id);
    if (k === undefined || w.structs.add(k, p.x, p.y, p.z, Math.round((p.yaw / (2 * Math.PI)) * 65536), 0, 10000) < 0) faults.push(`piece ${p.id} not set down`);
  }
  const tables = l.host.creatures as unknown as Tables;
  // Ridden, its flight spends stamina; a tuning changes its moves as content would.
  if (s.ridden) tables.tameFlight[kind] = reg.tamedMove[kind]!;
  if (Object.keys(LAB_TUNE).length > 0) {
    tables.tameFlight[kind] = { ...tables.tameFlight[kind]!, ...LAB_TUNE } as MoveParams;
    tables.wildFlight[kind] = { ...tables.wildFlight[kind]!, ...LAB_TUNE } as MoveParams;
  }
  const pm = reg.move[kind]!;
  const ground = groundUnder(w.hf, s.start.x, s.start.z, pm.radius);
  if (!capsuleFree(w, s.start.x, ground + (s.start.aloft ? s.start.y : 0.05), s.start.z, pm.radius + 1, pm.height)) {
    const at = freeAt(l, s.start.x, ground + (s.start.aloft ? s.start.y : 0.05), s.start.z, pm.radius, pm.height);
    if (!at) faults.push("start inside something");
    else {
      faults.push("start moved");
      s.start.x = at.x;
      s.start.z = at.z;
    }
  }
  const e = tameFlyer(l, s.start.x, s.start.y, s.start.z, s.start.yaw, s.start.aloft);
  if (e < 0) throw new Error(`${s.family} ${s.seed}: no room for the flyer`);
  if (s.stamina !== undefined) w.ents.stamina[e] = Math.min(w.ents.staminaMax[e]!, s.stamina) * STAMINA_UNITS;
  const flight = l.host.flight;
  const flyer = flight.fly(e, "creature");
  if (!flyer) throw new Error(`${s.family} ${s.seed}: the flight row will not fly it`);
  const env = creatureEnvelope((flyer.craft as CreatureCraft).p);
  // A point with no height is flown to as the game flies one: a way found round or over, and down there or over it.
  const last = s.gates[s.gates.length - 1]!;
  if (last.kind === GATE_LAND && last.y !== last.y) {
    flyTo(flyer.course, w, w.ents.x[e]!, w.ents.y[e]!, w.ents.z[e]!, last.x, last.z, last.radius, pm.radius, pm.height);
    s.gates = [];
    for (let i = 0; i < flyer.course.n; i++) s.gates.push({ kind: flyer.course.kind[i]!, x: flyer.course.gx[i]!, y: flyer.course.gy[i]!, z: flyer.course.gz[i]!, hw: flyer.course.hw[i]!, hh: flyer.course.hh[i]!, radius: flyer.course.radius[i]! });
  }
  // Among what stands, the place must have a way to it a body fits through; the way found is the bound.
  const end = s.gates[s.gates.length - 1]!;
  if ((end.kind === GATE_LAND || end.kind === GATE_STOP) && (s.rises.length > 0 || s.map.kind === "wood")) {
    const y1 = end.kind === GATE_LAND ? end.y : end.y - pm.height / 2;
    const way = flightWay(w, s.start.x, w.ents.y[e]!, s.start.z, end.x, y1, end.z, pm.radius, pm.height, Math.max(ORACLE.cell * 1.5, end.radius), ORACLE);
    if (way !== way) faults.push("no way");
    else s.way = Math.round(way * 100) / 100;
  }
  s.bound = Math.round((s.way / env.sprint) * 100) / 100;
  watchTouches(flyer.pilot, w, e, pm.radius, pm.height);
  flyer.pilot.traits = traitsFor(s.seed);
  flyer.pilot.prices = { ...flyer.pilot.prices, ...LAB_PRICES };
  if (mode === "base") flyer.pilot.only = CENTRE;
  let other: Flown | null = null;
  if (s.other) {
    const oe = tameFlyer(l, s.other.x, s.other.y, s.other.z, s.start.yaw, true, 0);
    if (oe < 0) faults.push("no room for the other flyer");
    else {
      other = flight.fly(oe, "creature")!;
      other.pilot.only = CENTRE;
      other.pilot.traits = EVEN;
      other.loop = true;
      for (const p of s.other.path) other.course.add(GATE_NEAR, p.x, p.y, p.z, 0, 1, 4, 4, 4);
    }
    if (other && last.kind === GATE_CATCH) flight.follow(flyer, oe, false, last.radius);
  } else if (flyer.course.n === 0) for (const g of s.gates) flyer.course.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  return { scene: s, lab: l, flyer, other, e, faults };
}

const wrap = (u: number): number => ((u + 32768) & 0xffff) - 32768;

export function playCreatureBuilt(b: BuiltCreature, mode: Mode, trace?: string[]): Played {
  const { scene: s, lab: l, flyer, e } = b;
  const w = l.world, ents = w.ents;
  const env = creatureEnvelope((flyer.craft as CreatureCraft).p);
  const catching = s.gates[0]!.kind === GATE_CATCH;
  let stamina = 0, turn = 0, stopped = 0, arrivedAt = -1, lastStamina = ents.stamina[e]!, lastYaw = ents.yaw[e]!;
  let t = 0, lastDecisions = 0;
  let jerk = 0, paceJerk = 0, lastRate = 0, lastLevel = 0, lastAccel = 0, levelSum = 0, aloft = 0, fast = 0, smoothTicks = 0, fastest = 0;
  // Its moving mode by number (shared/sim/character.ts MODE_).
  const keeper = new SheetKeeper(w, `creature ${s.family}:${s.seed}`, "creature", s.family, s.seed, ["none", "walk", "swim", "ghost", "fly", "flyer"], BODY_KEYS, [flownFeed("creature", flyer, () => ents.mode[e]!)], flyer.course, { kind: { energy: false, coast: false, kite: false, afoot: true, top: env.sprint } });
  for (; t < s.limit; t++) {
    l.tick();
    keeper.tick(t);
    if ((ents.flags[e]! & F_ALIVE) === 0) break;
    const st = ents.stamina[e]!;
    if (st < lastStamina) stamina += (lastStamina - st) / STAMINA_UNITS;
    lastStamina = st;
    const rate = (wrap(ents.yaw[e]! - lastYaw) / 65536) * 360 * TICK_RATE;
    turn += Math.abs(wrap(ents.yaw[e]! - lastYaw));
    lastYaw = ents.yaw[e]!;
    const flying = ents.mode[e] === MODE_FLYER;
    const level = Math.hypot(ents.vx[e]!, ents.vz[e]!), accel = (level - lastLevel) * TICK_RATE;
    if (t > 0 && flying && !flyer.pilot.done) {
      jerk += Math.abs(rate - lastRate) * TICK_RATE;
      paceJerk += Math.abs(accel - lastAccel) * TICK_RATE;
      levelSum += level;
      if (level >= env.sprint * 0.97) fast++;
      if (level > fastest) fastest = level;
      aloft++;
      smoothTicks++;
    }
    lastRate = rate;
    lastLevel = level;
    lastAccel = accel;
    if (Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) < 0.5 && !flyer.pilot.done && !flyer.pilot.resting) stopped++;
    if (trace) {
      const f = flyer.pilot;
      if (f.counts.decisions !== lastDecisions) {
        lastDecisions = f.counts.decisions;
        trace.push(`  look: ${Array.from(f.scores, (v, i) => (v === v ? `${f.craft.manoeuvres[i]!.name} ${v.toFixed(2)}` : "")).filter((x) => x).join(", ")}`);
      }
      trace.push(`${t} x ${ents.x[e]!.toFixed(2)} y ${ents.y[e]!.toFixed(2)} z ${ents.z[e]!.toFixed(2)} v ${ents.vx[e]!.toFixed(2)} ${ents.vy[e]!.toFixed(2)} ${ents.vz[e]!.toFixed(2)} mode ${ents.mode[e]} yaw ${ents.yaw[e]} gate ${f.gate}/${f.course.n}${f.resting ? " rest" : ""}${f.detour ? " detour" : ""} hand ${f.hand >= 0 ? f.craft.manoeuvres[f.hand]!.name : "-"} keys ${flyer.moveZ} ${flyer.yaw} ${flyer.pitch} ${flyer.buttons} st ${(st / STAMINA_UNITS).toFixed(1)} hits ${f.counts.hits} worst ${f.counts.worst.toFixed(1)}`);
    }
    if (flyer.pilot.done && arrivedAt < 0) {
      arrivedAt = t + 1;
      break;
    }
  }
  const played = Math.max(1, t) / TICK_RATE;
  const c = flyer.pilot.counts;
  const arrived = arrivedAt >= 0;
  const out: Played = {
    family: s.family, seed: s.seed, mode,
    gates: flyer.pilot.gate, of: flyer.course.n, arrived, seconds: arrivedAt >= 0 ? arrivedAt / TICK_RATE : NaN, bound: s.bound,
    contacts: c.hits, worst: Math.round(c.worst * 100) / 100, health: 0,
    reserve: c.rests, stamina: Math.round(stamina * 10) / 10,
    switches: Math.round((c.switches / played) * 100) / 100, turn: Math.round(((turn / 65536) * 360) / played), stopped,
    jerk: Math.round(jerk / Math.max(1, smoothTicks)), paceJerk: Math.round((paceJerk / Math.max(1, smoothTicks)) * 10) / 10,
    kept: Math.round((levelSum / Math.max(1, aloft) / env.sprint) * 100) / 100, fast: Math.round((fast / Math.max(1, aloft)) * 100) / 100,
    fastest: Math.round((fastest / env.sprint) * 100) / 100,
    ...(flyer.pilot.traits !== EVEN ? { traits: LAB_TRAITS.name } : {}),
    decisions: c.decisions, steps: c.steps, faults: b.faults, hash: stateHash(w), touched: touchesOf(flyer.pilot),
    held: Object.fromEntries(flyer.pilot.craft.manoeuvres.map((m) => [m.name, c.held[m.id]!])),
  };
  if (catching) out.caught = arrived;
  keeper.finish(out);
  return out;
}

export function playCreature(s: CreatureScene, mode: Mode, trace?: string[]): Played {
  let b: BuiltCreature;
  try {
    b = buildCreature(s, mode);
  } catch (err) {
    return { family: s.family, seed: s.seed, mode, gates: 0, of: s.gates.length, arrived: false, seconds: NaN, bound: s.bound, contacts: 0, worst: 0, health: 0, reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: [`not built: ${(err as Error).message}`], hash: 0 };
  }
  try {
    return playCreatureBuilt(b, mode, trace);
  } finally {
    b.lab.host.shutdown();
  }
}

export const CREATURE_LAB = {
  families: CREATURE_FAMILIES,
  play: (f: string, seed: number, mode: Mode, trace?: string[]) => playCreature(creatureScene(f as CreatureFamily, seed), mode, trace),
};
