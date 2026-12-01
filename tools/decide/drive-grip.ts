import { steerLock } from "../../shared/sim/vehicle-tyre.ts";
// What a car of each of Cast's kinds does on each ground surface, played in a lab host with only a driver's keys
// (host.urban.drive), at the shipped grips and at grips a server's settings moved. The table it writes is what
// server/cast/pace.ts is checked against.
//
// bun tools/decide/drive-grip.ts [--kinds a,b] [--surfaces a,b] [--grips plain|moved|both] [--quick] [--part name]
// bun tools/decide/drive-grip.ts --merge     the parts into grip.json and grip.txt, with the model's error on each point

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHost, type Host } from "../../server/host.ts";
import type { ServerWorld } from "../../server/world.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { Rules } from "../../server/settings/rules.ts";
import { SURFACE_GRIPS } from "../../server/settings/tune.ts";
import { brakes, cornerPace, holds, pushes, stopIn, top } from "../../server/cast/pace.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { BTN_JUMP, Body } from "../../shared/sim/character.ts";
import { isWheelVehicle, type VehicleSpec, type VehicleSurface } from "../../shared/sim/vehicle.ts";
import { beginVehicleTick, vehicleSubstep } from "../../shared/sim/vehicle-chassis.ts";
import { loadState, staticWorld, state as solverState, type FullState } from "../../shared/sim/vehicle-state.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { writeMap, type MapData } from "../../shared/world/mapfile.ts";
import { HIT_TERRAIN } from "../../shared/world/ray.ts";
import { GROUND_CLASS, vehicleSurfaceAt } from "../../shared/world/vehicle-surface.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { plainRules } from "../../tests/fixtures/net.ts";
import { corePack } from "../../tests/fixtures/pack.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { seat } from "./streets.ts";

export const KINDS = ["core:compact", "core:fastback", "core:taxi", "core:panel_van", "core:patrol_sedan", "core:patrol_jeep", "core:muscle_car", "core:berlinetta"] as const;
export const SURFACES = ["asphalt", "paving", "ground", "gravel", "sand", "mud"] as const;
export type Surface = (typeof SURFACES)[number];
const CLASS: Record<Surface, number> = { asphalt: GROUND_CLASS.ASPHALT, paving: GROUND_CLASS.PAVING, ground: GROUND_CLASS.GROUND, gravel: GROUND_CLASS.GRAVEL, sand: GROUND_CLASS.SAND, mud: GROUND_CLASS.MUD };
/** Grips a server's settings might hold: some halved, some raised, one past the 7 where the static brake stops growing. */
export const MOVED: Readonly<Record<Surface, number>> = { asphalt: 3.5, paving: 9, ground: 8, gravel: 1.75, sand: 5.2, mud: 3.6 };
export type Grips = Partial<Record<Surface, number>>;

/** The speed hold's gains: throttle a m/s short, and its growth a second for each m/s short. */
export const HOLD = { p: 0.3, i: 0.3 };
const OUT = new URL("../../.cache/decide/cars/r3/grip/", import.meta.url).pathname;
const r2 = (n: number): number => Math.round(n * 100) / 100;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

// ---------------------------------------------------------------------------------------------------------------- maps

/** Ground of one surface, `cx` by `cz` chunks, its height `y(z)` metres along z. */
export function groundMap(surface: Surface, cx: number, cz: number, y: (z: number) => number = () => 0): MapData {
  const sx = cx * 64, sz = cz * 64, nx = sx / TERRAIN_CELL + 1, nz = sz / TERRAIN_CELL + 1;
  const heights = new Uint16Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    const h = Math.round((y(j * TERRAIN_CELL) + 32) * 256);
    if (h < 0 || h > 65535) throw new Error(`height ${y(j * TERRAIN_CELL)} off the map's range`);
    heights.fill(h, j * nx, (j + 1) * nx);
  }
  const ground = new Uint8Array((sx / TERRAIN_CELL / 2 + 1) * (sz / TERRAIN_CELL / 2 + 1)).fill(CLASS[surface]);
  return flatMap(1, { dims: { chunksX: cx, chunksZ: cz }, heights, tint: new Uint8Array(nx * nz).fill(1), ground, spawns: [{ name: "Middle", x: sx / 2, z: sz / 2, yaw: 0 }] });
}

/** Rules with each surface's grip setting put as `grips` gives it, as a server's file would. */
export function gripRules(grips: Grips): Rules {
  const rules = new Rules();
  for (const [surface, value] of Object.entries(grips)) rules.put(rowOf(SURFACE_GRIPS[surface]!)!, value, "file");
  return plainRules(rules);
}

let pack: ReturnType<typeof corePack> | null = null;
/** A host of `map` with no client and no clock, its grips as `grips` sets them. */
export function gripHost(map: MapData, grips: Grips = {}): Host {
  pack ??= corePack();
  return createHost(coreRegistry(), { map: writeMap(map), seed: 1, dev: true, wild: false, config: gripRules(grips), clips: pack.clips, rigs: pack.header.rigs });
}

// ------------------------------------------------------------------------------------------------------------ the rig

