// A teleport on the wire (S_TELEPORT), to every session that sees either pad. One message is one of four: begin, lock, go
// or cancel. The show is worked out on each client from these and the tick; nothing is sent between them.
//
// Each starts with its op in 2 bits and the teleport's id as a varint.
// - begin: look 2 bits, the tick of the move u32, the charge in ticks varint, the bodies on the pad at begin u8, the pad's radius in
//   metres u8, the ends told 2 bits (TP_END_*) and a bit for a name; then each end told (from, to) as x, y (the pad's top)
//   and z f32 and yaw u8, then the far pad's name if there is one. A session is told only the ends it may know.
// - lock: the bodies that go as a count varint and entity indexes, ascending, each a varint step from the one before.
// - go: the lock's count varint and one bit a body, in the lock's order: set for one that went.
// - cancel: why u8 (TP_WHY_*).

import { utf8Length, fitBytes, type BitReader, type BitWriter } from "./codec.ts";
import { TP_BEGIN, TP_CANCEL, TP_GO, TP_LOCK, TP_MOST, readTeleportHead, type TeleportHead } from "./teleport-head.ts";

export { TP_BEGIN, TP_CANCEL, TP_GO, TP_LOCK, TP_MOST, readTeleportHead } from "./teleport-head.ts";

/** A begin's look: the whole show; only the cut (an admin's move); the leaving half alone (cluster travel, whose far end
 * is on another server); the arriving half alone (one come from another server, its `from` unused). */
export const TP_LOOK_PAD = 0;
export const TP_LOOK_PLAIN = 1;
export const TP_LOOK_LEAVE = 2;
export const TP_LOOK_ARRIVE = 3;

/** The ends a begin tells: the pad left, the pad come to. */
export const TP_END_FROM = 1;
export const TP_END_TO = 2;

/** Ticks before the move that the bodies are locked. */
export const TP_LOCK_TICKS = 18;
export const TP_NAME_BYTES = 32;

/** Why a teleport stopped: asked, a pad gone or unpowered, its starter gone, off or hurt, the far side blocked, refused. */
export const TP_WHY_ASKED = 0;
export const TP_WHY_PAD = 1;
export const TP_WHY_LEFT = 2;
export const TP_WHY_HURT = 3;
export const TP_WHY_BLOCKED = 4;
/** The module would no longer let its starter go: a pad made private, a tribe left, a permission taken. */
export const TP_WHY_REFUSED = 5;

/** One end of a teleport: the middle of a pad's top, and its facing in radians. */
export interface TeleportEnd {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** A message as read. Only the fields of its op are meaningful. */
export interface TeleportMessage extends TeleportHead {
  charge: number;
  /** Bodies on the pad at begin, for the HUD. */
  count: number;
  radius: number;
  /** The ends told, TP_END_* bits; an end not told reads as zeros. */
  ends: number;
  readonly from: TeleportEnd;
  readonly to: TeleportEnd;
  name: string;
}

export function teleportMessage(): TeleportMessage {
  return { op: 0, id: 0, look: 0, at: 0, charge: 0, count: 0, radius: 0, ends: TP_END_FROM | TP_END_TO, from: { x: 0, y: 0, z: 0, yaw: 0 }, to: { x: 0, y: 0, z: 0, yaw: 0 }, name: "", ids: [], went: [], why: 0 };
}

const TAU = Math.PI * 2;

function writeEnd(w: BitWriter, e: TeleportEnd): void {
  w.f32(e.x);
  w.f32(e.y);
  w.f32(e.z);
  w.u8(Math.round(((((e.yaw % TAU) + TAU) % TAU) / TAU) * 256) & 255);
}

function readEnd(r: BitReader, e: TeleportEnd): void {
  e.x = r.f32();
  e.y = r.f32();
  e.z = r.f32();
  e.yaw = (r.u8() / 256) * TAU;
}

function noEnd(e: TeleportEnd): void {
  e.x = e.y = e.z = e.yaw = 0;
}

/** A null end is not told, nor a name of "". */
export function writeTeleportBegin(w: BitWriter, id: number, look: number, at: number, charge: number, count: number, radius: number, from: TeleportEnd | null, to: TeleportEnd | null, name: string): void {
  w.bits(TP_BEGIN, 2);
  w.varint(id);
  w.bits(look, 2);
  w.u32(at);
  w.varint(charge);
  w.u8(Math.min(255, count));
  w.u8(Math.min(255, Math.round(radius)));
  w.bits((from ? TP_END_FROM : 0) | (to ? TP_END_TO : 0), 2);
  w.bool(name !== "");
  if (from) writeEnd(w, from);
  if (to) writeEnd(w, to);
  if (name !== "") w.string(utf8Length(name) > TP_NAME_BYTES ? fitBytes(name, TP_NAME_BYTES) : name);
}

/** `ids` ascending entity indexes, at most TP_MOST. */
export function writeTeleportLock(w: BitWriter, id: number, ids: readonly number[]): void {
  w.bits(TP_LOCK, 2);
  w.varint(id);
  const n = Math.min(ids.length, TP_MOST);
  w.varint(n);
  let was = 0;
  for (let i = 0; i < n; i++) {
    w.varint(ids[i]! - was);
    was = ids[i]!;
  }
}

export function writeTeleportGo(w: BitWriter, id: number, went: readonly boolean[]): void {
  w.bits(TP_GO, 2);
  w.varint(id);
  const n = Math.min(went.length, TP_MOST);
  w.varint(n);
  for (let i = 0; i < n; i++) w.bool(went[i]!);
}

export function writeTeleportCancel(w: BitWriter, id: number, why: number): void {
  w.bits(TP_CANCEL, 2);
  w.varint(id);
  w.u8(why);
}

/** Reads one message into `m`. False for one that ran short or broke a cap. */
export function readTeleport(r: BitReader, m: TeleportMessage): boolean {
  if (!readTeleportHead(r, m)) return false;
  if (m.op === TP_BEGIN) {
    m.charge = r.varint();
    m.count = r.u8();
    m.radius = r.u8();
    m.ends = r.bits(2);
    const named = r.bool();
    if (m.ends & TP_END_FROM) readEnd(r, m.from);
    else noEnd(m.from);
    if (m.ends & TP_END_TO) readEnd(r, m.to);
    else noEnd(m.to);
    m.name = named ? r.string(TP_NAME_BYTES) : "";
  }
  return !r.overflow;
}
