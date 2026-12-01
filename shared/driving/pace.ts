// What a car of a given build can do on a given surface, for a driver choosing its speed each turn: the forms of
// shared/sim/vehicle-chassis.ts and vehicle-drivetrain.ts in closed form. Checked against play by
// tools/decide/drive-grip.ts. Every constant is the code's own but the two marked fitted.
//
// A grade is rise over run along the way the car goes, + uphill. The chassis feels one fully: gravity (the spec's, 18
// m/s² by default) pulls g·sinθ along it, and the wheels' load, so every grip, is g·cosθ.

import { pedalGrip, steerLock } from "../sim/vehicle-tyre.ts";
import type { VehicleSpec, VehicleSurface } from "../sim/vehicle.ts";
import { DEFAULT_DRIVETRAIN, engineTorqueAt, type VehicleDrivetrainSpec } from "../sim/vehicle-drivetrain.ts";

/** Tyre budgets as shares of a wheel's grip: drive, service brake, and the static hold below STILL_BELOW m/s. */
const DRIVE_GRIP = 0.95, BRAKE_GRIP = 1.6, STILL_GRIP = 1.3, STILL_FULL = 7, STILL_BELOW = 8;
/** Kilograms one seated person adds (a civilian's body), which the brake and the engine move too. */
const CREW_KG = 80;
/** Fitted: the share of the yaw-damped grip a pursuit driver holds on a circle within half a metre. */
const TURN_SHARE = .93, ROAD_TURN_SHARE = .99;
/** Fitted: how much more the wheels must turn than the yaw damping's slip says, read from full-lock circles. */
const UNDERSTEER = 1.65;

/** What a build and a surface give, made once for each pair. */
interface Pace {
  readonly g: number;
  readonly brakeHold: number;
  readonly mass: number;
  readonly brake: number;
  /** Static load shares of the front and rear axles, and the centre of mass's height over the wheelbase. */
  readonly front: number;
  readonly rear: number;
  readonly pitch: number;
  readonly frontGrip: number;
  readonly rearGrip: number;
  readonly grip: number;
  readonly rolling: number;
  /** m/s² of the speed-squared resistance per (m/s)². */
  readonly drag: number;
  /** Downforce's share of the weight per (m/s)². */
  readonly lift: number;
  readonly drivetrain: VehicleDrivetrainSpec;
  readonly torque: number;
  /** The front axle's share of the drive; the load's share where the spec gives none. */
  readonly frontDrive: number | undefined;
  /** m/s at which yaw damping costs the front axle half its grip, and the rear's counterpart (vehicle-chassis.ts yawDamping). */
  readonly yawFront: number;
  readonly yawRear: number;
  /** top() on the level, once asked. */
  level: number;
}

const made = new WeakMap<VehicleSpec, WeakMap<VehicleSurface, Pace>>();

/** Radians of extra steer times the radius, from the axles' slip under yaw damping. */
function understeer(p: VehicleSpec): number {
  const wb = p.wheelbase, a = p.axles?.[0]?.z ?? wb / 2, b = -(p.axles?.[1]?.z ?? -wb / 2);
  const iy = ((wb * wb + p.track * p.track) / 12) * (p.yawInertia ?? 1.2);
  return (UNDERSTEER * iy * (p.yawDamping ?? 0.8) * (1 / a + 1 / b)) / (p.corneringStiffness ?? 7);
}

function pace(p: VehicleSpec, s: VehicleSurface): Pace {
  let of = made.get(p);
  if (!of) made.set(p, (of = new WeakMap()));
  let k = of.get(s);
  if (k) return k;
  const curb = p.mass ?? 1100, mass = curb + CREW_KG, g = p.gravity ?? 18;
  const wb = p.wheelbase, a = p.axles?.[0]?.z ?? wb / 2, b = -(p.axles?.[1]?.z ?? -wb / 2);
  const iy = ((wb * wb + p.track * p.track) / 12) * (p.yawInertia ?? 1.2), damp = p.yawDamping ?? 0.8;
  k = {
    g, mass, brakeHold: p.tyre?.brakeHold ?? STILL_BELOW, brake: (p.brake * curb) / mass,
    front: p.axles?.[0]?.loadShare ?? 0.5, rear: 1 - (p.axles?.[0]?.loadShare ?? 0.5), pitch: (p.height * 0.35) / wb,
    frontGrip: p.frontGrip ?? 1.08, rearGrip: p.rearGrip ?? 1.05,
    grip: s.grip, rolling: s.rolling, drag: s.drag * (p.dragScale ?? 1),
    lift: (p.downforce ?? 0) / (mass * g),
    drivetrain: p.drivetrain ?? DEFAULT_DRIVETRAIN, torque: p.drivetrain ? 1 : p.acceleration / 8,
    frontDrive: p.frontDriveShare,
    yawFront: (iy * damp) / b, yawRear: (iy * damp) / a, level: NaN,
  };
  of.set(s, k);
  return k;
}

