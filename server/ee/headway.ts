// Work changes assignments much more often than a survivor leaves a room. Keep these clocks on the survivor.
import { TICK_RATE } from "../../shared/coords.ts";
import type { Foot } from "../led-out.ts";

export const SEARCH_AFTER = 45 * TICK_RATE, BAR_AFTER = 180 * TICK_RATE;
const at = (a: Foot, b: Foot, radius: number) => Math.hypot(a.x - b.x, a.z - b.z) <= radius && Math.abs(a.y - b.y) < 2;

export class Headway {
  private origin?: Foot;
  private last?: Foot;
  private since = 0;
  private checked = -Infinity;
  private firstSeal?: { tick: number; at: Foot };
  private barred?: { x: number; z: number; until: number };
  moved = 0;
  routed = 0;
  productive = 0;
  indoors = false;
  travel = "arrived";

  gain(tick: number): void {
    this.productive = this.since = tick;
    this.firstSeal = this.barred = undefined;
  }

  sample(tick: number, here: Foot, route: boolean): void {
    if (!this.last || !at(this.last, here, 1)) {
      this.last = here;
      this.moved = tick;
    }
    if (route) this.routed = tick;
    if (this.firstSeal && !at(this.firstSeal.at, here, 1)) this.firstSeal = undefined;
    if (!this.origin || !at(this.origin, here, 10)) {
      this.origin = here;
      this.since = tick;
      this.barred = undefined;
    }
  }

  force(tick: number): boolean {
    if (!this.origin || tick - this.since < SEARCH_AFTER || tick - this.checked < SEARCH_AFTER) return false;
    this.checked = tick;
    return true;
  }

  failed(tick: number, here: Foot, x: number, z: number, sealed: boolean): boolean {
    // Only an exhaustive, repeated search from the same spot is evidence of a sealed room.
    // Running out of search budget, a hard landing or missing a jump can never justify assistance.
    if (!sealed) this.firstSeal = undefined;
    else if (!this.firstSeal || !at(this.firstSeal.at, here, 1)) this.firstSeal = { tick, at: here };
    if (tick - this.since >= BAR_AFTER) this.barred = { x, z, until: tick + BAR_AFTER };
    return !!this.firstSeal && tick - this.firstSeal.tick >= BAR_AFTER;
  }

  avoids(tick: number, x: number, z: number): boolean {
    const bad = this.barred;
    return !!bad && tick < bad.until && Math.hypot(bad.x - x, bad.z - z) < 3;
  }
}
