// Where a rider's targets are in its row of floats (rider-controls.ts fitRiderControls): what the first frame reads of
// them, apart from the fit.

import type { AnimState } from "./pose.ts";

export const RIDER_TARGET_FLOATS = 32;
export const RIDER_HANDS = 1;
export const RIDER_FEET = 2;
export const RIDER_KNEES = 4;
export const RIDER_SOLES = 8;
export const RIDER_GRIPS = 16;
export const RIDER_LAP = 32;
export const RIDER_HAND_L = 1;
export const RIDER_HAND_R = 4;
export const RIDER_FOOT_L = 7;
export const RIDER_FOOT_R = 10;
export const RIDER_KNEE_L = 13;
export const RIDER_KNEE_R = 16;
export const RIDER_SOLE_L = 19;
export const RIDER_SOLE_R = 22;
export const RIDER_SOLE_HALF = 25;
export const RIDER_GRIP_RADIUS = 27;
export const RIDER_GRIP_LOW = 28;
export const RIDER_GRIP_HIGH = 29;
export const RIDER_FOREARM_ALIGNMENT = 30;
export const RIDER_LEAN = 31;

/** A passenger lifts both hands off the lap for an action. */
export function riderHands(driver: boolean, targets: Float64Array, st: AnimState): boolean {
  return driver || ((targets[0]! & (RIDER_LAP | RIDER_GRIPS)) !== 0 && !st.action && !st.emote && !st.sportGrip && !st.wind);
}