/** The share of an axle's grip left sideways while it carries `net` m/s² of the car's drive less its resistance. */
function left(net: number, budget: number, reserve: number): number {
  const use = Math.min(.98, Math.abs(net) / budget, pedalGrip(1, reserve));
  return Math.sqrt(1 - use * use);
}

/** m/s² it holds sideways in a steady turn on the level at `v` m/s: the first axle to slide sets it. */
export function holds(p: VehicleSpec, s: VehicleSurface, v = 10): number {
  const k = pace(p, s), load = 1 + k.lift * v * v, resist = k.rolling + k.drag * v * v;
  // An axle that drives less than its share of the resistance drags, and that takes from its grip sideways.
  const shift = ((k.frontDrive ?? k.front) - k.front) * resist;
  const front = k.grip * k.frontGrip * load, rear = k.grip * k.rearGrip * load;
  const f = front * left(shift / k.front, front, p.tyre?.frontTraction ?? 0) * (v / (v + k.yawFront));
  const r = v > k.yawRear ? rear * left(shift / k.rear, rear, p.tyre?.rearTraction ?? 0) * (v / (v - k.yawRear)) : Infinity;
  return Math.min(f, r) * (p.tyre ? ROAD_TURN_SHARE : TURN_SHARE);
}

/** m/s² it slows at on the level under the driver's full brake (moveZ -127 going forward) at `v` m/s. */
export function brakes(p: VehicleSpec, s: VehicleSurface, v = STILL_BELOW + 1): number {
  return slows(pace(p, s), v, 1, 0);
}

/** Deceleration at `v` by the brake on a grade whose cosine is `lean` and whose pull along is `slope` (+ helping). */
function slows(k: Pace, v: number, lean: number, slope: number): number {
  if (v < k.brakeHold) return STILL_GRIP * k.g * Math.min(1, k.grip / STILL_FULL) * lean + slope;
  const want = k.brake + k.rolling + k.drag * v * v, grip = BRAKE_GRIP * k.grip * lean * (1 + k.lift * v * v);
  // Braking moves load forward, onto the axle that holds less; twice round settles it.
  let got = want;
  for (let i = 0; i < 2; i++) {
    const move = Math.min(k.rear, (got * k.pitch) / k.g);
    got = Math.min(want, grip * ((k.front + move) * k.frontGrip + (k.rear - move) * k.rearGrip));
  }
  return got + slope;
}

/** Newtons the engine gives at the wheels at full pedal at `v` m/s in gear `n` (from 0); 0 at its redline. */
function engineIn(k: Pace, p: VehicleSpec, n: number, v: number): number {
  const d = k.drivetrain, ratio = d.forwardRatios[n]! * d.finalDrive, linked = ((v * 60) / (2 * Math.PI * p.wheelRadius)) * ratio;
  if (linked >= d.redlineRpm) return 0;
  return ((engineTorqueAt(d, Math.max(linked, d.launchRpm)) * ratio * d.efficiency) / p.wheelRadius) * k.torque;
}

/** The gear an automatic box holds at full throttle at `v` m/s: the lowest not past its upshift. */
function gearAt(k: Pace, p: VehicleSpec, v: number): number {
  const d = k.drivetrain, wheel = (v * 60) / (2 * Math.PI * p.wheelRadius);
  let n = 0;
  while (n < d.forwardRatios.length - 1 && wheel * d.forwardRatios[n]! * d.finalDrive > d.upshiftRpm) n++;
  return n;
}

/** m/s² the tyres give from `force` m/s² of engine, its load moved rearward by the push, on load `load` and pull `resist`. */
function tyres(k: Pace, force: number, load: number, resist: number): number {
  const frontCap = DRIVE_GRIP * k.grip * k.frontGrip * load, rearCap = DRIVE_GRIP * k.grip * k.rearGrip * load;
  let push = 0;
  // Twice round settles the load the push moves.
  for (let i = 0; i < 2; i++) {
    const move = Math.max(-k.rear, Math.min(k.front, ((push - resist) * k.pitch) / k.g));
    const front = k.front - move, rear = k.rear + move, share = k.frontDrive ?? front;
    push = Math.min(force * share, frontCap * front) + Math.min(force * (1 - share), rearCap * rear);
  }
  return push;
}

/** m/s² it gains at full throttle at `v` m/s up a grade: drive less resistance and the slope's pull. */
export function pushes(p: VehicleSpec, s: VehicleSurface, v: number, grade = 0): number {
  if (v >= p.maxForward) return 0;
  const k = pace(p, s), lean = 1 / Math.sqrt(1 + grade * grade), resist = k.rolling + k.drag * v * v;
  return tyres(k, engineIn(k, p, gearAt(k, p, v), v) / k.mass, lean * (1 + k.lift * v * v), resist) - resist - k.g * grade * lean;
}

