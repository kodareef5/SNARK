// Route memory is local to the survivor and to one transfer. A different supplier or destination is still eligible.
import { TICK_RATE } from "../../shared/coords.ts";
import type { Client } from "../game.ts";
import type { ProductionStep, ProductionTask } from "./production.ts";

type Walk = Extract<ProductionStep, { kind: "go" }>;
interface Leg {
  from: number;
  to: number;
  item: number;
  count: number;
  tick: number;
  x: number;
  z: number;
  walk: Walk;
  retry: boolean;
}

const key = (from: number, to: number, item: number) => from + "/" + to + "/" + item;

export class Hauls {
  private readonly walking = new WeakMap<ProductionTask, Leg>();
  private readonly avoided = new WeakMap<Client, Map<string, number>>();

  available(c: Client, tick: number, from: number, to: number, item: number): boolean {
    const map = this.avoided.get(c);
    return !map || (map.get(key(from, to, item)) ?? 0) <= tick;
  }

  track(task: ProductionTask, tick: number, from: number, to: number, item: number, count: number, step: ProductionStep | null): ProductionStep | null {
    if (step?.kind === "go") {
      const old = this.walking.get(task);
      const retry = !!old?.retry && old.from === from && old.to === to && old.item === item;
      this.walking.set(task, { from, to, item, count, tick, x: step.x, z: step.z, walk: step, retry });
      return { ...step, pad: false };
    }
    this.walking.delete(task);
    return step;
  }

  /** Approach the edge of the interaction area from the side, then leave this exact leg alone for two minutes. */
  failed(c: Client, task: ProductionTask, tick: number, x: number, z: number) {
    const leg = this.walking.get(task);
    if (!leg) return;
    if (!leg.retry) {
      const a = Math.atan2(z - leg.z, x - leg.x) + Math.PI / 2, d = Math.max(0, leg.walk.reach - 1);
      const walk: Walk = { ...leg.walk, x: leg.x + Math.cos(a) * d, z: leg.z + Math.sin(a) * d, reach: Math.min(1, leg.walk.reach), pad: false };
      this.walking.set(task, { ...leg, tick, x: walk.x, z: walk.z, walk, retry: true });
      return { leg, walk };
    }
    this.walking.delete(task);
    let map = this.avoided.get(c);
    if (!map) this.avoided.set(c, map = new Map());
    for (const [k, until] of map) if (until <= tick) map.delete(k);
    map.set(key(leg.from, leg.to, leg.item), tick + 120 * TICK_RATE);
    return { leg };
  }
}
