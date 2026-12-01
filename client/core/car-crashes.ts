import type { RoadImpact } from "../../shared/net/car-crash.ts";
import { CRASH_REARM } from "../../shared/sim/car-crash.ts";

const HELD = 64;

export class CarCrashes {
  private readonly recent: RoadImpact[] = [];
  readonly pending: RoadImpact[] = [];

  add(hit: RoadImpact): void {
    if (this.recent.some(last => Math.abs(last.tick - hit.tick) < CRASH_REARM &&
      (last.car === hit.car && last.other === hit.other || last.car === hit.other && last.other === hit.car))) return;
    if (this.recent.length === HELD) this.recent.shift();
    if (this.pending.length === HELD) this.pending.shift();
    this.recent.push(hit);
    this.pending.push(hit);
  }

  clear(): void {
    this.recent.length = this.pending.length = 0;
  }
}
