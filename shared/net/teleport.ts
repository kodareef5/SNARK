// A teleport on the wire (S_TELEPORT), to every session that sees either pad. One message is one of four: begin, lock, go
// or cancel. The show is worked out on each client from these and the tick; nothing is sent between them.
//
// Each starts with its op in 2 bits and the teleport's id as a varint.
// - begin: look 2 bits, the tick of the move u32, the charge in ticks varint, the bodies on the pad at begin u8, the pad's radius in
//   metres u8, then each end (from, to) as x, y (the pad's top) and z f32 and yaw u8, then the far pad's name.
// - lock: the bodies that go as a count varint and entity indexes, ascending, each a varint step from the one before.
// - go: the lock's count varint and one bit a body, in the lock's order: set for one that went.
// - cancel: why u8 (TP_WHY_*).

import { utf8Length, fitBytes, type BitReader, type BitWriter } from "./codec.ts";

export const TP_BEGIN = 0;
export const TP_LOCK = 1;
export const TP_GO = 2;
export const TP_CANCEL = 3;

/** A begin's look: the whole show; only the cut (an admin's move); the leaving half alone (cluster travel, whose far end
 * is on another server); the arriving half alone (one come from another server, its `from` unused). */
export const TP_LOOK_PAD = 0;
export const TP_LOOK_PLAIN = 1;
export const TP_LOOK_LEAVE = 2;
export const TP_LOOK_ARRIVE = 3;

/** Ticks before the move that the bodies are locked. */
export const TP_LOCK_TICKS = 18;
/** The most bodies a lock lists. */
export const TP_MOST = 255;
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
export interface TeleportMessage {
  op: number;
  id: number;
  look: number;
  /** The tick of the move. */
  at: number;
  charge: number;
  /** Bodies on the pad at begin, for the HUD. */
  count: number;
  radius: number;
  readonly from: TeleportEnd;
  readonly to: TeleportEnd;
  name: string;
  /** Entity indexes, ascending (lock), and whether each went (go). */
  readonly ids: number[];
  readonly went: boolean[];
  why: number;
}

export function teleportMessage(): TeleportMessage {
  return { op: 0, id: 0, look: 0, at: 0, charge: 0, count: 0, radius: 0, from: { x: 0, y: 0, z: 0, yaw: 0 }, to: { x: 0, y: 0, z: 0, yaw: 0 }, name: "", ids: [], went: [], why: 0 };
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

export function writeTeleportBegin(w: BitWriter, id: number, look: number, at: number, charge: number, count: number, radius: number, from: TeleportEnd, to: TeleportEnd, name: string): void {
  w.bits(TP_BEGIN, 2);
  w.varint(id);
  w.bits(look, 2);
  w.u32(at);
  w.varint(charge);
  w.u8(Math.min(255, count));
  w.u8(Math.min(255, Math.round(radius)));
  writeEnd(w, from);
  writeEnd(w, to);
  w.string(utf8Length(name) > TP_NAME_BYTES ? fitBytes(name, TP_NAME_BYTES) : name);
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
  m.op = r.bits(2);
  m.id = r.varint();
  m.ids.length = 0;
  m.went.length = 0;
  if (m.op === TP_BEGIN) {
    m.look = r.bits(2);
    m.at = r.u32();
    m.charge = r.varint();
    m.count = r.u8();
    m.radius = r.u8();
    readEnd(r, m.from);
    readEnd(r, m.to);
    m.name = r.string(TP_NAME_BYTES);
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