/** One car of a kind in its own host, a driver at its wheel, read after each tick. */
export class Rig {
  readonly host: Host;
  readonly world: ServerWorld;
  readonly car: number;
  readonly spec: VehicleSpec;
  readonly b = new Body();
  readonly surface: VehicleSurface;
  ticks = 0;
  /** The steer key the last tick pressed. */
  moveX = 0;

  constructor(map: MapData, kind: string, x: number, z: number, yaw: number, grips: Grips = {}) {
    this.host = gripHost(map, grips);
    this.world = this.host.world;
    this.car = this.host.spawnVehicle(kind, x, z, 0, yaw);
    if (this.car < 0) throw new Error(`no ${kind} at ${x}, ${z}`);
    const def = this.world.reg.vehicle[this.world.ents.kind[this.car]!];
    if (!def || !isWheelVehicle(def)) throw new Error(`${kind} has no wheels`);
    this.spec = def.spec;
    const lab = { host: this.host, world: this.world, tick: () => this.host.game.tick() };
    if (seat(lab, this.car) < 0) throw new Error(`nobody could sit in the ${kind}`);
    this.surface = vehicleSurfaceAt(this.world, HIT_TERRAIN, 0, x, z);
    for (let t = 0; t < 30; t++) this.press(0, 0, BTN_JUMP);
  }

  press(moveX: number, moveZ: number, buttons = 0): void {
    this.moveX = Math.round(clamp(moveX, -127, 127));
    this.host.urban.drive(this.car, this.moveX, Math.round(clamp(moveZ, -127, 127)), buttons);
    this.host.game.tick();
    this.ticks++;
    this.world.ents.loadBody(this.car, this.b);
  }

  get yaw(): number { return this.b.vehicleYaw; }
  get speed(): number { return Math.hypot(this.b.vx, this.b.vy, this.b.vz); }
  /** Speed along the heading, on the level plane; less than 0 backing. */
  get along(): number { return this.b.vx * Math.sin(this.yaw) + this.b.vz * Math.cos(this.yaw); }
  /** Speed to the side of the heading, at the body's middle. */
  get side(): number { return this.b.vx * Math.cos(this.yaw) - this.b.vz * Math.sin(this.yaw); }
  /** The wheels' most turn at the present speed, as the chassis limits it. */
  get steerLimit(): number { return steerLock(this.spec, this.along, this.surface.grip); }

  /** moveX that steers the wheels to `angle` radians (positive turns the heading's angle up). */
  steerKey(angle: number): number { return -clamp(angle / this.steerLimit, -1, 1) * 127; }

  /** moveX that holds the line through (x0, z0) along `yaw0`. */
  lineKey(x0: number, z0: number, yaw0: number): number {
    const rx = Math.cos(yaw0), rz = -Math.sin(yaw0), e = (this.b.x - x0) * rx + (this.b.z - z0) * rz;
    const err = wrap(yaw0 + Math.atan2(e, 8) - this.yaw);
    return this.steerKey(err * 0.8);
  }

  private held = 0;
  /** Throttle that holds `target` m/s along the heading, never braking; call it once a tick. */
  holdKey(target: number): number {
    const e = target - this.along;
    this.held = clamp(this.held + e * TICK_DT * HOLD.i, 0, 1);
    return clamp(e * HOLD.p + this.held, 0, 1) * 127;
  }

  done(): void { this.host.shutdown(); }
}

// ------------------------------------------------------------------------------------------------------- measurements

export interface Corner {
  r: number;
  /** Most speed held on the circle, m/s; its lateral acceleration, m/s²; the rear axle's side-slip then, m/s. */
  v: number; lat: number; slip: number;
  /** What ended the climb: grip (ran wide or spun), steer (wheels at their most and still wide), power (could not reach), top. */
  limit: "grip" | "steer" | "power" | "top";
  /** Mean of |steer key| / 127 at the last speed held. */
  steer: number;
}

/** Circles of radius `r` at rising speed, steering at a point ahead on the circle; the most speed held within 0.5 m. */
export function corner(kind: string, surface: Surface, r: number, grips: Grips = {}, fine = 0.015, from = 2): Corner {
  // Up in steps of 6% until it cannot hold, then afresh from just under the last it held, in fine steps.
  const coarse = ramp(kind, surface, r, grips, from, 0.06);
  if (!fine || coarse.v === 0 || coarse.limit === "top") return coarse;
  const again = ramp(kind, surface, r, grips, coarse.v * 0.97, fine);
  return again.v > coarse.v ? again : { ...coarse, limit: again.v > 0 ? again.limit : coarse.limit };
}

