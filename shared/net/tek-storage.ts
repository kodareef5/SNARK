import type { BitReader, BitWriter } from "./codec.ts";

export const TEK_STORAGE_LIMIT = 32;

export interface TekStorageSummary {
  readonly kind: number;
  readonly slots: number;
  readonly used: number;
  readonly kinds: number;
  /** Only a dedicated store names its resource and unit count. */
  readonly item: number;
  readonly total: number;
}

export function writeTekStorage(w: BitWriter, removed: readonly number[], changed: ReadonlyMap<number, TekStorageSummary>): void {
  w.u8(removed.length);
  for (const ref of removed) w.u32(ref);
  w.u8(changed.size);
  for (const [ref, row] of changed) {
    w.u32(ref);
    w.u16(row.kind);
    w.u16(row.slots);
    w.u16(row.used);
    w.u16(row.kinds);
    w.u16(row.item);
    if (row.item) w.u32(row.total);
  }
}

/** Apply one reliable delta atomically, including the withdrawal of private readings. */
export function readTekStorage(r: BitReader, previous: ReadonlyMap<number, TekStorageSummary>): Map<number, TekStorageSummary> | null {
  const removed = r.u8();
  if (removed > TEK_STORAGE_LIMIT) return null;
  const next = new Map(previous);
  for (let i = 0; i < removed; i++) next.delete(r.u32());
  const changed = r.u8();
  if (changed > TEK_STORAGE_LIMIT) return null;
  for (let i = 0; i < changed; i++) {
    const ref = r.u32(), kind = r.u16(), slots = r.u16(), used = r.u16(), kinds = r.u16(), item = r.u16();
    const total = item ? r.u32() : 0;
    if (!kind || !slots || used > slots || kinds > used || !!used !== !!kinds || (item && (kinds !== 1 || total < used))) return null;
    next.set(ref, { kind, slots, used, kinds, item, total });
  }
  return r.overflow || next.size > TEK_STORAGE_LIMIT ? null : next;
}
