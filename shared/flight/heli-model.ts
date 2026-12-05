// A cheap stand-in for the rotor's physics (shared/sim/helicopter.ts) that the pilot's look-ahead steps in its place: one
// rigid body with an attitude, its rates, a collective and a rotor speed, each answering a player's controls with the
// lags and limits the real step shows, stepped once a tick with no substeps, no sweep and nothing made. Every number of
// it is measured by playing the real step once a definition (`heliModel`), so a server's tuning of the definition is
// flown as it is. The craft itself is still flown by the real step; this only chooses. What it meets is heli-near.ts's.

import { TICK_DT } from "../coords.ts";
import { createHelicopter, stepHelicopter, type HelicopterInput, type HelicopterState, type HelicopterSupport, type HelicopterWorld } from "../sim/helicopter.ts";
import type { RotorVehicleDefinition } from "../sim/vehicle.ts";
import type { FullState } from "../sim/vehicle-state.ts";
import type { Moving } from "./craft.ts";

/** What the model knows of a definition, all of it measured by `measureModel`. Angles are radians. */
export interface HeliModelParams {
  /** Metres a second squared: weight, and thrust per unit of collective at the rotor's full speed. */
  gravity: number;
  lift: number;
  /** The rotor's full speed, rpm, and how fast it spools up, rpm a second. */
  rpm: number;
  spool: number;
  /** Thrust over weight above which the skids leave the ground. */
  launch: number;
  /** Metres a second up and down the collective key asks for at full; the vertical servo's gain a second, its limit, and the collective's slew a second. */
  climb: number;
  descent: number;
  vGain: number;
  vLimit: number;
  slew: number;
  /** The attitude asked for at full stick: pitch forward, pitch with cruise held, and roll at full right. */
  pitch: number;
  cruisePitch: number;
  bank: number;
  /** The attitude servo on each axis: gain a second, the most rate, and the most change of rate a second; and the pedal's rate at full. */
  pitchGain: number;
  pitchRate: number;
  pitchAccel: number;
  bankGain: number;
  bankRate: number;
  bankAccel: number;
  yawGain: number;
  yawRate: number;
  yawAccel: number;
  /** With brake held: the tangent of the pitch wanted a metre a second of speed, and its most. */
  brakeGain: number;
  brakeMost: number;
  /** Drag a metre along the hull's axes: forward, reverse, sideways and up. */
  dragF: number;
  dragR: number;
  dragS: number;
  dragUp: number;
  /** Metres a second squared the skids take off a slide. */
  friction: number;
  /** Fuel a second with the engine on: at no collective, and more a unit of it. */
  fuelIdle: number;
  fuelCollective: number;
  /** A struck rotor's lift, a share of a whole one's: this much with none of it left, and the rest in proportion to what is. */
  worn: number;
}

/** A helicopter as the model has it: where it is and how it moves, its attitude and body rates, its collective and rotor. */
export class HeliBody implements Moving {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  /** Heading on the yaw circle (0 is +z), from the attitude. */
  yaw = 0;
  /** The attitude, and its rates about the hull's own axes, as the real step keeps them. */
  qx = 0;
  qy = 0;
  qz = 0;
  qw = 1;
  pitchRate = 0;
  yawRate = 0;
  rollRate = 0;
  collective = 0;
  rotorRpm = 0;
  fuel = 0;
  grounded = false;
  engineOn = false;
  /** The rotor's state (0..1), as the real step takes it. */
  rotorCondition = 1;
}