function ramp(kind: string, surface: Surface, r: number, grips: Grips, from: number, step: number): Corner {
  const cx = 96, cz = 96;
  const rig = new Rig(groundMap(surface, 3, 3), kind, cx + r, cz, 0, grips);
  try {
    const wb = rig.spec.wheelbase, rear = -(rig.spec.axles?.[1]?.z ?? -wb / 2);
    let trim = 0;
    /** One tick of driving the circle at `target`; returns the radial error. */
    const lap = (target: number): number => {
      const dx = rig.b.x - cx, dz = rig.b.z - cz, dist = Math.hypot(dx, dz), theta = Math.atan2(dx, dz);
      const look = clamp(0.5 * Math.abs(rig.along) + 2, 2, 0.9 * r), at = theta - look / r;
      const tx = cx + r * Math.sin(at), tz = cz + r * Math.cos(at);
      const alpha = wrap(Math.atan2(tx - rig.b.x, tz - rig.b.z) - rig.yaw), ld = Math.hypot(tx - rig.b.x, tz - rig.b.z);
      trim = clamp(trim + (dist - r) * TICK_DT * 0.04, -0.15, 0.15);
      const angle = Math.atan(wb * 2 * Math.sin(alpha) / ld) - trim;
      rig.press(rig.steerKey(angle), rig.holdKey(target));
      return dist - r;
    };
    const hold = (target: number, settle: number, measure: number): { ok: boolean; v: number; lat: number; slip: number; steer: number; wide: boolean; saturated: boolean } => {
      for (let t = 0; t < settle; t++) lap(target);
      let err = 0, v = 0, v2r = 0, slip = 0, steer = 0, sat = 0, spun = false, yaw = rig.yaw;
      for (let t = 0; t < measure; t++) {
        const e = lap(target), sp = Math.hypot(rig.b.vx, rig.b.vz);
        const turn = wrap(rig.yaw - yaw) / TICK_DT;
        yaw = rig.yaw;
        err += Math.abs(e); v += sp; v2r += sp * sp / (r + e); slip += Math.abs(rig.side - rear * turn);
        steer += Math.abs(rig.moveX) / 127;
        if (Math.abs(rig.moveX) >= 126) sat++;
        if (Math.abs(Math.atan2(rig.side - rear * turn, Math.max(0.1, Math.abs(rig.along)))) > 0.5 || rig.along < 0) spun = true;
      }
      err /= measure; v /= measure;
      const wide = err > 0.5 || spun;
      return { ok: !wide && v >= target * 0.97, v, lat: v2r / measure, slip: slip / measure, steer: steer / measure, wide, saturated: sat > measure / 2 };
    };
    let target = from, best: Corner = { r, v: 0, lat: 0, slip: 0, limit: "grip", steer: 0 };
    let last = hold(target, 150, 45), why: Corner["limit"] = "grip";
    // A first speed it cannot take up from rest on the circle: lower, a few times.
    for (let tries = 0; !last.ok && tries < 3 && target > 1; tries++) last = hold((target *= 0.8), 150, 45);
    if (!last.ok) return { ...best, limit: last.wide ? "grip" : "power" };
    for (;;) {
      best = { r, v: last.v, lat: last.lat, slip: last.slip, limit: "grip", steer: last.steer };
      const next = target * (1 + step);
      if (next > rig.spec.maxForward) { why = "top"; break; }
      const tried = hold(next, 75, 45);
      if (tried.ok) { target = next; last = tried; continue; }
      // Wheels at their most and wide is the steering's limit only where that limit is short of the circle's turn.
      const need = Math.atan(wb / r), most = steerLock(rig.spec, next, rig.surface.grip);
      why = tried.wide ? (tried.saturated && most < need * 1.05 ? "steer" : "grip") : "power";
      break;
    }
    return { ...best, limit: why };
  } finally {
    rig.done();
  }
}

export interface Straight {
  /** Most speed along the heading at full throttle, m/s; speeds at 2, 5, 10 and 20 s; seconds to 5 m/s, mean m/s² to it. */
  top: number; at: number[]; t5: number; a05: number;
  /** Whether it still gained more than 0.03 m/s in the last second; seconds run. */
  rising: boolean; seconds: number;
}

/** Full throttle from rest on the level for up to `seconds`, holding a straight line, until it gains no more. */
export function straight(kind: string, surface: Surface, grips: Grips = {}, seconds = 40): Straight {
  const rig = new Rig(groundMap(surface, 2, 18), kind, 64, 30, 0, grips);
  try {
    let t5 = NaN, top = 0, prev = rig.along, t = 1;
    const at: number[] = [], last: number[] = [];
    const n = Math.round(seconds / TICK_DT);
    for (; t <= n && rig.b.z < 18 * 64 - 40; t++) {
      rig.press(rig.lineKey(64, 30, 0), 127);
      const v = rig.along;
      if (Number.isNaN(t5) && v >= 5) t5 = (t - 1 + (5 - prev) / (v - prev)) * TICK_DT;
      prev = v; top = Math.max(top, v);
      last.push(v);
      if (last.length > 31) last.shift();
      if ([2, 5, 10, 20].some((s) => Math.round(s / TICK_DT) === t)) at.push(r2(v));
      if (t > 20 / TICK_DT && last.length > 30 && last[30]! - last[0]! < 0.01) break;
    }
    return { top: r2(top), at, t5: r2(t5), a05: r2(5 / t5), rising: last.length > 30 && last[30]! - last[0]! > 0.03, seconds: r2(t * TICK_DT) };
  } finally {
    rig.done();
  }
}

