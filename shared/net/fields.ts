// The field feed, S_FIELDS: the rows of the field table a session has not been told as they stand, and which of them its
// body passes. Reliable and in order. A row is its look now and, while a change waits, the look before it, so the
// session's table is the server's to the bit for every tick it is asked about.

import type { BitReader, BitWriter } from "./codec.ts";
import { FIELD_FLAG_BITS, FIELD_HIDDEN } from "../sim/field-flags.ts";
import { FIELD_CHARGING, FIELD_LEAD, FIELD_MOST, FIELD_STEP, FieldStanding, type Fields } from "../sim/fields.ts";

/** Ticks before the message's tick that a settled row's `since` is told as: older ticks are never asked. */
const SINCE_BACK = 1024;
const UNIT = 1 / FIELD_STEP;

/** Starts a feed message at server tick `base`, holding `rows` rows. */
export function writeFieldsHead(w: BitWriter, base: number, rows: number): void {
  w.varint(base);
  w.bits(rows, 8);
}

/** Row `i` as freed: the session forgets it, whether it was taken down or is out of its reach. */
export function writeFieldGone(w: BitWriter, i: number): void {
  w.bits(i, 7);
  w.bool(false);
}

/** One row as the table holds it, or as freed. */
export function writeFieldRow(w: BitWriter, f: Fields, i: number, base: number): void {
  if (f.used[i] === 0) {
    writeFieldGone(w, i);
    return;
  }
  w.bits(i, 7);
  w.bool(true);
  w.bits(f.state[i]!, 2);
  w.bits(f.rule[i]!, 2);
  w.bits(f.flags[i]!, FIELD_FLAG_BITS);
  if (f.state[i] === FIELD_CHARGING && !(f.flags[i]! & FIELD_HIDDEN)) {
    const span = f.device[i]! >= 0 ? f.chargeTicks[i]! : 0;
    w.varint(span);
    if (span) w.varint(Math.max(0, f.chargeUntil[i]! - base));
  }
  w.u8(f.look[i]!);
  w.bits(f.stage[i]!, 4);
  w.svarint(f.owner[i]!);
  w.svarint(Math.round(f.x[i]! * UNIT));
  w.svarint(Math.round(f.y[i]! * UNIT));
  w.svarint(Math.round(f.z[i]! * UNIT));
  const since = f.since[i]! > base - SINCE_BACK ? f.since[i]! : base - SINCE_BACK;
  w.svarint(since - base);
  writeRadius(w, f.r0[i]!, f.r1[i]!, f.t0[i]!, f.t1[i]!, since, f.t1[i]! <= since);
  // While the change waits, the look before it.
  const waits = since > base;
  w.bool(waits);
  if (!waits) return;
  w.bits(f.wasState[i]!, 2);
  w.bits(f.wasRule[i]!, 2);
  w.bits(f.wasFlags[i]!, FIELD_FLAG_BITS);
  w.svarint(f.wasOwner[i]!);
  writeRadius(w, f.wasR0[i]!, f.wasR1[i]!, f.wasT0[i]!, f.wasT1[i]!, since, false);
}

/** `done` says no tick asked of this look is before the ease ends. */
function writeRadius(w: BitWriter, r0: number, r1: number, t0: number, t1: number, since: number, done: boolean): void {
  const still = r0 === r1 || done;
  w.bool(still);
  w.f32(r1);
  if (still) return;
  w.f32(r0);
  w.svarint(t0 - since);
  w.varint(t1 - t0);
}

/** The bits a body passes, after the rows: words up to the highest row set, then the bits before a waiting change. */
export function writeStanding(w: BitWriter, s: FieldStanding | null, base: number): void {
  w.bool(s !== null);
  if (!s) return;
  w.bool(s.safeBuild);
  writeWords(w, s.bits);
  const waits = s.since > base;
  w.bool(waits);
  if (!waits) return;
  w.varint(s.since - base);
  writeWords(w, s.was);
}

function writeWords(w: BitWriter, words: Uint32Array): void {
  let n = words.length;
  while (n > 0 && words[n - 1] === 0) n--;
  w.bits(n, 3);
  for (let k = 0; k < n; k++) w.u32(words[k]!);
}

