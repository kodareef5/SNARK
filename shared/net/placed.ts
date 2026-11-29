// S_PLACED: what became of a CMD_PLACE, to the session that sent it. The server writes it and the client reads it here.

import type { BitReader, BitWriter } from "./codec.ts";
import { PLACED_CHUNK, PLACED_COUNTS, PLACED_ENTITY, PLACED_METRES, PLACED_NONE, PLACED_SLOTS, PLACED_SMALL, PLACED_STRUCTURE, RESULT_OK } from "./protocol.ts";

/** Pieces one answer may name. */
export const PLACED_MOST = 63;

export interface LimitDetail {
  detail: number;
  a: number;
  b: number;
  /** The small limit's radius in metres. */
  radius?: number;
}

export interface Placed extends LimitDetail {
  seq: number;
  /** Refs of the pieces placed, in order: chunk * 65536 + slot. */
  refs: number[];
  /** RESULT_OK, or why the command stopped. */
  code: number;
  radius: number;
  /** A plan's fill: the place in the plan's order to go on from, and -1 for any other placement. `skipped` are pieces passed over as blocked. */
  next: number;
  skipped: number;
}

export function makePlaced(): Placed {
  return { seq: 0, refs: [], code: RESULT_OK, detail: PLACED_NONE, a: 0, b: 0, radius: 0, next: -1, skipped: 0 };
}

/** After the message's kind. */
export function writePlaced(w: BitWriter, p: Placed): void {
  w.u16(p.seq);
  const n = Math.min(p.refs.length, PLACED_MOST);
  w.bits(n, 6);
  let chunk = -1;
  for (let i = 0; i < n; i++) {
    const at = Math.floor(p.refs[i]! / 65536);
    w.bool(at === chunk);
    if (at !== chunk) w.u16((chunk = at));
    w.u16(p.refs[i]! & 0xffff);
  }
  w.bool(p.code !== RESULT_OK);
  if (p.code !== RESULT_OK) {
    w.u8(p.code);
    writePlacedDetail(w, p);
  }
  w.bool(p.next >= 0);
  if (p.next >= 0) {
    w.varint(p.next);
    w.varint(p.skipped);
  }
}

/** After the message's kind, into `out`. False for one that runs past its end, or names a detail this client does not know. */
export function readPlaced(r: BitReader, out: Placed): boolean {
  out.seq = r.u16();
  const n = r.bits(6);
  out.refs.length = 0;
  let chunk = 0;
  for (let i = 0; i < n && !r.overflow; i++) {
    if (!r.bool()) chunk = r.u16();
    out.refs.push(chunk * 65536 + r.u16());
  }
  [out.code, out.detail, out.a, out.b, out.radius] = [RESULT_OK, PLACED_NONE, 0, 0, 0];
  if (r.bool()) {
    out.code = r.u8();
    if (!readPlacedDetail(r, out)) return false;
  }
  [out.next, out.skipped] = [-1, 0];
  if (r.bool()) {
    out.next = r.varint();
    out.skipped = r.varint();
  }
  return !r.overflow;
}

function hasPair(detail: number): boolean {
  return detail === PLACED_COUNTS || detail === PLACED_METRES || detail === PLACED_SMALL || detail === PLACED_CHUNK || detail === PLACED_SLOTS;
}

export function writePlacedDetail(w: BitWriter, p: LimitDetail): void {
  w.u8(p.detail);
  if (p.detail === PLACED_STRUCTURE) w.u32(p.a);
  else if (p.detail === PLACED_ENTITY) w.varint(p.a);
  else if (hasPair(p.detail)) {
    w.varint(p.a);
    w.varint(p.b);
    if (p.detail === PLACED_SMALL) w.varint(Math.round(p.radius! * 100));
  }
}

export function readPlacedDetail(r: BitReader, out: LimitDetail): boolean {
  out.detail = r.u8();
  out.a = out.b = out.radius = 0;
  if (out.detail === PLACED_STRUCTURE) out.a = r.u32();
  else if (out.detail === PLACED_ENTITY) out.a = r.varint();
  else if (hasPair(out.detail)) {
    out.a = r.varint();
    out.b = r.varint();
    if (out.detail === PLACED_SMALL) out.radius = r.varint() / 100;
  } else if (out.detail !== PLACED_NONE) return false;
  return !r.overflow;
}