export type BrakeMode = "brake" | "hand" | "both";
export interface Stop {
  v0: number; d: number; t: number; a: number; mode: BrakeMode; grade: number;
  /** Mean m/s² above and below this car's service-brake hold speed. */
  above: number; below: number;
}

/** From `v0` along the heading, the keys of `mode` until it stands: metres and seconds to stop, mean deceleration. */
export function stop(kind: string, surface: Surface, v0: number, mode: BrakeMode, grips: Grips = {}, grade = 0): Stop | null {
  // A grade's run starts at the top and goes down it (grade < 0 is downhill as it drives).
  const down = grade < 0, g = Math.abs(grade), length = down ? Math.min(900, 190 / Math.max(g, 1e-3)) : 0;
  const map = down ? groundMap(surface, 2, 16, (z) => -30 + g * clamp(z - 40, 0, length)) : groundMap(surface, 2, 6);
  // Downhill it starts on the grade 10 m below its top, so gravity brings it to v0 within a few metres.
  const z0 = down ? 40 + length - 10 : 30, yaw0 = down ? Math.PI : 0;
  const rig = new Rig(map, kind, 64, z0, yaw0, grips);
  try {
    let held = 0;
    for (let t = 0; t < 30 * 30; t++) {
      if (down) {
        // Downhill the car gains on its own: it presses on until v0, then brakes at once.
        rig.press(rig.lineKey(64, z0, yaw0), rig.holdKey(v0));
        if (rig.along >= v0) break;
      } else {
        rig.press(rig.lineKey(64, z0, yaw0), rig.holdKey(v0));
        held = Math.abs(rig.along - v0) < 0.2 ? held + 1 : 0;
        if (held > 20) break;
      }
      if (t === 30 * 30 - 1) return null;
    }
    const v = rig.along, x = rig.b.x, z = rig.b.z, y = rig.b.y;
    const hold = rig.spec.tyre?.brakeHold ?? 8;
    let t = 0, cross = v <= hold ? 0 : NaN, prev = v;
    for (; t < 30 * 15 && rig.along > 0.05; t++) {
      rig.press(0, mode === "hand" ? 0 : -127, mode === "brake" ? 0 : BTN_JUMP);
      if (Number.isNaN(cross) && rig.speed <= hold) cross = t + (prev - hold) / Math.max(1e-6, prev - rig.speed);
      prev = rig.speed;
    }
    if (rig.along > 0.05) return { v0: r2(v), d: Infinity, t: Infinity, a: 0, mode, grade, above: 0, below: 0 };
    const d = Math.hypot(rig.b.x - x, rig.b.y - y, rig.b.z - z);
    const above = v > hold + .5 ? (v - hold) / (cross * TICK_DT) : NaN, below = Math.min(v, hold) / ((t - (v > hold ? cross : 0)) * TICK_DT);
    return { v0: r2(v), d: r2(d), t: r2(t * TICK_DT), a: r2(v * v / (2 * d)), mode, grade, above: r2(above), below: r2(below) };
  } finally {
    rig.done();
  }
}

export interface Climb {
  grade: number;
  /** At full throttle from rest 20 m up: the most speed on the grade, the mean of its last two seconds, whether it still gained. */
  peak: number; reach: number; rising: boolean;
  /** The most speed a driver holding a speed by the throttle keeps on it (0 where it cannot climb); whether the grade ran out first. */
  held: number; out: boolean;
}

/** A constant grade climbed at full throttle from rest, and again holding rising speeds by the throttle. */
export function climb(kind: string, surface: Surface, grade: number, grips: Grips = {}, seconds = 25): Climb {
  const length = Math.min(900, 190 / grade), end = 40 + length - 15;
  const map = groundMap(surface, 2, 16, (z) => -30 + grade * clamp(z - 40, 0, length));
  let peak = 0, reach = 0, rising = false;
  const rig = new Rig(map, kind, 64, 60, 0, grips);
  try {
    const n = Math.round(seconds / TICK_DT), last: number[] = [];
    for (let t = 0; t < n && rig.b.z < end; t++) {
      rig.press(rig.lineKey(64, 60, 0), 127);
      last.push(rig.speed * Math.sign(rig.along));
      if (last.length > 60) last.shift();
      peak = Math.max(peak, rig.speed);
      if (rig.along < -0.5) break;
    }
    reach = Math.max(0, last.reduce((a, b) => a + b, 0) / last.length);
    rising = last.length > 31 && last[last.length - 1]! - last[last.length - 31]! > 0.03;
  } finally {
    rig.done();
  }
  if (peak < 0.5) return { grade, peak: r2(peak), reach: r2(reach), rising, held: 0, out: false };
  // From under the peak, up 2% each two seconds while the mean of the last second stays within 2% of the speed asked.
  const hold = new Rig(map, kind, 64, 60, 0, grips);
  try {
    let target = Math.max(1, peak * 0.85), held = 0, settled = 0;
    for (let t = 0; t < 30 * 40 && settled < 30 && hold.b.z < end; t++) {
      hold.press(hold.lineKey(64, 60, 0), hold.holdKey(target));
      settled = Math.abs(hold.along - target) < 0.2 ? settled + 1 : 0;
    }
    if (settled < 30) return { grade, peak: r2(peak), reach: r2(reach), rising, held: 0, out: hold.b.z >= end };
    for (;;) {
      let mean = 0;
      for (let t = 0; t < 60; t++) {
        hold.press(hold.lineKey(64, 60, 0), hold.holdKey(target));
        if (t >= 30) mean += hold.along / 30;
      }
      if (hold.b.z >= end) return { grade, peak: r2(peak), reach: r2(reach), rising, held: r2(held), out: true };
      if (mean < target * 0.98) break;
      held = mean;
      if (target >= hold.spec.maxForward) break;
      target = Math.min(hold.spec.maxForward, target * 1.02);
    }
    return { grade, peak: r2(peak), reach: r2(reach), rising, held: r2(held), out: false };
  } finally {
    hold.done();
  }
}

