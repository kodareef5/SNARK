// The rider reaches, drives against the pavement and recovers for the next push.
import { TICK_RATE } from "../coords.ts";
import { clamp } from "../math/scalar.ts";

export const PUSH_TICKS = 22, PUSH_TOUCH = 6, PUSH_TOE_OFF = 14;
const reach = .67;

/** At speed, the board passes the planted foot sooner. */
export function pushToeOff(speed: number): number {
  return PUSH_TOUCH + Math.min(PUSH_TOE_OFF - PUSH_TOUCH, reach * TICK_RATE / Math.max(.1, speed));
}

function impulse(phase: number): number {
  const t = clamp(phase, 0, 1);
  return t*t*(3 - 2*t);
}

/** Fraction of the stroke's impulse delivered during this simulation step, in ticks of steady acceleration. */
export function pushDrive(tick: number, speed: number): number {
  const duration = pushToeOff(speed) - PUSH_TOUCH;
  return PUSH_TICKS * (impulse((tick - PUSH_TOUCH)/duration) - impulse((tick - 1 - PUSH_TOUCH)/duration));
}
