// The rotor model's autopilot (from server/air-carrier.ts, which still flies the freight carrier by it): a velocity
// wanted becomes the acceleration to get it, then the attitude that gives that acceleration, as cyclic; a vertical speed
// becomes collective; a heading becomes pedal. The helicopter's reflex (shared/flight/heli.ts) flies by the same parts.

import type { HelicopterInput } from "../sim/helicopter.ts";
import type { HelicopterSpec } from "../sim/vehicle.ts";

/** Where the carrier should be, how it should face, and how the place itself is moving. */
export interface CarrierGoal { x: number; y: number; z: number; yaw: number; vx: number; vz: number; speed: number; precise: boolean }

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
/** Velocity error to acceleration, a second, near the goal; and far from it. */
export const PRECISE_GAIN = 1.1, LOOSE_GAIN = .7;
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Cyclic and cruise toward level velocity (wantX, wantZ) from (vx, vz), facing `yaw`; `fast` holds cruise for its steeper attitude. */
export function rotorCyclic(vx: number, vz: number, yaw: number, p: HelicopterSpec, wantX: number, wantZ: number, gain: number, fast: boolean, out: HelicopterInput): void {
  // Velocity error to acceleration, then to the attitude that gives it, in the aircraft's own frame.
  const ax = (wantX - vx) * gain, az = (wantZ - vz) * gain;
  const sn = Math.sin(yaw), cs = Math.cos(yaw);
  const along = ax * sn + az * cs, side = ax * cs - az * sn;
  const forwardGain = p.gravity * Math.tan(p.pitchAngle), sideGain = p.gravity * Math.tan(p.bankAngle);
  const pitchFull = fast ? p.gravity * Math.tan(Math.atan2(Math.sin(p.pitchAngle) * p.cruiseMultiplier ** 2, Math.cos(p.pitchAngle))) : forwardGain;
  out.forward = clamp(along / pitchFull, -1, 1);
  out.right = clamp(-side / sideGain, -1, 1);
  out.cruise = fast;
}

/** Collective toward vertical speed `vy`, within what the assisted controls ask of the rotor. */
export function rotorClimb(vy: number, p: HelicopterSpec, out: HelicopterInput): void {
  out.climb = clamp(vy >= 0 ? vy / p.climbSpeed : vy / p.descendSpeed, -1, 1);
}

/** Pedal toward `heading` from `yaw`, damped by the yaw rate. */
export function rotorNose(yaw: number, yawRate: number, heading: number, out: HelicopterInput): void {
  out.yaw = clamp(angle(heading - yaw) * 1.4 - yawRate * .6, -1, 1);
}

/** Commands that bring the aircraft at (x, y, z) to the goal and hold it there: brake in time, bank into turns, settle level. */
export function rotorAutopilot(x: number, y: number, z: number, vx: number, vz: number, yaw: number, yawRate: number, p: HelicopterSpec, goal: CarrierGoal, out: HelicopterInput): HelicopterInput {
  const dx = goal.x - x, dz = goal.z - z, far = Math.hypot(dx, dz);
  // The steepest braking the cyclic can give, with room to spare.
  const brake = p.gravity * Math.tan(p.pitchAngle) * .45;
  const top = Math.min(goal.speed, p.maxForward * p.cruiseMultiplier);
  const approach = Math.min(top, Math.sqrt(2 * brake * Math.max(0, far - .3)), far * (goal.precise ? .9 : .6) + 0.0);
  const ux = far > 1e-3 ? dx / far : 0, uz = far > 1e-3 ? dz / far : 0;
  const wantX = goal.vx + ux * approach, wantZ = goal.vz + uz * approach;
  rotorCyclic(vx, vz, yaw, p, wantX, wantZ, goal.precise ? PRECISE_GAIN : LOOSE_GAIN, Math.hypot(wantX, wantZ) > p.maxForward * 1.02, out);
  // Height: a vertical speed toward the goal, gentle in the last metres.
  const rise = goal.y - y;
  rotorClimb(clamp(rise * (goal.precise ? .9 : .6), -p.descendSpeed, p.climbSpeed), p, out);
  // Nose: along the way while travelling far and fast, to the goal's heading when near.
  rotorNose(yaw, yawRate, far > 40 && approach > 12 ? Math.atan2(wantX, wantZ) : goal.yaw, out);
  out.brake = false; out.direct = false; out.pilot = true;
  return out;
}