export interface Brow {
  grade: number; v: number;
  /** Speed at the crest (0: it never got there); seconds the grounded flag was off; seconds with a wheel unloaded; with none. */
  crest: number; air: number; some: number; none: number;
  /** Least of the four wheels' loads, as a share of its standing load, and the most metres it rose from the ground. */
  least: number; rise: number;
  /** Whether the shadow solver ended each tick where the host did. */
  same: boolean;
}

/** Over a sharp crest from +grade to -grade at `v`: what the wheels read, by a copy of the host's own step. */
export function brow(kind: string, surface: Surface, grade: number, v: number, grips: Grips = {}): Brow {
  const crestZ = 300, ramp = 60;
  const y = (z: number): number => -20 + grade * Math.max(0, ramp - Math.abs(z - crestZ));
  const rig = new Rig(groundMap(surface, 2, 8, y), kind, 64, 30, 0, grips);
  try {
    let crest = 0, air = 0, some = 0, none = 0, least = Infinity, rise = 0, same = true;
    const shadow = { ...solverState } as FullState, world = staticWorld(rig.world), g = rig.spec.gravity ?? 18;
    const stand = (rig.spec.mass ?? 1100) * g / 4;
    while (rig.b.z < crestZ + 80) {
      const near = rig.b.z > crestZ - 25 && rig.b.z < crestZ + 60;
      const moveX = rig.lineKey(64, 30, 0), moveZ = rig.holdKey(v);
      if (near) {
        loadState(shadow, rig.b);
        const tick = beginVehicleTick(shadow, { throttle: Math.round(moveZ) / 127, steer: -Math.round(moveX) / 127, brake: 0, handbrake: false, pilot: true, boost: false, burst: false }, rig.spec, world);
        let low = 4, all = 0;
        for (let s = 0; s < 4; s++) {
          vehicleSubstep(tick, s);
          const loaded = tick.wheels.filter((w) => w.load > stand * 0.02).length;
          low = Math.min(low, loaded);
          if (loaded === 0) all++;
          for (let k = 0; k < 4; k++) least = Math.min(least, (tick.wheels[k]?.load ?? 0) / stand);
        }
        if (low < 4) some += TICK_DT;
        if (all === 4) none += TICK_DT;
      }
      rig.press(moveX, moveZ);
      if (near) {
        if (Math.abs(shadow.x - rig.b.x) + Math.abs(shadow.y - rig.b.y) + Math.abs(shadow.z - rig.b.z) > 1e-3) same = false;
        if (!rig.b.grounded) air += TICK_DT;
        rise = Math.max(rise, rig.b.y - y(rig.b.z));
        if (Math.abs(rig.b.z - crestZ) < 0.6) crest = rig.speed;
      }
      if (rig.ticks > 30 * 60) break;
    }
    return { grade, v, crest: r2(crest), air: r2(air), some: r2(some), none: r2(none), least: r2(least), rise: r2(rise), same };
  } finally {
    rig.done();
  }
}

export interface Handbrake {
  v0: number; hand: boolean;
  /** Degrees turned and speed kept 0.5, 1 and 1.5 s after the keys; degrees turned by the time it all but stood. */
  turn: number[]; kept: number[]; total: number; seconds: number;
}

/** At `v0`, full steer with the handbrake (or, `hand` false, full steer coasting): how far round it goes, what speed it keeps. */
export function handbrake(kind: string, surface: Surface, v0: number, hand: boolean, grips: Grips = {}): Handbrake {
  const rig = new Rig(groundMap(surface, 3, 3), kind, 96, 20, 0, grips);
  try {
    let held = 0;
    for (let t = 0; t < 30 * 20 && held < 15; t++) {
      rig.press(rig.lineKey(96, 20, 0), rig.holdKey(v0));
      held = Math.abs(rig.along - v0) < 0.25 ? held + 1 : 0;
    }
    const v = rig.along;
    let yaw = rig.yaw, turned = 0, t = 0;
    const turn: number[] = [], kept: number[] = [];
    for (; t < 30 * 4 && (t < 15 || rig.speed > 0.3); t++) {
      rig.press(-127, 0, hand ? BTN_JUMP : 0);
      turned += wrap(rig.yaw - yaw); yaw = rig.yaw;
      if (t + 1 === 15 || t + 1 === 30 || t + 1 === 45) { turn.push(r2(Math.abs(turned) * 180 / Math.PI)); kept.push(r2(rig.speed)); }
    }
    return { v0: r2(v), hand, turn, kept, total: r2(Math.abs(turned) * 180 / Math.PI), seconds: r2(t * TICK_DT) };
  } finally {
    rig.done();
  }
}