/** What the last model step met, in the fields the pilot's count of a step reads (shared/flight/heli.ts heliHit). */
export interface ModelStep {
  blocked: string | null;
  impactSpeed: number;
  rotorHit: boolean;
  landSpeed: number;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const approach = (v: number, to: number, by: number): number => (v < to ? Math.min(v + by, to) : Math.max(v - by, to));
const unit = (v: number): number => (v === v ? clamp(v, -1, 1) : 0);

/** The ground under the model's skids, as a step needs it: its height there, or -Infinity for none within reach. */
export interface ModelGround {
  /** The height the skids would stand at round (x, z) facing `yaw`, searching down from `y` at most `reach`; -Infinity for none. */
  under(x: number, y: number, z: number, yaw: number, reach: number): number;
  /** Metres the hull's lowest point of `s`, as it is tilted, lies under the skids' own level: a tilted hull meets the ground by its tip. */
  tip(s: HeliBody): number;
}

/** Metres under the skids' level a tilted hull's tip may reach and still set down on them. */
const TIP = 0.012;

/** A vector the attitude turned, scratch. */
let rx = 0, ry = 0, rz = 0;

/** (x, y, z) turned by the quaternion (qx, qy, qz, qw), into rx, ry, rz. */
function turnBy(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): void {
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  rx = x + qw * tx + (qy * tz - qz * ty);
  ry = y + qw * ty + (qz * tx - qx * tz);
  rz = z + qw * tz + (qx * ty - qy * tx);
}

/** Sets the attitude of `s` level at its heading. */
function level(s: HeliBody): void {
  s.qx = s.qz = 0;
  s.qy = Math.sin(s.yaw / 2);
  s.qw = Math.cos(s.yaw / 2);
  s.pitchRate = s.yawRate = s.rollRate = 0;
}

/**
 * One tick of the model with `keys`, the dynamics only: the attitude toward what the stick asks, the collective toward
 * the vertical speed asked for, the rotor's speed, then the thrust and drag they give and the place. Touching what is
 * under it (`ground`) sets it down; what it strikes is left to the caller (heli-near.ts).
 */
export function stepModel(m: HeliModelParams, s: HeliBody, keys: Readonly<HelicopterInput>, ground: ModelGround | null, out: ModelStep): void {
  out.blocked = null;
  out.impactSpeed = out.landSpeed = 0;
  out.rotorHit = false;
  const dt = TICK_DT;
  const pilot = keys.pilot, climb = pilot ? unit(keys.climb) : -0.35, forward = pilot ? unit(keys.forward) : 0, right = pilot ? unit(keys.right) : 0;
  const brake = keys.brake || !pilot;
  const usable = s.fuel > 0 && s.rotorCondition > 0.05;
  if (pilot && climb > 0 && usable && !s.engineOn) {
    s.engineOn = true;
    s.collective = clamp(m.gravity / m.lift, 0, 1);
  }
  if (!usable || (!pilot && s.grounded)) s.engineOn = false;
  s.rotorRpm = approach(s.rotorRpm, s.engineOn ? m.rpm : 0, m.spool * dt);
  const frac = s.rotorRpm / m.rpm, lift = m.lift * frac * frac * (m.worn + (1 - m.worn) * s.rotorCondition);
  if (s.grounded && climb > 0 && lift * s.collective > m.gravity * m.launch) s.grounded = false;
  const want = climb * (climb > 0 ? m.climb : m.descent);
  if (s.grounded) {
    if (s.engineOn) s.collective = approach(s.collective, clamp((m.gravity + clamp((want - s.vy) * m.vGain, -m.vLimit, m.vLimit)) / Math.max(0.1, lift), 0, 1), m.slew * dt);
    level(s);
    s.vy = 0;
    const speed = Math.sqrt(s.vx * s.vx + s.vz * s.vz), keep = speed > 0 ? Math.max(0, 1 - (m.friction * dt) / speed) : 0;
    s.vx *= keep;
    s.vz *= keep;
  } else {
    let qx = s.qx, qy = s.qy, qz = s.qz, qw = s.qw;
    // The attitude asked for: at its heading, rolled, then pitched; with brake held, against the way it moves.
    const sn = Math.sin(s.yaw), cs = Math.cos(s.yaw);
    let pitch: number, roll: number;
    if (brake) {
      pitch = Math.atan(clamp((s.vx * sn + s.vz * cs) * m.brakeGain, -m.brakeMost, m.brakeMost));
      roll = -Math.atan(clamp((-s.vx * cs + s.vz * sn) * m.brakeGain, -m.brakeMost, m.brakeMost));
    } else {
      pitch = -forward * (keys.cruise ? m.cruisePitch : m.pitch);
      roll = right * m.bank;
    }
    const sy = Math.sin(s.yaw / 2), cy = Math.cos(s.yaw / 2), sz = Math.sin(roll / 2), cz = Math.cos(roll / 2), sx = Math.sin(-pitch / 2), cx = Math.cos(-pitch / 2);
    const ax = sy * sz, ay = sy * cz, az = cy * sz, aw = cy * cz;
    const tx = aw * sx + ax * cx, ty = ay * cx + az * sx, tz = az * cx - ay * sx, tw = aw * cx - ax * sx;
    // The turn from the attitude to it, the shorter way.
    let ex = qw * tx - qx * tw - qy * tz + qz * ty, ey = qw * ty + qx * tz - qy * tw - qz * tx, ez = qw * tz - qx * ty + qy * tx - qz * tw;
    if (qw * tw + qx * tx + qy * ty + qz * tz < 0) {
      ex = -ex;
      ey = -ey;
      ez = -ez;
    }
    const control = frac < 1 ? frac : 1, accel = (control > 0.15 ? control : 0.15) * dt;
    const yawRate = (pilot ? unit(keys.yaw) : 0) * m.yawRate + clamp(2 * ey * m.yawGain, -m.yawRate, m.yawRate);
    s.pitchRate = approach(s.pitchRate, clamp(-2 * ex * m.pitchGain, -m.pitchRate, m.pitchRate) * control, m.pitchAccel * accel);
    s.rollRate = approach(s.rollRate, clamp(2 * ez * m.bankGain, -m.bankRate, m.bankRate) * control, m.bankAccel * accel);
    s.yawRate = approach(s.yawRate, yawRate * control, m.yawAccel * accel);
    // Turned by its rates about its own axes.
    const rate = Math.sqrt(s.pitchRate * s.pitchRate + s.yawRate * s.yawRate + s.rollRate * s.rollRate);
    if (rate > 1e-9) {
      const h = (rate * dt) / 2, k = Math.sin(h) / rate, w = Math.cos(h);
      const bx = -s.pitchRate * k, by = s.yawRate * k, bz = s.rollRate * k;
      const nx = qw * bx + qx * w + qy * bz - qz * by, ny = qw * by - qx * bz + qy * w + qz * bx, nz = qw * bz + qx * by - qy * bx + qz * w, nw = qw * w - qx * bx - qy * by - qz * bz;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
      qx = s.qx = nx * l;
      qy = s.qy = ny * l;
      qz = s.qz = nz * l;
      qw = s.qw = nw * l;
    }
    turnBy(qx, qy, qz, qw, 0, 0, 1);
    if (rx * rx + rz * rz > 1e-10) s.yaw = Math.atan2(rx, rz);
    turnBy(qx, qy, qz, qw, 0, 1, 0);
    const ux = rx, uy = ry, uz = rz;
    // Drag along the hull's own axes, back in the world.
    turnBy(-qx, -qy, -qz, qw, s.vx, s.vy, s.vz);
    const dS = -m.dragS * rx * Math.abs(rx), dU = -m.dragUp * ry * Math.abs(ry), dF = -(rz < 0 ? m.dragR : m.dragF) * rz * Math.abs(rz);
    turnBy(qx, qy, qz, qw, dS, dU, dF);
    // The collective toward the vertical speed asked for, the drag's upward part made up for, as the assisted controls do.
    if (s.engineOn) {
      const a = clamp((want - s.vy) * m.vGain, -m.vLimit, m.vLimit);
      s.collective = approach(s.collective, uy < 0.15 ? 0.12 : clamp((m.gravity + a - ry) / Math.max(0.1, lift * Math.max(0.15, uy)), 0, 1), m.slew * dt);
    }
    const thrust = lift * s.collective;
    s.vx += (thrust * ux + rx) * dt;
    s.vy += (thrust * uy + ry - m.gravity) * dt;
    s.vz += (thrust * uz + rz) * dt;
  }
  const y0 = s.y;
  s.x += s.vx * dt;
  s.z += s.vz * dt;
  s.y += s.vy * dt;
  if (s.engineOn) s.fuel = Math.max(0, s.fuel - (m.fuelIdle + m.fuelCollective * s.collective) * dt);
  if (ground && !s.grounded && s.vy <= 0) {
    const floor = ground.under(s.x, y0 + 0.04, s.z, s.yaw, Math.max(0.12, y0 - s.y + 0.06));
    if (floor > -Infinity && s.y <= floor + 0.012 && ground.tip(s) > TIP) {
      // Tilted, it meets the ground by the tip of a skid first: struck at the speed it comes down, and held where it was.
      out.blocked = "ground";
      out.impactSpeed = -s.vy;
      s.y = y0;
      s.vy = 0;
      s.pitchRate = s.yawRate = s.rollRate = 0;
    } else if (floor > -Infinity && s.y <= floor + 0.012) {
      // Set down: the stop's impulse takes off level speed as the skids' friction allows, as the real touchdown does.
      const normal = -s.vy, speed = Math.sqrt(s.vx * s.vx + s.vz * s.vz);
      const after = Math.max(0, speed - (normal * m.friction) / m.gravity), keep = speed > 0 ? after / speed : 0;
      s.vx *= keep;
      s.vz *= keep;
      out.landSpeed = normal;
      out.impactSpeed = Math.sqrt(Math.max(0, normal * normal + speed * speed - after * after));
      s.y = floor;
      s.vy = 0;
      s.grounded = true;
      level(s);
    }
  } else if (ground && s.grounded) {
    const floor = ground.under(s.x, y0 + 0.08, s.z, s.yaw, 0.16);
    if (floor > -Infinity) s.y = floor;
    else s.grounded = false;
  }
}

/** The pitch forward and the roll of `s` from upright, as the model's frame takes them: asin of the forward part, then the roll. */
export function tiltOf(s: HeliBody, out: { pitch: number; roll: number }): void {
  turnBy(s.qx, s.qy, s.qz, s.qw, 0, 1, 0);
  const sn = Math.sin(s.yaw), cs = Math.cos(s.yaw), f = rx * sn + rz * cs;
  out.pitch = Math.asin(f < -1 ? -1 : f > 1 ? 1 : f);
  out.roll = Math.atan2(rx * cs - rz * sn, ry);
}

/** Loads the model's body from the real solver's state. */
export function loadModel(s: HeliBody, b: Readonly<FullState> | Readonly<HelicopterState>): void {
  s.x = b.x;
  s.y = b.y;
  s.z = b.z;
  s.vx = b.vx;
  s.vy = b.vy;
  s.vz = b.vz;
  s.yaw = b.yaw;
  const l = 1 / (Math.sqrt(b.qx * b.qx + b.qy * b.qy + b.qz * b.qz + b.qw * b.qw) || 1);
  s.qx = b.qx * l;
  s.qy = b.qy * l;
  s.qz = b.qz * l;
  s.qw = b.qw * l;
  s.pitchRate = b.pitchRate;
  s.yawRate = b.yawRate;
  s.rollRate = b.rollRate;
  s.collective = b.collective;
  s.rotorRpm = b.rotorRpm;
  s.fuel = b.fuel;
  s.grounded = b.grounded;
  s.engineOn = b.engineOn;
  s.rotorCondition = b.rotorCondition;
}

export function copyModel(into: HeliBody, from: HeliBody): void {
  into.x = from.x;
  into.y = from.y;
  into.z = from.z;
  into.vx = from.vx;
  into.vy = from.vy;
  into.vz = from.vz;
  into.yaw = from.yaw;
  into.qx = from.qx;
  into.qy = from.qy;
  into.qz = from.qz;
  into.qw = from.qw;
  into.pitchRate = from.pitchRate;
  into.yawRate = from.yawRate;
  into.rollRate = from.rollRate;
  into.collective = from.collective;
  into.rotorRpm = from.rotorRpm;
  into.fuel = from.fuel;
  into.grounded = from.grounded;
  into.engineOn = from.engineOn;
  into.rotorCondition = from.rotorCondition;
}

// ---- Measuring: the real step played in open air (and on a flat floor), each part of the model fitted to what it did.

const SKY: HelicopterWorld = { support: () => null, blocked: () => null, waterTop: () => -Infinity };
const flatHit: HelicopterSupport = { y: 0, pitch: 0, roll: 0 };
/** Open air over an endless flat floor at height 0. */
const FLAT: HelicopterWorld = { support: (_x, y, _z, _yaw, reach) => (y >= 0 && y - reach <= 0 ? flatHit : null), blocked: () => null, waterTop: () => -Infinity };
const FLAT_GROUND: ModelGround = { under: (_x, y, _z, _yaw, reach) => (y >= 0 && y - reach <= 0 ? 0 : -Infinity), tip: () => 0 };

/** One tick of a played trace: the keys, then the state the real step left. */
interface Tick {
  keys: HelicopterInput;
  s: HeliBody;
}

interface Trace {
  start: HeliBody;
  ticks: Tick[];
}

function keysOf(c: Partial<HelicopterInput>): HelicopterInput {
  return { right: 0, forward: 0, yaw: 0, climb: 0, brake: false, cruise: false, direct: false, pilot: true, ...c };
}

function aloft(def: RotorVehicleDefinition, vz = 0): HelicopterState {
  const p = def.spec, s = createHelicopter(p, 0, 500, 0);
  s.grounded = false;
  s.engineOn = true;
  s.rotorRpm = p.rotorRpm;
  s.collective = Math.min(1, p.mass / p.liftMass);
  s.vz = vz;
  return s;
}

/** Plays `s` through `plan` (keys and how many ticks of each), recording each tick. */
function play(def: RotorVehicleDefinition, w: HelicopterWorld, s: HelicopterState, plan: [Partial<HelicopterInput>, number][]): Trace {
  const start = new HeliBody();
  loadModel(start, s);
  const ticks: Tick[] = [];
  for (const [c, n] of plan) {
    const keys = keysOf(c);
    for (let i = 0; i < n; i++) {
      stepHelicopter(s, keys, def, w);
      const b = new HeliBody();
      loadModel(b, s);
      ticks.push({ keys, s: b });
    }
  }
  return { start, ticks };
}

/** The model played from a trace's start with its keys; `score` adds up what differs at each tick. */
function replay(m: HeliModelParams, t: Trace, ground: ModelGround | null, score: (a: HeliBody, b: HeliBody) => number): number {
  const s = new HeliBody(), out: ModelStep = { blocked: null, impactSpeed: 0, rotorHit: false, landSpeed: 0 };
  copyModel(s, t.start);
  let e = 0;
  for (const k of t.ticks) {
    stepModel(m, s, k.keys, ground, out);
    e += score(s, k.s);
  }
  return e;
}

/** Turns the named numbers of `m` to lower `cost`, each by shares halved as no step helps: a plain coordinate search. */
function fit(m: HeliModelParams, names: (keyof HeliModelParams)[], cost: () => number, rounds = 40): void {
  let best = cost(), step = 0.25;
  for (let r = 0; r < rounds && step > 1e-4; r++) {
    let better = false;
    for (const n of names) {
      for (const f of [1 + step, 1 - step]) {
        const was = m[n];
        m[n] = was * f;
        const c = cost();
        if (c < best) {
          best = c;
          better = true;
        } else m[n] = was;
      }
    }
    if (!better) step /= 2;
  }
}

/** Least squares of y on the columns xs: the coefficients. */
function regress(xs: number[][], y: number[]): number[] {
  const k = xs.length, a = Array.from({ length: k }, () => new Array<number>(k + 1).fill(0));
  for (let i = 0; i < y.length; i++) {
    for (let r = 0; r < k; r++) {
      for (let c = 0; c < k; c++) a[r]![c]! += xs[r]![i]! * xs[c]![i]!;
      a[r]![k]! += xs[r]![i]! * y[i]!;
    }
  }
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r;
    [a[c], a[p]] = [a[p]!, a[c]!];
    for (let r = 0; r < k; r++) {
      if (r === c || a[c]![c] === 0) continue;
      const f = a[r]![c]! / a[c]![c]!;
      for (let j = c; j <= k; j++) a[r]![j]! -= f * a[c]![j]!;
    }
  }
  return a.map((row, i) => (row[i] === 0 ? 0 : row[k]! / row[i]!));
}

