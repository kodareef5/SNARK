// Each optional collection is an independent saved part. Older servers round-trip unknown parts in record.extra.
// Entries carry stable content names. They never contain runtime indexes or live Inventory references.
import { BitReader, utf8Length } from "../../shared/net/codec.ts";
import { part, type EntityRecord } from "../records.ts";
import { saved, savedId } from "../saved.ts";

// Empty preferences normally allow travel. If we lost a restriction, require
// an explicit reset before auto-start, including after another restart.
const review = part(() => ({ needed: false }));
saved({
  name: "ee_review_preferences",
  has: rec => !!rec.part(review)?.needed,
  write(_rec, w) { w.u8(1); },
  read(rec) { rec.own(review).needed = true; },
});
const prefId = savedId("ee_preferences");
export function preferenceWarning(rec: EntityRecord): string {
  if (rec.extra.has(prefId)) return "Autopilot preferences need a newer server";
  return rec.part(review)?.needed ? "Unreadable autopilot preferences. Use ee reset preferences, then restore your restrictions" : "";
}
export function resetDamagedPreferences(rec: EntityRecord): boolean {
  if (!rec.part(review)?.needed || rec.extra.has(prefId)) return false;
  rec.own(review).needed = false;
  return true;
}

export const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
export const identifier = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9:_-]{1,64}$/.test(s);
export const point = (a: { x: number; z: number }) => !!a && Number.isFinite(a.x) && Number.isFinite(a.z);

/** A bounded list of observations, newest first except where the caller keeps its own order.
 * Reject an addition that would displace another entry. Only a caller who knows the data can evict something. */
export function memory<T>(name: string, bytes: number, limit: number, valid: (row: T) => boolean,
  rebase?: (row: T, delta: number) => void) {
  const rows = part<T[]>(() => []);
  const id = savedId("ee_" + name);
  saved({
    name: "ee_" + name,
    has: rec => !!rec.part(rows)?.length,
    write(rec, w) {
      w.u8(1);
      w.string(JSON.stringify(rec.part(rows)!));
    },
    read(rec, _outer, from) {
      // The outer codec has already bounded this component. A bad inner
      // length must never set the record reader's overflow or refusal flag.
      const r = new BitReader();
      r.reset(from.blob);
      const version = r.u8();
      if (version > 1) {
        rec.extra.set(id, from.blob.slice());
        console.warn(`event=ee_memory pid=${rec.pid} list=${name} reason=version version=${version} action=preserve`);
        return;
      }
      let reason = "format";
      try {
        const text = r.string(bytes);
        if (version === 1 && !r.overflow && r.remainingBits === 0) {
          reason = "json";
          const data: unknown = JSON.parse(text);
          reason = "invalid-list";
          if (Array.isArray(data) && data.length <= limit && data.every(valid)) {
            rec.own(rows).push(...data);
            return;
          }
        }
      } catch {
        // JSON parsing and validators may both reject malformed input.
      }
      if (id === prefId) rec.own(review).needed = true;
      console.warn(`event=ee_memory pid=${rec.pid} list=${name} reason=${reason} action=discard`);
    },
    rebase(rec, delta) {
      if (rebase) for (const row of rec.part(rows) ?? []) rebase(row, delta);
    },
  });
  return {
    bytes, limit,
    list(rec: EntityRecord): readonly T[] { return rec.part(rows) ?? []; },
    replace(rec: EntityRecord, data: readonly T[]): boolean {
      if (rec.extra.has(id) || data.length > limit || !data.every(valid) || utf8Length(JSON.stringify(data)) > bytes) return false;
      rec.own(rows).splice(0, Infinity, ...data);
      return true;
    },
  };
}