export type JMode = "coast" | "hand" | "forward";
export interface JTurn {
  mode: JMode;
  /** Backing speed when the steer went in; degrees turned while it still backed; seconds to then; degrees turned and seconds by 3 m/s forward. */
  back: number; turned: number; backing: number; total: number; seconds: number;
}

/** Back at full throttle, then full steer (coasting, on the handbrake, or pressing forward), then forward with the wheel straight. */
export function jTurn(kind: string, surface: Surface, mode: JMode, grips: Grips = {}): JTurn {
  const rig = new Rig(groundMap(surface, 3, 3), kind, 96, 150, 0, grips);
  try {
    for (let t = 0; t < 30 * 6 && rig.along > -(rig.spec.maxReverse * 0.97); t++) rig.press(rig.lineKey(96, 150, 0), -127);
    const back = rig.along;
    let yaw = rig.yaw, turned = 0, t = 0, backing = 0, sum = 0;
    for (; t < 30 * 5 && rig.along < -0.2; t++) {
      rig.press(-127, mode === "forward" ? 127 : 0, mode === "hand" ? BTN_JUMP : 0);
      turned += wrap(rig.yaw - yaw); yaw = rig.yaw;
    }
    backing = t; sum = turned;
    for (; t < 30 * 12 && rig.along < 3; t++) {
      rig.press(0, 127);
      turned += wrap(rig.yaw - yaw); yaw = rig.yaw;
    }
    return { mode, back: r2(back), turned: r2(Math.abs(sum) * 180 / Math.PI), backing: r2(backing * TICK_DT), total: r2(Math.abs(turned) * 180 / Math.PI), seconds: r2(t * TICK_DT) };
  } finally {
    rig.done();
  }
}

// ------------------------------------------------------------------------------------------------------------- tables

export interface Row {
  kind: string; surface: Surface; grips: "plain" | "moved"; grip: number;
  /** The surface the physics' own table gave the wheel there. */
  table: VehicleSurface;
  corners: Corner[]; straight: Straight; stops: Stop[]; climbs: Climb[]; descents: Stop[]; brows: Brow[];
  handbrakes: Handbrake[]; jTurns: JTurn[];
}

export interface Plan { radii: number[]; speeds: number[]; modes: BrakeMode[]; grades: number[]; brows: [number, number][]; hands: number[]; jModes: JMode[]; seconds: number }
export const FULL: Plan = { radii: [6, 10, 15, 25, 40], speeds: [5, 9, 14], modes: ["brake", "hand", "both"], grades: [0.05, 0.1, 0.2, 0.3], brows: [[0.1, 9], [0.1, 14], [0.2, 9], [0.2, 14]], hands: [6, 8, 10], jModes: ["coast", "hand", "forward"], seconds: 40 };
export const QUICK: Plan = { radii: [10, 25], speeds: [9], modes: ["brake"], grades: [0.1, 0.2], brows: [[0.1, 14]], hands: [8], jModes: ["coast"], seconds: 20 };

export function row(kind: string, surface: Surface, moved: boolean, plan: Plan): Row {
  const grips: Grips = moved ? MOVED : {};
  const s = straight(kind, surface, grips, plan.seconds);
  const probe = new Rig(groundMap(surface, 1, 1), kind, 32, 32, 0, grips);
  const table = { ...probe.surface };
  probe.done();
  const stops: Stop[] = [];
  for (const v of plan.speeds) for (const m of plan.modes) {
    if (v > s.top * 0.97) continue;
    const got = stop(kind, surface, v, m, grips);
    if (got) stops.push(got);
  }
  return {
    kind, surface, grips: moved ? "moved" : "plain", grip: table.grip, table,
    corners: plan.radii.map((r) => corner(kind, surface, r, grips)),
    straight: s, stops,
    climbs: plan.grades.map((g) => climb(kind, surface, g, grips)),
    descents: plan.grades.map((g) => stop(kind, surface, 9, "brake", grips, -g)).filter((x): x is Stop => x !== null),
    brows: plan.brows.map(([g, v]) => brow(kind, surface, g, v, grips)),
    handbrakes: plan.hands.flatMap((v) => [handbrake(kind, surface, v, true, grips), handbrake(kind, surface, v, false, grips)]),
    jTurns: plan.jModes.map((m) => jTurn(kind, surface, m, grips)),
  };
}

// -------------------------------------------------------------------------------------------------- model against play

const specs = new Map<string, VehicleSpec>();
function specOf(kind: string): VehicleSpec {
  let s = specs.get(kind);
  if (!s) {
    const reg = coreRegistry(), def = reg.vehicle[reg.index.get(kind)!];
    if (!def || !isWheelVehicle(def)) throw new Error(`no wheeled ${kind}`);
    specs.set(kind, (s = def.spec));
  }
  return s;
}