/**
 * Reads a feed message into the session's table and standing. Returns the message's tick, and the earliest tick a row
 * or the standing changes at (Infinity for none), for a replay of ticks already stepped; -1 for a message that overran.
 */
export function readFields(r: BitReader, f: Fields, s: FieldStanding, out: { changesAt: number }): number {
  const base = r.varint();
  const rows = r.bits(8);
  out.changesAt = Infinity;
  let laid = false;
  for (let k = 0; k < rows && !r.overflow; k++) {
    const i = r.bits(7);
    if (!r.bool()) {
      if (f.used[i] !== 0) {
        f.free(i);
        out.changesAt = Math.min(out.changesAt, base);
      }
      continue;
    }
    if (f.used[i] === 0) {
      f.used[i] = 1;
      f.rows++;
    }
    f.state[i] = r.bits(2);
    f.rule[i] = r.bits(2);
    f.flags[i] = r.bits(FIELD_FLAG_BITS);
    const span = f.state[i] === FIELD_CHARGING && !(f.flags[i]! & FIELD_HIDDEN) ? r.varint() : 0;
    f.chargeTicks[i] = span;
    f.chargeUntil[i] = span ? base + r.varint() : 0;
    f.look[i] = r.u8();
    f.stage[i] = r.bits(4);
    f.owner[i] = r.svarint();
    f.x[i] = r.svarint() * FIELD_STEP;
    f.y[i] = r.svarint() * FIELD_STEP;
    f.z[i] = r.svarint() * FIELD_STEP;
    const since = base + r.svarint();
    f.since[i] = since;
    readRadius(r, since, (r0, r1, t0, t1) => {
      f.r0[i] = r0;
      f.r1[i] = r1;
      f.t0[i] = t0;
      f.t1[i] = t1;
    });
    if (r.bool()) {
      f.wasState[i] = r.bits(2);
      f.wasRule[i] = r.bits(2);
      f.wasFlags[i] = r.bits(FIELD_FLAG_BITS);
      f.wasOwner[i] = r.svarint();
      readRadius(r, since, (r0, r1, t0, t1) => {
        f.wasR0[i] = r0;
        f.wasR1[i] = r1;
        f.wasT0[i] = t0;
        f.wasT1[i] = t1;
      });
      out.changesAt = Math.min(out.changesAt, since);
    } else {
      f.wasState[i] = f.state[i]!;
      f.wasRule[i] = f.rule[i]!;
      f.wasFlags[i] = f.flags[i]!;
      f.wasOwner[i] = f.owner[i]!;
      [f.wasR0[i], f.wasR1[i], f.wasT0[i], f.wasT1[i]] = [f.r0[i]!, f.r1[i]!, f.t0[i]!, f.t1[i]!];
      out.changesAt = Math.min(out.changesAt, base);
    }
    f.rev[i]++;
    laid = true;
  }
  if (r.bool()) {
    s.safeBuild = r.bool();
    readWords(r, s.bits);
    if (r.bool()) {
      s.since = base + r.varint();
      readWords(r, s.was);
      out.changesAt = Math.min(out.changesAt, s.since);
    } else {
      s.was.set(s.bits);
      s.since = 0;
      out.changesAt = Math.min(out.changesAt, base);
    }
  }
  if (r.overflow) return -1;
  if (laid || rows > 0) f.changed();
  return base;
}

function readRadius(r: BitReader, since: number, put: (r0: number, r1: number, t0: number, t1: number) => void): void {
  const still = r.bool();
  const r1 = r.f32();
  if (still) {
    put(r1, r1, since, since);
    return;
  }
  const r0 = r.f32();
  const t0 = since + r.svarint();
  put(r0, r1, t0, t0 + r.varint());
}

function readWords(r: BitReader, into: Uint32Array): void {
  const n = r.bits(3);
  into.fill(0);
  for (let k = 0; k < n && k < into.length; k++) into[k] = r.u32();
}

/** The most rows a message holds. */
export const FIELD_FEED_ROWS = FIELD_MOST;
export { FIELD_LEAD };
