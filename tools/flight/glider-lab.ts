// Builds a glider scene (glider-scenes.ts) on the lab's world (tools/decide/world.ts) and plays it through the game: a
// civilian with a frond glider minted into its bag, flown by server/flight.ts with keys the creatures' step reads.
// `pilot` flies with the look-ahead, `base` with the plain glide alone (straight at the next gate by the reflex).

import type { Host } from "../../server/host.ts";
import type { Flown } from "../../server/flight.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { GATE_LAND } from "../../shared/flight/course.ts";
import { GLIDER_KNOBS, SEEK } from "../../shared/flight/glider.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { STAMINA_UNITS } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import type { MoveParams } from "../../shared/sim/character.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { lab, stateHash, type Lab } from "../decide/world.ts";
import { freeAt, mapOf, SPECIES, LAB_RULES, LAB_TRAITS, LAB_TUNE } from "./lab.ts";
import { BOLD, EVEN, TIMID, traitsOf, type Traits } from "../../shared/flight/traits.ts";
import { gliderEnvelope } from "../../shared/flight/glider-measure.ts";
import type { Mode, Played } from "./played.ts";
import type { GliderScene } from "./glider-scenes.ts";
import { touchesOf, watchTouches } from "./touch.ts";
import { BODY_KEYS, flownFeed, SheetKeeper, S_GLIDE } from "./sheet.ts";

export const GLIDER_ITEM = "core:frond_glider";

/**
 * A server's tuning to play under, from FLIGHT_GLIDER_TUNE ("gravity=35,MaxFallSpeedMultiplier=0.4"): a name the
 * civilian's moves have changes them, as a content pack would; any other is a rule, as an admin would set it.
 */
const TUNE = (process.env.FLIGHT_GLIDER_TUNE ?? "").split(",").filter((x) => x).map((x) => x.split("=") as [string, string]);

function tune(l: Lab): void {
  if (TUNE.length === 0 && Object.keys(LAB_TUNE).length === 0) return;
  const reg = l.world.reg, kind = reg.index.get(SPECIES)!, p = reg.move[kind]!;
  const moved: Record<string, number> = { ...LAB_TUNE };
  for (const [name, value] of TUNE) {
    if (name in p) moved[name] = Number(value);
    else l.host.rules.assign(name, value, "console");
  }
  // The registry is one a process: its moves are swapped once, so every play of the process flies the same tuned kind.
  if (Object.keys(moved).length > 0 && !tuned.has(p)) {
    const q = { ...p, ...moved };
    tuned.add(q);
    (reg.move as (MoveParams | null)[])[kind] = q;
  }
}
const tuned = new WeakSet<object>();

// The glider's knobs, from GLIDER_KNOBS ("lead=1.5,pace=0.05"), for the lab to try in every worker alike.
for (const pair of (process.env.GLIDER_KNOBS ?? "").split(",").filter((x) => x)) {
  const [name, value] = pair.split("=") as [keyof typeof GLIDER_KNOBS, string];
  if (!(name in GLIDER_KNOBS)) throw new Error(`no glider knob ${name}`);
  GLIDER_KNOBS[name] = Number(value);
}

/** The flyer's character, as the lab's `--traits` says (tools/flight/lab.ts LAB_TRAITS). */
function traitsFor(seed: number): Traits {
  const n = LAB_TRAITS.name;
  return n === "bold" ? BOLD : n === "timid" ? TIMID : n === "seeded" ? traitsOf(seed) : EVEN;
}

export interface BuiltGlider {
  scene: GliderScene;
  lab: Lab;
  flyer: Flown;
  e: number;
  faults: string[];
}

/** A civilian at (x, `y` over the ground, z) carrying a frond glider, folded, facing `yaw`, with `stamina` points; -1 for no room. */
export function gliderUp(host: Host, x: number, y: number, z: number, yaw: number, stamina: number): number {
  const ents = host.world.ents, reg = host.world.reg;
  const e = host.creatures.spawn(reg.index.get(SPECIES)!, x, z, 1, "admin", host.world.hf.heightAt(x, z) + y);
  if (e < 0) return -1;
  const rec = host.records.byPid.get(ents.pid[e]!)!;
  if (host.items.mint(rec, reg.index.get(GLIDER_ITEM)!, 1) !== 1) return -1;
  host.refreshBody(rec);
  ents.yaw[e] = Math.round((yaw / (2 * Math.PI)) * 65536) & 0xffff;
  if (y > 0) ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
  ents.stamina[e] = Math.min(ents.staminaMax[e]!, stamina) * STAMINA_UNITS;
  return e;
}