export interface Miss { quantity: string; kind: string; surface: string; grips: string; at: string; play: number; model: number; error: number }

/** Every measured point beside the model's answer for it; error is (model - play) / play. */
export function misses(rows: readonly Row[]): Miss[] {
  const out: Miss[] = [];
  const put = (q: string, r: Row, at: string, play: number, model: number): void => {
    if (!Number.isFinite(play) || play <= 0) return;
    out.push({ quantity: q, kind: r.kind, surface: r.surface, grips: r.grips, at, play, model: r2(model), error: Math.round(((model - play) / play) * 1000) / 1000 });
  };
  const verdict = (q: string, r: Row, at: string, play: boolean, model: boolean): void => {
    out.push({ quantity: q, kind: r.kind, surface: r.surface, grips: r.grips, at, play: play ? 1 : 0, model: model ? 1 : 0, error: play === model ? 0 : 1 });
  };
  for (const r of rows) {
    const p = specOf(r.kind), s = r.table;
    // A 6 m circle is at the edge of most kinds' steering, where play's half-metre allowance tells: counted apart.
    for (const c of r.corners) if (c.limit !== "power" && c.v > 0) put(c.r < 8 ? "tight pace" : "corner pace", r, `r ${c.r}`, c.v, cornerPace(p, s, c.r));
    for (const c of r.corners) if (c.limit === "grip" && c.r >= 10) put("holds", r, `r ${c.r}`, c.lat, holds(p, s, c.v));
    if (!r.straight.rising && r.straight.top > 0.5) put("top", r, "level", r.straight.top, top(p, s));
    // A climb still gaining at full throttle when its time ran out never settled: its hold started too low to say.
    for (const c of r.climbs) if (!c.out && !c.rising && c.held > 0.5) put("climb top", r, `up ${c.grade * 100}%`, c.held, top(p, s, c.grade));
    if (r.straight.top > 5) put("launch", r, "0-5", r.straight.a05, launch(p, s));
    for (const x of r.stops) if (x.mode === "brake") {
      put("stop", r, `from ${x.v0}`, x.d, stopIn(p, s, x.v0));
      const hold = p.tyre?.brakeHold ?? 8;
      if (x.v0 > hold + .5) put("brakes", r, `from ${x.v0} to ${hold}`, x.above, brakes(p, s, (x.v0 + hold) / 2));
      put("brakes", r, `from ${Math.min(hold, x.v0)} to 0`, x.below, brakes(p, s, Math.min(hold, x.v0) / 2));
    }
    // Whether it climbs a grade at all, and stops on one going down: 1 where model and play agree, 0 where not.
    for (const c of r.climbs) verdict("climbs", r, `${c.grade * 100}%`, c.held > 0.5 || c.reach > 0.5 || c.out, top(p, s, c.grade) > 0.5);
    for (const x of r.descents) verdict("stops", r, `down ${-x.grade * 100}%`, Number.isFinite(x.d), Number.isFinite(stopIn(p, s, x.v0, x.grade)));
    for (const x of r.descents) if (Number.isFinite(x.d)) put("stop", r, `down ${-x.grade * 100}% from ${x.v0}`, x.d, stopIn(p, s, x.v0, x.grade));
  }
  return out;
}

/** Mean m/s² from rest to 5 m/s by the model: the time to it, its gain integrated. */
export function launch(p: VehicleSpec, s: VehicleSurface): number {
  let t = 0;
  for (let v = 0; v < 5; v += 0.1) t += 0.1 / Math.max(0.05, pushes(p, s, v + 0.05));
  return 5 / t;
}

// ------------------------------------------------------------------------------------------------------------ writing

