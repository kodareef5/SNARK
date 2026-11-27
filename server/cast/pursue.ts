// Chasing and getting away: the goal a driver's quarry gives it each turn, and when its route is asked for again.

import type { CarState, Driver } from "./drive.ts";
import type { CastWorld } from "./world.ts";

/** Leaves in `out` the goal to drive to this turn; (tx, tz) is the goal it was given. May drop the driver's route to have it asked again. */
export function pursueAim(_d: Driver, _w: CastWorld, _tick: number, _car: CarState, tx: number, tz: number, out: { x: number; z: number }): void {
  out.x = tx;
  out.z = tz;
}
