// Observation history is personal. A resource's known location is not evidence that a particular trip paid.
import { TICK_RATE } from "../../shared/coords.ts";
import type { EntityRecord, Records } from "../records.ts";
import { moved } from "../saved.ts";
import type { ServerWorld } from "../world.ts";
import { identifier, memory, whole } from "./memory.ts";

export const REGION = 512;
export interface Visit {
  map: number;
  x: number;
  z: number;
  seen: number;
  yields: [string, number, number][];
}
export const atlas = memory<Visit>("atlas", 24576, 160, a => !!a && whole(a.map) && whole(a.x) && whole(a.z) &&
  whole(a.seen) && Array.isArray(a.yields) && a.yields.length <= 8 &&
  a.yields.every(v => Array.isArray(v) && identifier(v[0]) && whole(v[1]) && whole(v[2])),
  (a, d) => { a.seen = moved(a.seen, d); });

export function visited(w: ServerWorld, records: Records, me: EntityRecord, px: number, pz: number,
  reward?: { item: string; amount: number }): void {
  const map = w.mapHash, x = Math.floor(px / REGION), z = Math.floor(pz / REGION);
  const list = atlas.list(me), was = list.find(a => a.map === map && a.x === x && a.z === z);
  if (!reward && was && w.tick - was.seen < 60 * TICK_RATE) return;
  const yields = [...was?.yields ?? []];
  if (reward) {
    const i = yields.findIndex(([item]) => item === reward.item), last = i < 0 ? undefined : yields.splice(i, 1)[0];
    yields.unshift([reward.item, reward.amount + (last?.[1] ?? 0), 1 + (last?.[2] ?? 0)]);
    if (yields.length > 8) yields.pop();
  }
  const rows = [{ map, x, z, yields, seen: w.tick }, ...list.filter(a => a !== was)].slice(0, atlas.limit);
  while (rows.length && !atlas.replace(me, rows)) rows.pop();
  if (rows.length) records.dirty.add(me.pid);
}