function words(rows: readonly Row[], miss: readonly Miss[]): string {
  const lines: string[] = [];
  const pad = (s: string | number, n: number): string => String(s).padStart(n);
  lines.push("Measured in a lab host, driven by keys alone. Speeds m/s, accelerations m/s², distances m.");
  lines.push("corner: most speed held on a circle (limit g grip, s steer, p power, t top), lateral m/s², slip m/s");
  for (const grips of ["plain", "moved"] as const) {
    const of = rows.filter((r) => r.grips === grips);
    if (!of.length) continue;
    lines.push("", `== grips ${grips}${grips === "moved" ? " " + JSON.stringify(MOVED) : ""}`);
    for (const r of of) {
      lines.push("", `${r.kind} on ${r.surface} (grip ${r.grip}, rolling ${r.table.rolling}, drag ${r.table.drag})`);
      lines.push("  corner " + r.corners.map((c) => `r${c.r}: ${c.v.toFixed(1)}${c.limit[0]} lat ${c.lat.toFixed(1)} slip ${c.slip.toFixed(2)}`).join(" | "));
      lines.push(`  straight top ${r.straight.top}${r.straight.rising ? "+" : ""} (2/5/10/20 s: ${r.straight.at.join(" ")}), 0-5 in ${r.straight.t5} s = ${r.straight.a05}`);
      lines.push("  stops " + r.stops.map((x) => `${x.mode} ${x.v0}: ${x.d} m ${x.t} s ${x.a}`).join(" | "));
      lines.push("  climbs (held; full throttle peak/last 2 s) " + r.climbs.map((c) => `${c.grade * 100}%: ${c.held}${c.out ? "+" : ""} (${c.peak}/${c.reach}${c.rising ? "+" : ""})`).join(" | ") + "   descents from 9 " + r.descents.map((x) => `${-x.grade * 100}%: ${x.d} m`).join(" | "));
      lines.push("  brows " + r.brows.map((b) => `${b.grade * 100}% at ${b.v} (crest ${b.crest}): air ${b.air} s, a wheel off ${b.some} s, all off ${b.none} s, least ${b.least}, rise ${b.rise}${b.same ? "" : " (shadow differs)"}`).join(" | "));
      lines.push("  handbrake " + r.handbrakes.map((h) => `${h.hand ? "hand" : "steer"} ${h.v0}: ${h.turn.join("/")}° kept ${h.kept.join("/")}, ${h.total}° in ${h.seconds} s`).join(" | "));
      lines.push("  j-turn " + r.jTurns.map((j) => `${j.mode} from ${j.back}: ${j.turned}° backing in ${j.backing} s, ${j.total}° by 3 m/s forward at ${j.seconds} s`).join(" | "));
    }
  }
  if (miss.length) {
    lines.push("", "== the model (server/cast/pace.ts) against play: error = (model - play) / play");
    const by = new Map<string, Miss[]>();
    for (const m of miss) by.set(m.quantity, [...(by.get(m.quantity) ?? []), m]);
    for (const [q, ms] of by) {
      if (q === "climbs" || q === "stops") {
        const wrong = ms.filter((m) => m.error !== 0);
        lines.push(`${pad(q, 12)}: model and play agree on ${ms.length - wrong.length} of ${ms.length}` + (wrong.length ? `; not on ${wrong.map((m) => `${m.kind} ${m.surface} ${m.grips} ${m.at} (play ${m.play ? "yes" : "no"})`).join(", ")}` : ""));
        continue;
      }
      const abs = ms.map((m) => Math.abs(m.error)), worst = ms[abs.indexOf(Math.max(...abs))]!;
      lines.push(`${pad(q, 12)}: ${pad(ms.length, 4)} points, mean |error| ${(abs.reduce((a, b) => a + b, 0) / abs.length * 100).toFixed(1)}%, mean error ${(ms.reduce((a, m) => a + m.error, 0) / ms.length * 100).toFixed(1)}%, worst ${(worst.error * 100).toFixed(1)}% (${worst.kind} ${worst.surface} ${worst.grips} ${worst.at}: play ${worst.play}, model ${worst.model})`);
    }
    lines.push("", "every point:");
    for (const m of miss) lines.push(`  ${m.quantity} ${m.kind} ${m.surface} ${m.grips} ${m.at}: play ${m.play} model ${m.model} (${(m.error * 100).toFixed(1)}%)`);
  }
  return lines.join("\n") + "\n";
}

function merge(): void {
  const rows: Row[] = [];
  for (const f of readdirSync(OUT).filter((f) => f.startsWith("part-") && f.endsWith(".json")).sort()) rows.push(...(JSON.parse(readFileSync(OUT + f, "utf8")) as Row[]));
  const order = (r: Row): number => (r.grips === "moved" ? 1000 : 0) + KINDS.indexOf(r.kind as (typeof KINDS)[number]) * 10 + SURFACES.indexOf(r.surface);
  rows.sort((a, b) => order(a) - order(b));
  const miss = misses(rows);
  writeFileSync(OUT + "grip.json", JSON.stringify({ rows, misses: miss }, null, 1));
  writeFileSync(OUT + "grip.txt", words(rows, miss));
  console.log(words([], miss));
}

if (import.meta.main) {
  const arg = (name: string): string | undefined => {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  mkdirSync(OUT, { recursive: true });
  if (process.argv.includes("--merge")) merge();
  else {
    const kinds = arg("--kinds")?.split(",") ?? [...KINDS];
    const surfaces = (arg("--surfaces")?.split(",") ?? [...SURFACES]) as Surface[];
    const gripsArg = arg("--grips") ?? "both";
    const plan = process.argv.includes("--quick") ? QUICK : FULL;
    const rows: Row[] = [];
    for (const moved of gripsArg === "both" ? [false, true] : [gripsArg === "moved"]) for (const kind of kinds) for (const surface of surfaces) {
      const from = performance.now();
      const r = row(kind, surface, moved, plan);
      rows.push(r);
      console.log(`${kind} ${surface} ${r.grips}: ${Math.round(performance.now() - from)} ms; corners ${r.corners.map((c) => c.v.toFixed(1) + c.limit[0]).join(" ")}, top ${r.straight.top}, stop from 9 ${r.stops.find((x) => x.mode === "brake" && x.v0 > 8)?.d ?? "-"}`);
    }
    const part = arg("--part") ?? `${kinds.join("+").replaceAll("core:", "")}-${surfaces.join("+")}-${gripsArg}`;
    writeFileSync(`${OUT}part-${part}.json`, JSON.stringify(rows));
    console.log(words(rows, misses(rows)));
  }
}
