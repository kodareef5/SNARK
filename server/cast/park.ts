// Parking: a driver near its spot takes the car in itself, forwards or backing, at a creep, and stops on it facing as
// the spot says. Far from it, it drives there as to any goal.

import type { CarState, Driver, Turn } from "./drive.ts";
import type { CastWorld } from "./world.ts";

/** The keys for this turn where the driver parks the car itself (left on the driver by `press`), or null to drive on to the spot. */
export function parkTurn(_d: Driver, _w: CastWorld, _tick: number, _car: CarState): Turn | null {
  return null;
}
