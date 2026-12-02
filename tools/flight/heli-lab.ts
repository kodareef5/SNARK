// Builds a helicopter scene (heli-scenes.ts) on the lab's world (tools/decide/world.ts) and plays it through the game: a
// utility helicopter spawned as the server spawns one, flown by server/flight-heli.ts through urban's driver path for an
// aircraft nobody sits in, the same path the freight carrier flies by. `pilot` flies with the look-ahead, `base` with
// the plain seek alone (straight at the next gate's middle, braking in time for a turn or a stop).

import { HELICOPTER_VEHICLE } from "../../content/vehicles/helicopter.ts";
import { HeliFlight, heliFlight, type HeliFlown } from "../../server/flight-heli.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { GATE_LAND, GATE_PASS, type Course } from "../../shared/flight/course.ts";
import { CENTRE, heliCourse, heliEnvelope } from "../../shared/flight/heli.ts";
import type { RotorVehicleDefinition } from "../../shared/sim/vehicle.ts";
import { HURT_IMPACT, HURT_LANDING } from "../../server/urban.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { helicopterAirspace } from "../../shared/world/helicopter.ts";
import { lab, stateHash, type Lab } from "../decide/world.ts";
import { freeAt, LAB_PRICES, LAB_RULES, LAB_TRAITS, mapOf } from "./lab.ts";
import { BOLD, EVEN, TIMID, traitsOf, type Traits } from "../../shared/flight/traits.ts";
import type { Mode, Played } from "./played.ts";
import type { ServerWorld as World } from "../../server/world.ts";
import { facings, type HeliScene } from "./heli-scenes.ts";
import { touchesOf, watchTouches } from "./touch.ts";
import { SheetKeeper } from "./sheet.ts";

export const HELI = HELICOPTER_VEHICLE.id;

/**
 * The helicopter the lab flies: the content's, or with HELI_SPEC=maxForward=20,climbSpeed=4 its spec changed as a
 * server's content would change it, put in force as the server puts it (the registry's definition, urban.retable).
 */
export function labHeli(): RotorVehicleDefinition {
  const changes = (process.env.HELI_SPEC ?? "").split(",").filter((x) => x).map((x) => x.split("="));
  if (changes.length === 0) return HELICOPTER_VEHICLE;
  return { ...HELICOPTER_VEHICLE, spec: { ...HELICOPTER_VEHICLE.spec, ...Object.fromEntries(changes.map(([k, v]) => [k!, Number(v)])) } };
}
const DEF = labHeli();
// With HELI_LOOK=real the look-ahead steps the real rotor step in place of its model: the lab's control.
if (process.env.HELI_LOOK === "real") HeliFlight.real = true;
const ENV = heliEnvelope(DEF, { impact: HURT_IMPACT, landing: HURT_LANDING });

export interface BuiltHeli {
  scene: HeliScene;
  lab: Lab;
  flyer: HeliFlown;
  e: number;
  faults: string[];
}

/** A helicopter at (x, z): on the ground cold, or `y` over the ground with its rotor at speed and its engine running. */
export function heliAt(l: Lab, x: number, y: number, z: number, yaw: number, aloft: boolean): number {
  const host = l.host, ents = l.world.ents, ground = l.world.hf.heightAt(x, z);
  const e = host.spawnVehicle(HELI, x, z, 1, yaw, aloft ? { y: ground + y, airborne: true } : {});
  if (e < 0 || !aloft) return e;
  const v = ents.vrow[e]!, spec = DEF.spec;
  ents.vehicleEngineOn[v] = 1;
  ents.vehicleRotorRpm[v] = spec.rotorRpm;
  ents.vehicleCollective[v] = spec.mass / spec.liftMass;
  ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
  host.urban.rouse(e);
  return e;
}

