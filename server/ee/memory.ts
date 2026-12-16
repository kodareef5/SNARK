// Each optional collection is an independent saved part. Older servers round-trip unknown parts in record.extra.
// Entries carry stable content names. They never contain runtime indexes or live Inventory references.
import { utf8Length } from "../../shared/net/codec.ts";
import { part, type EntityRecord } from "../records.ts";
import { saved } from "../saved.ts";

export const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
export const identifier = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9:_-]{1,64}$/.test(s);
export const point = (a: { x: number; z: number }) => !!a && Number.isFinite(a.x) && Number.isFinite(a.z);

/** A bounded list of observations, newest first except where the caller keeps its own order.
 * Reject an addition that would displace another entry. Only a caller who knows the data can evict something. */
export function memory<T>(name: string, bytes: number, limit: number, valid: (row: T) => boolean,
  rebase?: (row: T, delta: number) => void) {
  const rows = part<T[]>(() => []);
  saved({
    name: "ee_" + name,
    has: rec => !!rec.part(rows)?.length,
    write(rec, w) {
      w.u8(1);
      w.string(JSON.stringify(rec.part(rows)!));
    },
    read(rec, r, from) {
      if (r.u8() !== 1) { from.refused = true; return; }
      try {
        const data: unknown = JSON.parse(r.string(bytes));
        if (!Array.isArray(data) || data.length > limit || !data.every(valid)) { from.refused = true; return; }
        rec.own(rows).push(...data);
      } catch {
        from.refused = true;
      }
    },
    rebase(rec, delta) {
      if (rebase) for (const row of rec.part(rows) ?? []) rebase(row, delta);
    },
  });
  return {
    bytes, limit,
    list(rec: EntityRecord): readonly T[] { return rec.part(rows) ?? []; },
    replace(rec: EntityRecord, data: readonly T[]): boolean {
      if (data.length > limit || !data.every(valid) || utf8Length(JSON.stringify(data)) > bytes) return false;
      rec.own(rows).splice(0, Infinity, ...data);
      return true;
    },
  };
}