/** Whether gear `n` holds `v` m/s on the grade: the pedal it needs is at most full, and that pedal does not shift it up. */
function holdsIn(k: Pace, p: VehicleSpec, n: number, v: number, lean: number, slope: number): boolean {
  const d = k.drivetrain, force = engineIn(k, p, n, v) / k.mass, resist = k.rolling + k.drag * v * v, need = resist + slope;
  if (force <= 0 || tyres(k, force, lean * (1 + k.lift * v * v), resist) < need) return false;
  if (n === d.forwardRatios.length - 1) return true;
  const pedal = Math.min(1, Math.max(0, need / force)), rpm = ((v * 60) / (2 * Math.PI * p.wheelRadius)) * d.forwardRatios[n]! * d.finalDrive;
  return rpm <= d.idleRpm + (d.upshiftRpm - d.idleRpm) * (0.62 + 0.38 * pedal);
}

/**
 * m/s a driver holding its speed by the throttle keeps up a grade; 0 where it cannot climb it. At full throttle on a
 * steep grade the box may shift up into a gear that cannot hold and hunt below this.
 */
export function top(p: VehicleSpec, s: VehicleSurface, grade = 0): number {
  const k = pace(p, s);
  if (grade !== 0) return held(k, p, grade);
  if (Number.isNaN(k.level)) k.level = held(k, p, 0);
  return k.level;
}

function held(k: Pace, p: VehicleSpec, grade: number): number {
  const d = k.drivetrain, lean = 1 / Math.sqrt(1 + grade * grade), slope = k.g * grade * lean;
  const perRpm = (2 * Math.PI * p.wheelRadius) / 60;
  let best = 0;
  for (let n = d.forwardRatios.length - 1; n >= 0; n--) {
    const ratio = d.forwardRatios[n]! * d.finalDrive;
    const hi = Math.min(p.maxForward * 0.999, ((n === d.forwardRatios.length - 1 ? d.redlineRpm : d.upshiftRpm) / ratio) * perRpm);
    let lo = Math.max(0.05, n === 0 ? 0 : (d.downshiftRpm / ratio) * perRpm);
    if (hi <= best || hi <= lo) continue;
    if (holdsIn(k, p, n, hi, lean, slope)) return Math.max(best, hi >= p.maxForward * 0.999 ? p.maxForward : hi);
    if (!holdsIn(k, p, n, lo, lean, slope)) continue;
    let up = hi;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + up) / 2;
      if (holdsIn(k, p, n, mid, lean, slope)) lo = mid;
      else up = mid;
    }
    best = Math.max(best, lo);
  }
  return best;
}

/** m/s its tyres hold round a curve of `radius` metres on the level. */
export function gripPace(p: VehicleSpec, s: VehicleSurface, radius: number): number {
  const k = pace(p, s);
  let v = Math.sqrt(k.grip * k.frontGrip * radius);
  for (let i = 0; i < 6; i++) v = Math.sqrt(holds(p, s, v) * radius);
  return v;
}

/** m/s at which its wheels, at their most, still turn a curve of `radius` metres; 0 where they never do. */
export function steerPace(p: VehicleSpec, radius: number, grip = 7): number {
  const front = p.axles?.[0]?.loadShare ?? 0.5, arm = p.wheelbase * front, rear = Math.sqrt(Math.max(radius * radius - arm * arm, 1e-6));
  // The rear axle runs round the curve's middle; the axles' slip under yaw damping asks a little more.
  const need = Math.atan(p.wheelbase / rear) + understeer(p) / radius;
  if (need >= p.maxSteer) return 0;
  const rackSpeed = (p.steerSpeed ?? 18) * Math.sqrt(p.maxSteer / need - 1);
  if (!p.tyre || steerLock(p, rackSpeed, grip) >= need) return rackSpeed;
  let low = 0, high = Math.min(rackSpeed, p.maxForward);
  for (let i = 0; i < 12; i++) {
    const mid = (low + high) / 2;
    if (steerLock(p, mid, grip) >= need) low = mid;
    else high = mid;
  }
  return low;
}

/** m/s it holds round a curve of `radius` metres on the level: the least of its grip's pace, its steering's and its most. */
export function cornerPace(p: VehicleSpec, s: VehicleSurface, radius: number): number {
  return Math.min(gripPace(p, s, radius), steerPace(p, radius, s.grip), p.maxForward);
}

/** Metres to stop from `v` m/s under the driver's full brake on a grade (+ uphill as it goes); Infinity where it cannot. */
export function stopIn(p: VehicleSpec, s: VehicleSurface, v: number, grade = 0): number {
  const k = pace(p, s), lean = 1 / Math.sqrt(1 + grade * grade), slope = k.g * grade * lean;
  const still = slows(k, 0, lean, slope);
  if (still <= 0) return Infinity;
  const low = Math.min(v, k.brakeHold);
  let d = (low * low) / (2 * still);
  // Above the static hold: in steps of half a metre a second, each at its mean speed.
  for (let u = v; u > k.brakeHold; ) {
    const next = Math.max(k.brakeHold, u - 0.5), a = slows(k, (u + next) / 2, lean, slope);
    if (a <= 0) return Infinity;
    d += (u * u - next * next) / (2 * a);
    u = next;
  }
  return d;
}