/** The scene set down on its own world and the helicopter given its course; the scene's own faults found and, where they can be, mended. */
export function buildHeli(s0: HeliScene, mode: Mode): BuiltHeli {
  const s: HeliScene = structuredClone(s0);
  const l = lab(mapOf(s), s.seed);
  for (const [name, value] of Object.entries(LAB_RULES)) l.host.rules.assign(name, value, "console");
  const w = l.world, reg = w.reg, faults: string[] = [];
  for (const p of s.pieces) {
    const kind = reg.index.get(p.id);
    if (kind === undefined || w.structs.add(kind, p.x, p.y, p.z, Math.round((p.yaw / (2 * Math.PI)) * 65536), 0, 10000) < 0) faults.push(`piece ${p.id} not set down`);
  }
  const ground = w.hf.heightAt(s.start.x, s.start.z), y0 = ground + (s.start.aloft ? s.start.y : 0.05);
  // The helicopter's own hull, not a capsule: its rotor is a disc as wide as a capsule round it would be tall.
  if (!helicopterAirspace(w, s.start.x, y0 + 0.1, s.start.z, s.start.yaw, DEF)) {
    const at = freeAt(l, s.start.x, y0, s.start.z, ENV.radius, ENV.height);
    if (!at) faults.push("start inside something built");
    else {
      faults.push("start moved");
      s.start.x = at.x;
      s.start.z = at.z;
    }
  }
  const ns = facings(s.start.x, s.start.z, s.gates);
  s.gates.forEach((g, i) => {
    const gy = g.kind === GATE_LAND ? g.y + 0.1 : g.y - ENV.height / 2;
    if (!helicopterAirspace(w, g.x, Math.max(gy, w.hf.heightAt(g.x, g.z) + 0.1), g.z, Math.atan2(ns[i]!.nx, ns[i]!.nz), DEF)) {
      const at = g.kind === GATE_PASS ? null : freeAt(l, g.x, gy, g.z, ENV.radius, ENV.height);
      if (!at) faults.push(`gate at ${g.x.toFixed(1)},${g.z.toFixed(1)} blocked`);
      else {
        faults.push("stop moved");
        g.x = at.x;
        g.z = at.z;
      }
    }
  });
  const e = heliAt(l, s.start.x, s.start.y, s.start.z, s.start.yaw, s.start.aloft);
  if (e < 0) throw new Error(`${s.family} ${s.seed}: no room for the helicopter`);
  if (DEF !== HELICOPTER_VEHICLE) {
    const kind = reg.index.get(HELI)!, vehicle = [...reg.vehicle];
    vehicle[kind] = DEF;
    w.reg = { ...reg, vehicle };
    l.host.urban.retable();
  }
  const flyer = heliFlight(l.host).fly(e)!;
  watchTouches(flyer.pilot, w, e, ENV.radius, ENV.height);
  // The lab's control for the rule that a pilot flies by what the server has: with HELI_COPIED=1 the craft keeps the
  // content's envelope however the definition was changed, as a pilot of numbers copied from today's defaults would.
  if (process.env.HELI_COPIED && DEF !== HELICOPTER_VEHICLE) copied(flyer);
  if (mode === "base") flyer.pilot.only = CENTRE;
  // The command line's prices over the helicopter's own, as the suit's lab lays them.
  flyer.pilot.prices = { ...flyer.pilot.prices, ...LAB_PRICES };
  heliFlight(l.host).character(flyer, traitsFor(s.seed));
  for (const g of s.gates) flyer.course.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  flyer.course.faceAlong(s.start.x, s.start.z);
  return { scene: s, lab: l, flyer, e, faults };
}

/** Puts the content's envelope on `f`'s craft and course in place of its own definition's. */
function copied(f: HeliFlown): void {
  const e = heliEnvelope(HELICOPTER_VEHICLE, { impact: HURT_IMPACT, landing: HURT_LANDING }), craft = f.craft as unknown as Record<string, unknown>;
  Object.assign(f.craft.env, e);
  craft.cruise = e.top;
  craft.accel = e.accel;
  craft.climb = e.climb;
  f.course.fit(e.radius, e.height, heliCourse(e).cruise, e.climb, e.accel, e.descent);
}

/** The pilot's character in the lab (LAB_TRAITS), as tools/flight/lab.ts gives the suit's. */
function traitsFor(seed: number): Traits {
  const n = LAB_TRAITS.name;
  return n === "bold" ? BOLD : n === "timid" ? TIMID : n === "seeded" ? traitsOf(seed) : EVEN;
}

const wrap = (u: number): number => ((u + 32768) & 0xffff) - 32768;
/** Metres under a gate's floor that count as under the course's band, and metres a second under which it is nearly still. */
const LOW_MARGIN = 1, HOVER = 1;

/**
 * What a flown helicopter's flight counts tick by tick besides its contacts: seconds under the course's band (below the
 * floor of the gate made for and of the one before, the start's own height before the first, a landing's way down left
 * out) and seconds nearly still in the air with somewhere to go (in runs of a second or more: lifting off and turning back
 * are moments, not hovers), both from its first time off the ground.
 */