/** The scene set down on its own world, its flyer given its course; a start inside something built is moved to the nearest free place. */
export function buildGlider(s0: GliderScene, mode: Mode): BuiltGlider {
  const s: GliderScene = structuredClone(s0);
  const l = lab(mapOf(s), s.seed);
  for (const [name, value] of Object.entries(LAB_RULES)) l.host.rules.assign(name, value, "console");
  tune(l);
  const w = l.world, reg = w.reg, faults: string[] = [];
  for (const p of s.pieces) {
    const kind = reg.index.get(p.id);
    if (kind === undefined || w.structs.add(kind, p.x, p.y, p.z, Math.round((p.yaw / (2 * Math.PI)) * 65536), 0, 10000) < 0) faults.push(`piece ${p.id} not set down`);
  }
  const pm = reg.move[reg.index.get(SPECIES)!]!;
  const ground = w.hf.heightAt(s.start.x, s.start.z);
  if (!capsuleFree(w, s.start.x, ground + s.start.y, s.start.z, pm.radius + 1, pm.height)) {
    const at = freeAt(l, s.start.x, ground + s.start.y, s.start.z, pm.radius, pm.height);
    if (!at) faults.push("start inside something built");
    else {
      faults.push("start moved");
      s.start.x = at.x;
      s.start.z = at.z;
    }
  }
  for (const g of s.gates) {
    if (g.kind !== GATE_LAND) continue;
    if (!capsuleFree(w, g.x, g.y + 0.05, g.z, pm.radius, pm.height)) faults.push(`landing at ${g.x.toFixed(1)},${g.z.toFixed(1)} blocked`);
  }
  const e = gliderUp(l.host, s.start.x, s.start.y, s.start.z, s.start.yaw, s.stamina);
  if (e < 0) throw new Error(`${s.family} ${s.seed}: no room for the flyer`);
  const flyer = l.host.flight.fly(e, "glider")!;
  watchTouches(flyer.pilot, w, e, pm.radius, pm.height);
  flyer.pilot.traits = traitsFor(s.seed);
  if (mode === "base") flyer.pilot.only = SEEK;
  for (const g of s.gates) flyer.course.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  flyer.course.faceAlong(s.start.x, s.start.z);
  return { scene: s, lab: l, flyer, e, faults };
}

const wrap = (u: number): number => ((u + 32768) & 0xffff) - 32768;
/** Metres a second of level speed lost or gained that make a pulse; under STILL_LEVEL aloft, more than STILL_HIGH over its landing or off it, it stands still. */
const PULSE = 2, STILL_LEVEL = 2, STILL_HIGH = 3;
/** Ticks down short of the course after which a play is over. */
const DOWN_TICKS = 90;

