// What a skateboard does with a player's keys, measured once at start by playing the board's own step
// (shared/sim/skateboard.ts) on a scratch world of flat ground: its spec, its ground's surfaces and the step's own inner
// numbers, so the pilot (shared/flight/skate.ts) rides by the board the server has, never by numbers copied from today's.
// The pop's speeds, the charge, the trick table, the bail rule and the ledge heights are imported from where they live;
// what the step keeps to itself (gravity, the turn, the rider's capsule, the kerb that stops the wheels, the grind's
// catch, the Perfect window, the least grab, the manual's speed, the balance that falls, the tumble) is measured here.

import { TICK_DT, TICK_RATE, type MapDims } from "../coords.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_PRONE, BTN_RELOAD, BTN_SPRINT, Body } from "../sim/character.ts";
import { CHARGE_TICKS, BAIL, GRIND, MANUAL } from "../sim/skate-state.ts";
import { SKATE_DEFAULT } from "../sim/skate-params.ts";
import { skateBail } from "../sim/skateboard.ts";
import { GRADE_PERFECT } from "../sim/skate-tricks.ts";
import { stepVehicleBody } from "../sim/vehicle-body.ts";
import type { WheelVehicleDefinition } from "../sim/vehicle.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { LEDGE_HIGH, LEDGE_LOW } from "../world/grind.ts";
import { Heightfield, TERRAIN_CELL } from "../world/heightfield.ts";
import { castWorld, HIT_NONE, HIT_TERRAIN, rayHit } from "../world/ray.ts";
import { StructureStore, type PartTable } from "../world/structures.ts";
import { GROUND_CLASS, vehicleSurfaceAt } from "../world/vehicle-surface.ts";

/** What the scratch world is made from: the box sizes and the parts of the content the server runs. */
export interface SkateContent {
  readonly halfX: Float32Array;
  readonly halfY: Float32Array;
  readonly halfZ: Float32Array;
  readonly index: ReadonlyMap<string, number>;
}

/** Speeds the turn is measured at, a metre a second apart. */
const TURN_SPEEDS = 14;
const CLASSES = Object.keys(GROUND_CLASS).length;
const DIMS: MapDims = { chunksX: 2, chunksZ: 4 };

/** The board's envelope as measured. Every number is the physics', played or read. */
export class SkateEnvelope {
  readonly def: WheelVehicleDefinition;
  /** Metres a second squared the board falls at, and a pop's speed up from a tap and from a full charge, and the charge's ticks. */
  gravity = 0;
  readonly popLow: number;
  readonly popHigh: number;
  readonly chargeTicks = CHARGE_TICKS;
  /** By ground class: the surface's rolling, the speed W held keeps, and how fast it slows coasting and braking. */
  readonly rolling = new Float64Array(CLASSES);
  readonly cruise = new Float64Array(CLASSES);
  readonly coast = new Float64Array(CLASSES);
  readonly braking = new Float64Array(CLASSES);
  /** Radians a second it turns at full lock, by speed (index metres a second). */
  readonly turn = new Float64Array(TURN_SPEEDS);
  /** The rider's capsule as the step sweeps it. */
  riderR = 0;
  riderH = 0;
  /** The least rise that stops the wheels, and the most drop they follow down. */
  stepStops = 0;
  readonly dropFollowed: number;
  /** The least landing speed and wall impact that bail (skateBail). */
  landingBails = 0;
  wallBails = 0;
  /** Ticks a riderless board tumbles after a bail. */
  tumble = 0;
  /** Ticks before landing a press of Space still makes a Perfect, the least ticks a grab is held to count, and a half turn's ticks. */
  perfectTicks = 0;
  grabLeast = 0;
  spinTicks = 0;
  /** The least speed X starts a manual at, and the balance past which an edge or a manual falls. */
  manualLeast = 0;
  balanceMost = 0;
  /** Whether the content has an edge to measure a grind on; the least speed one is caught at, how far to the side slow, the
   * speed from which it reaches further and how far then, and how far above it. */
  grinds = false;
  grindLeast = 0;
  grindReachSlow = 0;
  grindReachFast = 0;
  grindFast = 0;
  catchAbove = 0;
  /** The lowest and highest edge a ledge may be (shared/world/grind.ts). */
  readonly ledgeLow = LEDGE_LOW;
  readonly ledgeHigh = LEDGE_HIGH;

