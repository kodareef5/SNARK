// Keep the selected destination and bill together, even when another item would
// be closer. Resource observations are personal and never grant access.
import { TICK_RATE } from "../../shared/coords.ts";
import type { ServerWorld } from "../world.ts";
import type { EntityRecord, Records } from "../records.ts";
import { atlas, REGION, type Attempt } from "./atlas.ts";

type Spot = { x: number; z: number };
export interface Voyage {
  where: Spot;
  /** Requested goods, primary first. */
  want: [string, number][];
  expected: [string, number][];
  work: number;
  unload: number;
  ref?: number;
}

export function recent(w: ServerWorld, me: EntityRecord, where: Spot, source: string, item: string) {
  const r = atlas.list(me).find(v => v.map === w.mapHash &&
    v.x === Math.floor(where.x / REGION) && v.z === Math.floor(where.z / REGION));
  return r?.attempts?.find(a => a.source === source && a.item === item);
}

/** Leave depleted ground time to replenish. Access failures concern the path or
 * equipment, not the yield. An alternate approach may be available much sooner. */
export function rested(w: ServerWorld, attempt: Attempt | undefined): boolean {
  if (!attempt || !attempt.misses) return true;
  const seconds = attempt.state === "access" ? 90 : 600;
  return w.tick >= attempt.tick + seconds * TICK_RATE * Math.min(3, attempt.misses);
}

export function recordVisit(w: ServerWorld, records: Records, me: EntityRecord, where: Spot, source: string,
  item: string, amount: number, seconds: number, state: Attempt["state"]): void {
  const map = w.mapHash, x = Math.floor(where.x / REGION), z = Math.floor(where.z / REGION);
  const list = atlas.list(me), row = list.find(v => v.map === map && v.x === x && v.z === z);
  const old = recent(w, me, where, source, item);
  // Halve older evidence once a district has been visited repeatedly.
  const scale = old && old.trips >= 8 ? 2 : 1;
  const entry: Attempt = { source, item, tick: w.tick, state, trips: 1 + Math.floor((old?.trips ?? 0) / scale),
    amount: amount + Math.round((old?.amount ?? 0) / scale), seconds: Math.max(1, Math.ceil(seconds)) + Math.round((old?.seconds ?? 0) / scale),
    misses: amount ? 0 : Math.min(8, (old?.misses ?? 0) + 1) };
  const attempts = [entry, ...(row?.attempts ?? []).filter(a => a !== old)].slice(0, 4);
  const rows = [{ map, x, z, attempts, yields: row?.yields ?? [], seen: state === "access" ? row?.seen ?? 0 : w.tick },
    ...list.filter(v => v !== row)].slice(0, atlas.limit);
  while (rows.length && !atlas.replace(me, rows)) rows.pop();
  if (rows.length) records.dirty.add(me.pid);
}