const measured = new WeakMap<RotorVehicleDefinition, HeliModelParams>();

/** The model of `def`, measured by playing its real step once a definition. */
export function heliModel(def: RotorVehicleDefinition): HeliModelParams {
  let m = measured.get(def);
  if (!m) measured.set(def, (m = measureModel(def)));
  return m;
}

const tilt = { pitch: 0, roll: 0 }, tilt2 = { pitch: 0, roll: 0 };
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** How far apart two states' attitudes are: pitch, roll and heading, radians squared. */
function attitude(a: HeliBody, b: HeliBody): number {
  tiltOf(a, tilt);
  tiltOf(b, tilt2);
  return (tilt.pitch - tilt2.pitch) ** 2 + (tilt.roll - tilt2.roll) ** 2 + wrap(a.yaw - b.yaw) ** 2;
}

/** Measures every number of the model by playing `def`'s real step: see each part's comment. */
export function measureModel(def: RotorVehicleDefinition): HeliModelParams {
  const p = def.spec, dt = TICK_DT;
  const steady = (c: Partial<HelicopterInput>, n: number): HeliBody => {
    const t = play(def, SKY, aloft(def), [[c, n]]);
    return t.ticks[t.ticks.length - 1]!.s;
  };
  const hover = new HeliBody();
  loadModel(hover, aloft(def));
  // Weight, lift and vertical drag: the vertical acceleration against collective and vertical speed, through climbs and descents.
  const vert = play(def, SKY, aloft(def), [[{ climb: 1 }, 90], [{}, 60], [{ climb: -1 }, 90], [{}, 60], [{ climb: 0.5 }, 60], [{ climb: -0.4 }, 60], [{}, 60]]);
  const cu: number[] = [], one: number[] = [], vv: number[] = [], ay: number[] = [];
  let prev = vert.start;
  for (const k of vert.ticks) {
    cu.push(k.s.collective);
    one.push(-1);
    vv.push(-prev.vy * Math.abs(prev.vy));
    ay.push((k.s.vy - prev.vy) / dt);
    prev = k.s;
  }
  const [lift, gravity, dragUp] = regress([cu, one, vv], ay) as [number, number, number];
  const at = (c: Partial<HelicopterInput>): number => {
    tiltOf(steady(c, 60), tilt);
    return c.right ? tilt.roll : tilt.pitch;
  };
  const m: HeliModelParams = {
    gravity, lift, dragUp: Math.max(0, dragUp),
    rpm: hover.rotorRpm, spool: 1, launch: 1,
    climb: steady({ climb: 1 }, 240).vy, descent: -steady({ climb: -1 }, 240).vy,
    vGain: 2, vLimit: gravity * 0.4, slew: 1,
    // The roll a key of +1 gives is the opposite of the side tilt the model's frame measures.
    pitch: at({ forward: 1 }), cruisePitch: at({ forward: 1, cruise: true }), bank: -at({ right: 1 }),
    pitchGain: 5, pitchRate: 1.5, pitchAccel: 4, bankGain: 5, bankRate: 1.5, bankAccel: 4,
    yawGain: 5, yawRate: steady({ yaw: 1 }, 90).yawRate, yawAccel: 4,
    brakeGain: 0.05, brakeMost: 0.5,
    dragF: 0, dragR: 0, dragS: 0, friction: 10,
    fuelIdle: 0, fuelCollective: 0, worn: 1,
  };
  // The vertical servo: its gain, limit and slew, fitted to the vertical speed and collective of the same climbs.
  fit(m, ["vGain", "vLimit", "slew"], () => replay(m, vert, null, (a, b) => (a.vy - b.vy) ** 2 + 30 * (a.collective - b.collective) ** 2));
  // Fuel a second against collective, over the same.
  {
    const rate: number[] = [], c: number[] = [], k1: number[] = [];
    let f0 = vert.start.fuel;
    for (const k of vert.ticks) {
      rate.push((f0 - k.s.fuel) / dt);
      c.push(k.s.collective);
      k1.push(1);
      f0 = k.s.fuel;
    }
    const [idle, per] = regress([k1, c], rate);
    m.fuelIdle = Math.max(0, idle!);
    m.fuelCollective = Math.max(0, per!);
  }
  // The attitude servo of each axis, fitted to the attitude through full throws and reversals, plain and with cruise;
  // then the heading's own gain through throws both ways at once and the pedal.
  // First guesses: the most change of rate in a tick, and the most rate, the trace shows.
  const guess = (t: Trace, rate: (b: HeliBody) => number, most: "pitchRate" | "bankRate", accel: "pitchAccel" | "bankAccel"): void => {
    let r0 = rate(t.start), top = 0, jump = 0;
    for (const k of t.ticks) {
      const r = rate(k.s);
      top = Math.max(top, Math.abs(r));
      jump = Math.max(jump, Math.abs(r - r0) / dt);
      r0 = r;
    }
    m[most] = top * 1.02;
    m[accel] = jump;
  };
  const pitchT = play(def, SKY, aloft(def), [[{ forward: 1 }, 30], [{ forward: -1, cruise: true }, 35], [{ forward: 0.5 }, 25], [{ forward: 1, cruise: true }, 30], [{}, 30]]);
  guess(pitchT, (b) => b.pitchRate, "pitchRate", "pitchAccel");
  fit(m, ["pitchGain", "pitchRate", "pitchAccel"], () => replay(m, pitchT, null, (a, b) => attitude(a, b) + 0.05 * (a.pitchRate - b.pitchRate) ** 2));
  const bankT = play(def, SKY, aloft(def), [[{ right: 1 }, 30], [{ right: -1 }, 35], [{ right: 0.5 }, 25], [{ right: -1 }, 30], [{ right: 1 }, 30], [{}, 30]]);
  guess(bankT, (b) => b.rollRate, "bankRate", "bankAccel");
  fit(m, ["bankGain", "bankRate", "bankAccel"], () => replay(m, bankT, null, (a, b) => attitude(a, b) + 0.05 * (a.rollRate - b.rollRate) ** 2));
  const yawT = play(def, SKY, aloft(def), [[{ yaw: 1 }, 30], [{ yaw: -1 }, 40], [{ yaw: 0.4 }, 25], [{ forward: 1, right: 1, cruise: true }, 40], [{ forward: 1, right: -1 }, 40], [{ forward: -1, right: 1, yaw: 0.5 }, 30], [{ forward: 0.5, right: -0.7, cruise: true }, 30], [{}, 30]]);
  fit(m, ["yawGain", "yawAccel"], () => replay(m, yawT, null, (a, b) => attitude(a, b) + 0.05 * (a.yawRate - b.yawRate) ** 2));
  // Drag along the hull's axes, each way: a first guess from the steady speed a full throw keeps, then fitted so the
  // model's own speeds through the same throws are the real step's.
  const levelOf = (plan: [Partial<HelicopterInput>, number][], name: "dragF" | "dragR" | "dragS", angle: number): void => {
    const t = play(def, SKY, aloft(def), plan), end = t.ticks[plan[0]![1] - 1]!.s, v = Math.hypot(end.vx, end.vz);
    m[name] = (m.gravity * Math.tan(Math.abs(angle))) / Math.max(1, v * v);
    fit(m, [name], () => replay(m, t, null, (a, b) => (a.vx - b.vx) ** 2 + (a.vz - b.vz) ** 2 + (a.vy - b.vy) ** 2));
  };
  levelOf([[{ forward: 1 }, 450], [{ forward: 1, cruise: true }, 450], [{ forward: 0.4 }, 200]], "dragF", m.pitch);
  levelOf([[{ forward: -1 }, 450], [{ forward: -0.5 }, 200]], "dragR", m.pitch);
  levelOf([[{ right: 1 }, 400], [{ right: -0.6 }, 200]], "dragS", m.bank);
  // Brake held from speed: the pitch it asks for, fitted to the attitude the real step takes.
  const brakeT = play(def, SKY, aloft(def, p.maxForward), [[{ brake: true }, 120], [{ forward: 0.6 }, 30], [{ brake: true }, 60]]);
  fit(m, ["brakeGain", "brakeMost"], () => replay(m, brakeT, null, (a, b) => attitude(a, b) + (a.vz - b.vz) ** 2 * 0.01));
  // From cold on a floor, collective up: the rotor's spool, and the thrust over weight the skids leave at.
  {
    const t = play(def, FLAT, createHelicopter(p, 0, 0, 0), [[{ climb: 1 }, 200]]);
    const r = t.ticks.map((k) => k.s.rotorRpm);
    const rise = r.findIndex((v) => v >= m.rpm * 0.5);
    m.spool = rise > 0 ? r[rise]! / ((rise + 1) * dt) : m.rpm;
    const off = t.ticks.findIndex((k) => !k.s.grounded);
    let lo = 0.9, hi = 1.3;
    for (let i = 0; i < 24 && off > 0; i++) {
      m.launch = (lo + hi) / 2;
      const s = new HeliBody(), out: ModelStep = { blocked: null, impactSpeed: 0, rotorHit: false, landSpeed: 0 };
      copyModel(s, t.start);
      let first = -1;
      for (let k = 0; k < t.ticks.length && first < 0; k++) {
        stepModel(m, s, t.ticks[k]!.keys, FLAT_GROUND, out);
        if (!s.grounded) first = k;
      }
      if (first < 0 || first > off) hi = m.launch;
      else lo = m.launch;
    }
  }
  // A struck rotor: the collective a hover holds with its condition at a half, against a whole rotor's.
  {
    const s = aloft(def);
    s.rotorCondition = 0.5;
    const t = play(def, SKY, s, [[{}, 240]]), held = t.ticks[t.ticks.length - 1]!.s.collective;
    const half = Math.min(1, hover.collective / Math.max(1e-6, held));
    m.worn = Math.max(0, Math.min(1, 2 * half - 1));
  }
  // The skids' friction: a slide on the floor at speed with the collective down.
  {
    const s = createHelicopter(p, 0, 0, 0);
    s.engineOn = true;
    s.rotorRpm = p.rotorRpm;
    s.collective = 0.3;
    s.vz = 12;
    const t = play(def, FLAT, s, [[{ climb: -1 }, 20]]);
    const v0 = Math.hypot(t.ticks[2]!.s.vx, t.ticks[2]!.s.vz), v1 = Math.hypot(t.ticks[12]!.s.vx, t.ticks[12]!.s.vz);
    m.friction = (v0 - v1) / (10 * dt);
  }
  return m;
}