  constructor(def: WheelVehicleDefinition) {
    this.def = def;
    const p = def.skate ?? SKATE_DEFAULT;
    this.popLow = p.popLow; this.popHigh = p.popHigh;
    this.dropFollowed = def.spec.maxDrop;
  }

  /** The speed W held keeps on a surface of `rolling`, between the measured grounds. */
  cruiseFor(rolling: number): number {
    return this.between(rolling, this.cruise);
  }

  brakingFor(rolling: number): number {
    return this.between(rolling, this.braking);
  }

  /** The best speed W held keeps on any ground, and the hardest braking on the slowest. */
  get cruiseMost(): number {
    return Math.max(...this.cruise);
  }

  get brakingLeast(): number {
    return Math.min(...this.braking);
  }

  /** Radians a second the board turns at full lock at `speed`. */
  turnRate(speed: number): number {
    const v = Math.max(0, Math.min(TURN_SPEEDS - 1.001, speed)), i = Math.floor(v), f = v - i;
    return this.turn[i]! * (1 - f) + this.turn[i + 1]! * f;
  }

  /** The most speed whose full-lock carve turns within `r` metres. */
  carveSpeed(r: number): number {
    const at = this.carves ??= this.carveRadii();
    let best = 0;
    for (let i = 0; i < at.length; i += 2) if (at[i + 1]! <= r) best = at[i]!;
    return best;
  }

  /** Speeds a quarter of a metre a second apart and the radius each carves at full lock, made once the turn is measured. */
  private carves: Float64Array | null = null;
  private carveRadii(): Float64Array {
    const out: number[] = [];
    for (let v = 0; v <= TURN_SPEEDS - 1; v += 0.25) out.push(v, v / Math.max(1e-6, this.turnRate(v)));
    return Float64Array.from(out);
  }

  /** Ticks in the air of a pop held `hold` ticks, on flat ground from rolling. */
  airOf(hold: number): number {
    const vy = this.popLow + ((this.popHigh - this.popLow) * Math.min(hold, this.chargeTicks)) / this.chargeTicks;
    return Math.floor(((2 * vy) / this.gravity) * TICK_RATE);
  }

  /** The least ticks of Space that give at least `air` ticks in the air, at most a full charge. */
  holdFor(air: number): number {
    for (let h = 1; h <= this.chargeTicks; h++) if (this.airOf(h) >= air) return h;
    return this.chargeTicks;
  }

  /** Metres a tap's pop rises. */
  get tapRise(): number {
    return (this.popLow * this.popLow) / (2 * this.gravity);
  }

  /** Metres of a fall whose landing bails. */
  get bailDrop(): number {
    return (this.landingBails * this.landingBails) / (2 * this.gravity);
  }

  /** Metres to the side of an edge it is caught from, at `speed`. */
  grindReach(speed: number): number {
    return this.grindFast && speed >= this.grindFast ? this.grindReachFast : this.grindReachSlow;
  }

  private between(rolling: number, of: Float64Array): number {
    let lo = -1, hi = -1;
    for (let c = 0; c < CLASSES; c++) {
      if (this.rolling[c]! <= rolling && (lo < 0 || this.rolling[c]! > this.rolling[lo]!)) lo = c;
      if (this.rolling[c]! >= rolling && (hi < 0 || this.rolling[c]! < this.rolling[hi]!)) hi = c;
    }
    if (lo < 0) return of[hi]!;
    if (hi < 0 || lo === hi) return of[lo]!;
    const f = (rolling - this.rolling[lo]!) / (this.rolling[hi]! - this.rolling[lo]!);
    return of[lo]! * (1 - f) + of[hi]! * f;
  }
}

/** A flat scratch world of ground class `cls`, the content's parts on it. */
function scratch(content: SkateContent, parts: PartTable | null, cls: number): CollisionWorld {
  const probe = new Heightfield(DIMS, TERRAIN_CELL, -32, 1 / 256);
  const hf = new Heightfield(DIMS, TERRAIN_CELL, -32, 1 / 256, undefined, undefined, new Uint8Array(probe.groundX * ((probe.nz + 1) >> 1)).fill(cls));
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.setSample(i, j, 0);
  return { hf, structs: new StructureStore(DIMS, content.halfX, content.halfY, content.halfZ, null, parts) };
}