export class HeliWatch {
  private flown = false;
  private low = 0;
  private hovering = 0;
  private run = 0;
  private readonly y0: number;

  constructor(y0: number) {
    this.y0 = y0;
  }

  tick(ents: World["ents"], e: number, flyer: HeliFlown): void {
    const grounded = (ents.flags[e]! & F_GROUNDED) !== 0;
    if (!grounded) this.flown = true;
    if (!this.flown || flyer.pilot.done) return;
    const c = flyer.course, g = flyer.pilot.gate, mid = ents.y[e]! + ENV.height / 2, speed = Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!);
    if (g < c.n && c.kind[g] !== GATE_LAND && mid < Math.min(floorOf(c, g), g > 0 ? floorOf(c, g - 1) : this.y0 + ENV.height / 2) - LOW_MARGIN) this.low++;
    const near = g < c.n && c.kind[g] !== GATE_PASS && Math.hypot(ents.x[e]! - c.gx[g]!, ents.z[e]! - c.gz[g]!) < c.radius[g]! + 1;
    if (g < c.n && speed < HOVER && !grounded && !near) this.run++;
    else {
      if (this.run >= TICK_RATE) this.hovering += this.run;
      this.run = 0;
    }
  }

  lowSeconds(): number {
    return Math.round((this.low / TICK_RATE) * 10) / 10;
  }

  hoverSeconds(): number {
    return Math.round(((this.hovering + (this.run >= TICK_RATE ? this.run : 0)) / TICK_RATE) * 10) / 10;
  }
}

/** The lowest a body's middle may pass gate `i` at: a pass gate's opening's floor, a stop's middle less its radius. */
function floorOf(c: Course, i: number): number {
  return c.kind[i] === GATE_PASS ? c.gy[i]! - c.hh[i]! : c.gy[i]! - c.radius[i]!;
}