/** Plays a built scene to its end or its limit. */
export function playGliderBuilt(b: BuiltGlider, mode: Mode, trace?: string[]): Played {
  const { scene: s, lab: l, flyer, e } = b;
  const w = l.world, ents = w.ents;
  const rec = l.host.records.byPid.get(ents.pid[e]!)!;
  const health0 = rec.vitals ? rec.vitals.at(V_HEALTH, w.tick) : 0;
  const goal = s.gates[s.gates.length - 1]!, out0 = s.family === "far" || s.family === "tired";
  const y0 = ents.y[e]!;
  let stamina = 0, turn = 0, stopped = 0, arrivedAt = -1, down = 0;
  let lastStamina = ents.stamina[e]!, lastYaw = ents.yaw[e]!;
  let vx = 0, vy = 0, vz = 0, touchdown = NaN, touchLevel = NaN, spare = NaN, wasGrounded = false;
  let t = 0, lastDecisions = 0;
  let jerk = 0, paceJerk = 0, lastRate = 0, lastLevel = 0, lastAccel = 0, levelSum = 0, aloft = 0, fast = 0, smoothTicks = 0;
  const trim = gliderEnvelope(w.reg.move[ents.kind[e]!]!).trimSpeed;
  // Pulses of pace: turns of the level speed from rising to falling or back by PULSE m/s; still: ticks aloft barely moving with somewhere to go.
  let pulses = 0, still = 0, peak = NaN, rising = true, moved = false;
  const keeper = new SheetKeeper(w, `glider ${s.family}:${s.seed}`, "glider", s.family, s.seed, ["none"], BODY_KEYS, [flownFeed("glider", flyer, undefined, () => (ents.glide[e] ? S_GLIDE : 0))], flyer.course, { kind: { energy: false, coast: false, kite: true, afoot: false, top: trim } });
  for (; t < s.limit; t++) {
    l.tick();
    keeper.tick(t);
    if ((ents.flags[e]! & F_ALIVE) === 0 || ents.pid[e] !== rec.pid) break;
    const st = ents.stamina[e]!;
    if (st < lastStamina) stamina += (lastStamina - st) / STAMINA_UNITS;
    lastStamina = st;
    const rate = (wrap(ents.yaw[e]! - lastYaw) / 65536) * 360 * TICK_RATE;
    turn += Math.abs(wrap(ents.yaw[e]! - lastYaw));
    lastYaw = ents.yaw[e]!;
    const grounded = (ents.flags[e]! & F_GROUNDED) !== 0;
    // Smoothness and pace, over the ticks it is in the air on its way.
    const levelSpeed = Math.hypot(ents.vx[e]!, ents.vz[e]!), accel = (levelSpeed - lastLevel) * TICK_RATE;
    if (t > 0 && !grounded) {
      jerk += Math.abs(rate - lastRate) * TICK_RATE;
      paceJerk += Math.abs(accel - lastAccel) * TICK_RATE;
      levelSum += levelSpeed;
      if (levelSpeed >= trim * 0.99) fast++;
      aloft++;
      smoothTicks++;
    }
    if (t > 0 && !grounded) {
      if (peak !== peak) peak = levelSpeed;
      else if (rising ? levelSpeed > peak : levelSpeed < peak) peak = levelSpeed;
      else if (Math.abs(levelSpeed - peak) >= PULSE) {
        pulses++;
        rising = !rising;
        peak = levelSpeed;
      }
      // Once under way, and not down to fill up again, which it does where it is.
      if (levelSpeed >= STILL_LEVEL) moved = true;
      const far = Math.hypot(ents.x[e]! - goal.x, ents.z[e]! - goal.z) > goal.radius || ents.y[e]! - goal.y > STILL_HIGH;
      if (moved && levelSpeed < STILL_LEVEL && far && !flyer.pilot.done && !flyer.pilot.resting) still++;
    }
    lastRate = rate;
    lastLevel = levelSpeed;
    lastAccel = accel;
    if (grounded && !wasGrounded && touchdown !== touchdown) {
      touchdown = Math.round(-vy * 100) / 100;
      touchLevel = Math.round(Math.hypot(vx, vz) * 100) / 100;
    }
    wasGrounded = grounded;
    vx = ents.vx[e]!;
    vy = ents.vy[e]!;
    vz = ents.vz[e]!;
    const near = Math.hypot(ents.x[e]! - goal.x, ents.z[e]! - goal.z);
    if (spare !== spare && near < goal.radius + 5) spare = Math.round((ents.y[e]! - goal.y) * 100) / 100;
    const speed = Math.hypot(vx, vy, vz);
    if (speed < 0.5 && !flyer.pilot.done && !grounded) stopped++;
    if (trace) {
      const f = flyer.pilot;
      if (f.counts.decisions !== lastDecisions) {
        lastDecisions = f.counts.decisions;
        trace.push(`  look: ${Array.from(f.scores, (v, i) => (v === v ? `${f.craft.manoeuvres[i]!.name} ${v.toFixed(2)}` : "")).filter((x) => x).join(", ")}`);
      }
      trace.push(`${t} x ${ents.x[e]!.toFixed(2)} y ${ents.y[e]!.toFixed(2)} z ${ents.z[e]!.toFixed(2)} v ${vx.toFixed(2)} ${vy.toFixed(2)} ${vz.toFixed(2)} glide ${ents.glide[e]} gate ${f.gate}/${f.course.n}${f.resting ? " down" : ""} hand ${f.hand >= 0 ? f.craft.manoeuvres[f.hand]!.name : "-"} keys ${flyer.moveX} ${flyer.moveZ} ${flyer.buttons} st ${(st / STAMINA_UNITS).toFixed(1)} near ${near.toFixed(1)} hits ${f.counts.hits} worst ${f.counts.worst.toFixed(1)}`);
    }
    if (flyer.pilot.done && arrivedAt < 0) {
      arrivedAt = t + 1;
      break;
    }
    down = grounded ? down + 1 : 0;
    if (down >= DOWN_TICKS && Math.hypot(ents.vx[e]!, ents.vz[e]!) < 0.1) break;
  }
  const alive = ents.pid[e] === rec.pid && (ents.flags[e]! & F_ALIVE) !== 0;
  const max = rec.vitals?.max[V_HEALTH] ?? 0;
  const health = max <= 0 ? 0 : !alive ? 100 : (100 * Math.max(0, Math.min(health0, health0 - rec.vitals!.at(V_HEALTH, w.tick)))) / max;
  const played = Math.max(1, t) / TICK_RATE;
  const c = flyer.pilot.counts;
  const miss = alive ? Math.hypot(ents.x[e]! - goal.x, ents.z[e]! - goal.z) : NaN;
  let arrived = arrivedAt >= 0;
  // Out of reach: it has done right if it is down unhurt with nothing struck, and, short of height, about as near as it could be.
  if (out0) {
    arrived = alive && (ents.flags[e]! & F_GROUNDED) !== 0 && health < 0.5 && c.hits === 0;
    if (s.family === "far") arrived &&= miss <= s.ideal! + s.slack!;
  }
  const out: Played = {
    family: s.family, seed: s.seed, mode,
    gates: flyer.pilot.gate, of: flyer.course.n, arrived, seconds: arrivedAt >= 0 ? arrivedAt / TICK_RATE : NaN, bound: s.bound,
    contacts: c.hits, worst: Math.round(c.worst * 100) / 100, health: Math.round(health * 10) / 10,
    reserve: Math.round((y0 - (alive ? ents.y[e]! : y0)) * 10) / 10, stamina: Math.round(stamina * 10) / 10,
    switches: Math.round((c.switches / played) * 100) / 100, turn: Math.round(((turn / 65536) * 360) / played), stopped,
    decisions: c.decisions, steps: c.steps, faults: b.faults, hash: stateHash(w), touched: touchesOf(flyer.pilot),
    touchdown, touchLevel, spare, miss: Math.round(miss * 10) / 10,
    jerk: Math.round(jerk / Math.max(1, smoothTicks)), paceJerk: Math.round((paceJerk / Math.max(1, smoothTicks)) * 10) / 10,
    pulses: Math.round((pulses / 2 / Math.max(1, aloft / TICK_RATE)) * 100) / 100, still: Math.round((still / TICK_RATE) * 10) / 10,
    kept: Math.round((levelSum / Math.max(1, aloft) / trim) * 100) / 100, fast: Math.round((fast / Math.max(1, aloft)) * 100) / 100,
    ...(flyer.pilot.traits !== EVEN ? { traits: LAB_TRAITS.name } : {}),
  };
  keeper.finish(out);
  return out;
}

export function playGlider(s: GliderScene, mode: Mode, trace?: string[]): Played {
  let b: BuiltGlider;
  try {
    b = buildGlider(s, mode);
  } catch (err) {
    return { family: s.family, seed: s.seed, mode, gates: 0, of: s.gates.length, arrived: false, seconds: NaN, bound: s.bound, contacts: 0, worst: 0, health: 0, reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: [`not built: ${(err as Error).message}`], hash: 0 };
  }
  try {
    return playGliderBuilt(b, mode, trace);
  } finally {
    b.lab.host.shutdown();
  }
}
