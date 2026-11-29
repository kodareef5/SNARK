// What a session reads of a teleport (shared/net/teleport.ts) before the show's code has come: enough to cut the bodies a
// lock lists across the tick of their move. The page's first frame holds this file and not that one.

import type { BitReader } from "./codec.ts";

export const TP_BEGIN = 0;
export const TP_LOCK = 1;
export const TP_GO = 2;
export const TP_CANCEL = 3;
/** The most bodies a lock lists. */
export const TP_MOST = 255;

/** A message's first part as read. Only the fields of its op are meaningful. */
export interface TeleportHead {
  op: number;
  id: number;
  look: number;
  /** The tick of the move. */
  at: number;
  /** Entity indexes, ascending (lock), and whether each went (go). */
  readonly ids: number[];
  readonly went: boolean[];
  why: number;
}

export function teleportHead(): TeleportHead {
  return { op: 0, id: 0, look: 0, at: 0, ids: [], went: [], why: 0 };
}

/**
 * Reads the part of a message a session acts on before the show's code has come into `m`: the op and id, a begin's look
 * and tick, a lock's bodies, a go's, a cancel's why. A begin's rest follows, which readTeleport reads. False for one that
 * ran short or broke a cap.
 */
export function readTeleportHead(r: BitReader, m: TeleportHead): boolean {
  m.op = r.bits(2);
  m.id = r.varint();
  m.ids.length = 0;
  m.went.length = 0;
  if (m.op === TP_BEGIN) {
    m.look = r.bits(2);
    m.at = r.u32();
  } else if (m.op === TP_LOCK) {
    const n = r.varint();
    if (n > TP_MOST) return false;
    let at = 0;
    for (let i = 0; i < n && !r.overflow; i++) m.ids.push((at += r.varint()));
  } else if (m.op === TP_GO) {
    const n = r.varint();
    if (n > TP_MOST) return false;
    for (let i = 0; i < n && !r.overflow; i++) m.went.push(r.bool());
  } else m.why = r.u8();
  return !r.overflow;
}