/** A board on whatever is under (x, z), heading `yaw`, rolling at `speed`. */
function board(w: CollisionWorld, x: number, z: number, speed: number, yaw = 0): Body {
  const b = new Body();
  b.x = x; b.z = z; b.vehicleYaw = yaw;
  b.y = castWorld(w, x, 4, z, 0, -1, 0, 8, true) !== HIT_NONE ? 4 - rayHit.t + 0.002 : 0;
  b.grounded = true;
  b.vx = Math.sin(yaw) * speed; b.vz = Math.cos(yaw) * speed;
  return b;
}

const level = (b: Body): number => Math.hypot(b.vx, b.vz);

/** Measures the board `def` on the content and parts the server runs: a few thousand steps, once. */
export function measureSkate(def: WheelVehicleDefinition, content: SkateContent, parts: PartTable | null): SkateEnvelope {
  const env = new SkateEnvelope(def), s = def.spec;
  const step = (w: CollisionWorld, b: Body, x: number, z: number, buttons: number, pilot = true): void =>
    stepVehicleBody(w, b, x, z, buttons, def, TICK_DT, b.yaw, pilot);
  const kind = (id: string): number => {
    const k = content.index.get(id);
    if (k === undefined) throw new Error(`no ${id} to measure the board against`);
    return k;
  };
  const flat = scratch(content, parts, GROUND_CLASS.GROUND);

  // Gravity: the change of a popped board's speed up from one tick in the air to the next.
  {
    const b = board(flat, 64, 20, 0);
    step(flat, b, 0, 0, BTN_JUMP);
    let last = NaN;
    for (let t = 0; t < 10; t++) {
      step(flat, b, 0, 0, 0);
      if (!b.grounded && last === last) { env.gravity = (last - b.vy) / TICK_DT; break; }
      if (!b.grounded) last = b.vy;
    }
  }
  // By ground: its rolling, the speed W held keeps, coasting and braking from 8 m/s.
  for (let c = 0; c < CLASSES; c++) {
    const w = c === GROUND_CLASS.GROUND ? flat : scratch(content, parts, c);
    env.rolling[c] = vehicleSurfaceAt(w, HIT_TERRAIN, 0, 64, 64).rolling;
    const b = board(w, 64, 10, 0);
    let sum = 0;
    for (let t = 0; t < 12 * TICK_RATE; t++) {
      step(w, b, 0, 127, 0);
      if (b.z > 230) b.z -= 200;
      if (t >= 8 * TICK_RATE) sum += level(b);
    }
    env.cruise[c] = sum / (4 * TICK_RATE);
    for (const [into, keys] of [[env.coast, 0], [env.braking, -127]] as const) {
      const r = board(w, 64, 10, 8);
      for (let t = 0; t < TICK_RATE / 3; t++) step(w, r, 0, keys, 0);
      into[c] = (8 - level(r)) * 3;
    }
  }
  // The turn at full lock, by speed: one tick's change of heading with the steering already full.
  for (let v = 0; v < TURN_SPEEDS; v++) {
    const b = board(flat, 64, 64, v);
    b.steering = s.maxSteer;
    const yaw = b.vehicleYaw;
    step(flat, b, -127, 0, 0);
    env.turn[v] = Math.abs(b.vehicleYaw - yaw) / TICK_DT;
  }
  // The rider's radius: the nearest to a wall across the way that a tick's roll toward it is still let through.
  {
    const w = scratch(content, parts, GROUND_CLASS.GROUND), wall = kind("core:wall");
    w.structs.add(wall, 64, content.halfY[wall]!, 30, 0, 0, 10000);
    castWorld(w, 64, 0.5, 20, 0, 0, 1, 20, true);
    const face = 20 + rayHit.t;
    let lo = 0, hi = 3, move = 0;
    for (let k = 0; k < 16; k++) {
      const d = (lo + hi) / 2, b = board(w, 64, face - d, 0.6), z = b.z;
      step(w, b, 0, 0, 0);
      if (level(b) > 0.01) { hi = d; move = b.z - z; }
      else lo = d;
    }
    env.riderR = Math.round((hi - move) * 1000) / 1000;
  }
  // The rider's height: the lowest ceiling it rolls under.
  {
    const ceiling = kind("core:ceiling");
    let lo = 0.5, hi = 4;
    for (let k = 0; k < 14; k++) {
      const h = (lo + hi) / 2, w = scratch(content, parts, GROUND_CLASS.GROUND);
      for (let dx = -3; dx <= 3; dx += 3) w.structs.add(ceiling, 64 + dx, h + content.halfY[ceiling]!, 30, 0, 0, 10000);
      const b = board(w, 64, 24, 2);
      for (let t = 0; t < 150; t++) step(w, b, 0, 40, 0);
      if (b.z > 34) hi = h;
      else lo = h;
    }
    env.riderH = Math.ceil(hi * 100) / 100;
  }
  // The least rise that stops the wheels: a step sunk into the ground to show that much.
  {
    const stepKind = kind("core:step"), half = content.halfY[stepKind]!;
    let lo = 0, hi = 2 * half;
    for (let k = 0; k < 14; k++) {
      const h = (lo + hi) / 2, w = scratch(content, parts, GROUND_CLASS.GROUND);
      w.structs.add(stepKind, 64, h - half, 30, 0, 0, 10000);
      const b = board(w, 64, 26, 4);
      for (let t = 0; t < 90; t++) step(w, b, 0, 0, 0);
      if (b.z > 31) lo = h;
      else hi = h;
    }
    env.stepStops = Math.round(hi * 1000) / 1000;
  }
  // The bail rule, read from the step's own (skateBail).
  for (let v = 0; v < 60 && !env.landingBails; v += 0.01) if (skateBail(0, v) > 0) env.landingBails = Math.round(v * 100) / 100;
  for (let v = 0; v < 60 && !env.wallBails; v += 0.01) if (skateBail(v, 0) > 0) env.wallBails = Math.round(v * 100) / 100;
  // A tumble: a board driven into a wall, then left riderless, until it stops falling.
  {
    const w = scratch(content, parts, GROUND_CLASS.GROUND), wall = kind("core:wall");
    w.structs.add(wall, 64, content.halfY[wall]!, 30, 0, 0, 10000);
    const b = board(w, 64, 25, env.wallBails + 2);
    for (let t = 0; t < 90 && b.skate?.move !== BAIL; t++) step(w, b, 0, 0, 0);
    let t = 0;
    for (; t < 200 && b.skate && b.skate.move === BAIL; t++) step(w, b, 0, 0, 0, false);
    env.tumble = t;
  }
  // The Perfect window: Space pressed k ticks before a kickflip lands.
  {
    const air = (press: number): { land: number; perfect: boolean } => {
      const b = board(flat, 64, 10, 6);
      let land = -1, perfect = false, flipped = false;
      for (let t = 0; t < 60; t++) {
        let keys = t === 0 ? BTN_JUMP : 0;
        if (t > 1 && !b.grounded && !flipped) { keys |= BTN_RELOAD; flipped = true; }
        if (press >= 0 && t >= press && t <= press + 6) keys |= BTN_JUMP;
        const was = b.grounded;
        step(flat, b, 0, 0, keys);
        if (t > 1 && b.grounded && !was) { land = t; perfect = b.skate?.grade === GRADE_PERFECT; break; }
      }
      return { land, perfect };
    };
    const land = air(-1).land;
    for (let k = 0; k < 8; k++) if (air(land - k).perfect) env.perfectTicks = k + 1;
  }
  // The least ticks a grab is held to score.
  {
    for (let n = 1; n < 20 && !env.grabLeast; n++) {
      const b = board(flat, 64, 10, 6);
      let grabbed = -1;
      for (let t = 0; t < 80; t++) {
        let keys = t < env.chargeTicks ? BTN_JUMP : 0;
        if (t > env.chargeTicks && !b.grounded && grabbed < 0) grabbed = t;
        if (grabbed >= 0 && t < grabbed + n) keys |= BTN_CROUCH;
        const was = b.grounded;
        step(flat, b, 0, 0, keys);
        if (grabbed >= 0 && b.grounded && !was) break;
      }
      if ((b.skate?.points ?? 0) > 0) env.grabLeast = n;
    }
  }
  // A half turn: D held until the deck turns, then let go to finish it.
  {
    const b = board(flat, 64, 10, 6);
    let from = -1;
    for (let t = 0; t < 80; t++) {
      const air = t > env.chargeTicks && !b.grounded;
      if (air && from < 0) from = t;
      step(flat, b, air && (b.skate?.spin ?? 0) === 0 ? 127 : 0, 0, t < env.chargeTicks ? BTN_JUMP : 0);
      if (from >= 0 && b.skate && b.skate.spin !== 0 && b.skate.spinRate === 0) { env.spinTicks = t - from + 1; break; }
    }
  }
  // The manual: the least speed X starts one at, and the balance at which one held off falls.
  for (let v = 0; v <= 6 && !env.manualLeast; v += 0.05) {
    const b = board(flat, 64, 10, v);
    step(flat, b, 0, 0, BTN_PRONE);
    if (b.skate?.move === MANUAL) env.manualLeast = Math.round(v * 100) / 100;
  }
  {
    const b = board(flat, 64, 10, Math.max(4, env.manualLeast + 2));
    for (let t = 0; t < 200 && b.skate?.move !== BAIL; t++) {
      env.balanceMost = Math.max(env.balanceMost, Math.abs(b.skate?.balance ?? 0));
      step(flat, b, 127, 0, BTN_PRONE);
      if (b.z > 230) b.z -= 200;
    }
  }
  // A grind, on the content's first long, low edge: the least speed it is caught at, how far to the side, how far above.
  {
    const lines = parts?.grindLine;
    let rail = -1, top = 0, near = 0, far = 0, side = 0;
    for (let k = 0; lines && k < lines.length && rail < 0; k++) {
      for (const line of lines[k] ?? []) {
        if (line.length !== 2) continue;
        const [a, e] = line;
        // A rail: one edge down the middle of the kind, along its x, long enough and no higher than a ledge.
        if (Math.abs(a![2]) > 0.05 || Math.abs(e![2]) > 0.05 || Math.abs(e![0] - a![0]) < 2.5 || a![1] + content.halfY[k]! > env.ledgeHigh) continue;
        rail = k; top = a![1]; near = Math.min(a![0], e![0]); far = Math.max(a![0], e![0]); side = a![2];
        break;
      }
    }
    if (rail >= 0) {
      // The edge runs along the kind's x: turned a quarter, it runs along the world's z (shared/world/grind.ts).
      const w = scratch(content, parts, GROUND_CLASS.GROUND), y = content.halfY[rail]!;
      w.structs.add(rail, 64, y, 60, 16384, 0, 10000);
      const ex = 64 + side, ey = y + top, from = 60 - far, to = 60 - near;
      const caught = (speed: number, side: number, above: number): boolean => {
        const b = new Body();
        b.x = ex + side; b.z = Math.min(from, to) + 0.4; b.y = ey + above; b.vy = -0.01; b.vz = speed; b.grounded = false;
        step(w, b, 0, 0, BTN_SPRINT);
        return b.skate?.move === GRIND;
      };
      env.grinds = caught(5, 0, 0.02);
      for (let v = 0.1; v <= 6 && env.grinds && !env.grindLeast; v += 0.05) if (caught(v, 0, 0.02)) env.grindLeast = Math.round(v * 100) / 100;
      // How far to the side, slow; the speed from which it reaches further; how far then.
      const reach = (speed: number): number => {
        let r = 0;
        for (let d = 0; d <= 1.5; d += 0.01) if (caught(speed, d, 0.02)) r = d;
        return Math.round(r * 100) / 100;
      };
      env.grindReachSlow = reach(env.grindLeast + 0.5);
      for (let v = env.grindLeast + 0.5; v <= 12 && !env.grindFast; v += 0.1) if (caught(v, env.grindReachSlow + 0.05, 0.02)) env.grindFast = Math.round(v * 10) / 10;
      env.grindReachFast = env.grindFast ? reach(env.grindFast + 0.5) : env.grindReachSlow;
      for (let h = 0; h <= 0.5 && env.grinds; h += 0.005) if (caught(5, 0, h)) env.catchAbove = Math.round(h * 1000) / 1000;
    }
  }
  return env;
}