/** Plays a built scene to its end or its limit. */
export function playBuiltHeli(b: BuiltHeli, mode: Mode, trace?: string[]): Played {
  const { scene: s, lab: l, flyer, e } = b;
  const w = l.world, ents = w.ents, spec = DEF.spec;
  const pid = ents.pid[e]!, rec = l.host.records.byPid.get(pid)!;
  const health0 = rec.vitals ? rec.vitals.at(V_HEALTH, w.tick) : 0, fuel0 = ents.fuel[ents.vrow[e]!]!;
  let turn = 0, stopped = 0, arrivedAt = -1, lastYaw = ents.yaw[e]!, lastDecisions = 0, fuel = fuel0, alive = true;
  let t = 0, levelSum = 0, fastest = 0, aloft = 0, jerk = 0, paceJerk = 0, smooth = 0, lastRate = 0, lastAccel = 0;
  let lastLevel = Math.hypot(ents.vx[e]!, ents.vz[e]!);
  const watch = new HeliWatch(ents.y[e]!);
  const k = flyer.input, keys = () => [k.forward, -k.forward, -k.right, k.right, -k.yaw, k.yaw, k.climb, -k.climb, k.cruise ? 1 : 0, k.brake ? 1 : 0];
  const keeper = new SheetKeeper(w, `heli ${s.family}:${s.seed}`, "heli", s.family, s.seed, ["none"], ["fwd", "back", "left", "right", "yaw L", "yaw R", "up", "down", "cruise", "brake"], [{ role: "helicopter", e, pilot: flyer.pilot, keys, energy: () => ents.fuel[ents.vrow[e]!]! / spec.fuelCapacity }], flyer.course, { kind: { energy: false, coast: false, kite: false, afoot: false, top: ENV.top } });
  for (; t < s.limit; t++) {
    l.tick();
    keeper.tick(t);
    alive = ents.pid[e] === pid && (ents.flags[e]! & F_ALIVE) !== 0;
    if (!alive) break;
    fuel = ents.fuel[ents.vrow[e]!]!;
    const rate = (wrap(ents.yaw[e]! - lastYaw) / 65536) * 360 * TICK_RATE;
    turn += Math.abs(wrap(ents.yaw[e]! - lastYaw));
    lastYaw = ents.yaw[e]!;
    const speed = Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!), level = Math.hypot(ents.vx[e]!, ents.vz[e]!);
    // Smoothness and pace over the ticks on its way, as tools/flight/lab.ts counts the suit's: pace only off the ground.
    const accel = (level - lastLevel) * TICK_RATE;
    if (t > 0 && !flyer.pilot.done) {
      jerk += Math.abs(rate - lastRate) * TICK_RATE;
      paceJerk += Math.abs(accel - lastAccel) * TICK_RATE;
      smooth++;
      if ((ents.flags[e]! & F_GROUNDED) === 0) {
        levelSum += level;
        aloft++;
      }
      watch.tick(ents, e, flyer);
    }
    lastRate = rate;
    lastLevel = level;
    lastAccel = accel;
    if (level > fastest) fastest = level;
    if (speed < 0.5 && !flyer.pilot.done) stopped++;
    if (trace) {
      const f = flyer.pilot;
      if (f.counts.decisions !== lastDecisions) {
        lastDecisions = f.counts.decisions;
        trace.push(`  look: ${Array.from(f.scores, (v, i) => (v === v ? `${f.craft.manoeuvres[i]!.name} ${v.toFixed(2)}` : "")).filter((x) => x).join(", ")}`);
      }
      const k = flyer.input;
      trace.push(`${t} x ${ents.x[e]!.toFixed(2)} y ${ents.y[e]!.toFixed(2)} z ${ents.z[e]!.toFixed(2)} v ${ents.vx[e]!.toFixed(2)} ${ents.vy[e]!.toFixed(2)} ${ents.vz[e]!.toFixed(2)} gate ${f.gate}/${f.course.n} hand ${f.hand >= 0 ? f.craft.manoeuvres[f.hand]!.name : "-"} keys ${k.forward.toFixed(2)} ${k.right.toFixed(2)} ${k.yaw.toFixed(2)} ${k.climb.toFixed(2)}${k.cruise ? " cruise" : ""} rpm ${Math.round(ents.vehicleRotorRpm[ents.vrow[e]!]!)} hits ${f.counts.hits} worst ${f.counts.worst.toFixed(1)}`);
    }
    if (flyer.pilot.done && arrivedAt < 0) {
      arrivedAt = t + 1;
      break;
    }
  }
  const max = rec.vitals?.max[V_HEALTH] ?? 0;
  const health = max <= 0 ? 0 : !alive ? 100 : (100 * Math.max(0, Math.min(health0, health0 - rec.vitals!.at(V_HEALTH, w.tick)))) / max;
  const played = Math.max(1, t) / TICK_RATE;
  const c = flyer.pilot.counts;
  const out: Played = {
    family: s.family, seed: s.seed, mode,
    gates: flyer.pilot.gate, of: flyer.course.n, arrived: arrivedAt >= 0, seconds: arrivedAt >= 0 ? arrivedAt / TICK_RATE : NaN, bound: s.bound,
    contacts: c.hits, worst: Math.round(c.worst * 100) / 100, health: Math.round(health * 10) / 10,
    // Fuel spent, in thousandths of a full tank.
    reserve: Math.round(((fuel0 - fuel) / spec.fuelCapacity) * 10000) / 10,
    stamina: 0,
    switches: Math.round((c.switches / played) * 100) / 100, turn: Math.round(((turn / 65536) * 360) / played), stopped,
    decisions: c.decisions, steps: c.steps, faults: b.faults, hash: stateHash(w), touched: touchesOf(flyer.pilot),
    rotor: flyer.rotorHits, wrecked: !alive,
    jerk: Math.round(jerk / Math.max(1, smooth)), paceJerk: Math.round((paceJerk / Math.max(1, smooth)) * 10) / 10,
    kept: Math.round((levelSum / Math.max(1, aloft) / ENV.top) * 100) / 100, fastest: Math.round((fastest / ENV.top) * 100) / 100,
    low: watch.lowSeconds(), hover: watch.hoverSeconds(),
    held: Object.fromEntries(flyer.pilot.craft.manoeuvres.map((m) => [m.name, c.held[m.id]!])),
    ...(flyer.pilot.traits !== EVEN ? { traits: LAB_TRAITS.name } : {}),
  };
  keeper.finish(out);
  return out;
}

export function playHeli(s: HeliScene, mode: Mode, trace?: string[]): Played {
  let b: BuiltHeli;
  try {
    b = buildHeli(s, mode);
  } catch (err) {
    return { family: s.family, seed: s.seed, mode, gates: 0, of: s.gates.length, arrived: false, seconds: NaN, bound: s.bound, contacts: 0, worst: 0, health: 0, reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: [`not built: ${(err as Error).message}`], hash: 0 };
  }
  try {
    return playBuiltHeli(b, mode, trace);
  } finally {
    b.lab.host.shutdown();
  }
}
