// Mounts on the wire. S_MOUNTS carries rows of what mounts are doing, sent when one changes and to a session that comes
// near; never a shot. A firing row says when the firing began, and each side finds every shot from it (shared/sim/mount.ts).
//
// S_MOUNTS: the server's tick u32, the fire-rate multiplier u16 in 256ths, a count u8 of rows. A row is the mount's
// structure ref u32 and its state 2 bits (MOUNT_IDLE and the rest). Holding or firing, 1 bit for a target and, if set, its
// handle u32. Firing, the sixteenths of a tick before the message's tick that it began, u16.
//
// OWN_MOUNT: 1 bit for a mount's panel open, and if set the mount's ref u32, its state 2 bits, powered 1 bit, held by the
// limit 1 bit, the rounds in its magazine u32, its ammunition stored varint and its owner switch 1 bit.

import type { BitReader, BitWriter } from "./codec.ts";
import { MOUNT_FIRING, MOUNT_HOLDING } from "../sim/mount.ts";

/** Rows one message holds. */
export const MOUNT_ROWS = 64;
/** The most sixteenths of a tick a firing row says it began before its message: about 136 s. */
export const MOUNT_SINCE_MOST = 65535;

/** A message's head as read. */
export const mountsHead = { tick: 0, rate: 256, count: 0 };
/** A row as read: target 0 for none told. */
export const mountRow = { ref: 0, state: 0, target: 0, since: 0 };

export function writeMountsHead(w: BitWriter, tick: number, rate: number, count: number): void {
  w.u32(tick >>> 0);
  w.u16(rate);
  w.u8(count);
}

export function readMountsHead(r: BitReader): void {
  mountsHead.tick = r.u32();
  mountsHead.rate = r.u16();
  mountsHead.count = r.u8();
}

/** One row. `target` is a handle, 0 for none; `since` is used only while firing. */
export function writeMountRow(w: BitWriter, ref: number, state: number, target: number, since: number): void {
  w.u32(ref >>> 0);
  w.bits(state, 2);
  if (state !== MOUNT_HOLDING && state !== MOUNT_FIRING) return;
  w.bool(target !== 0);
  if (target !== 0) w.u32(target >>> 0);
  if (state === MOUNT_FIRING) w.u16(Math.max(0, Math.min(MOUNT_SINCE_MOST, since)));
}

export function readMountRow(r: BitReader): void {
  mountRow.ref = r.u32();
  mountRow.state = r.bits(2);
  mountRow.target = 0;
  mountRow.since = 0;
  if (mountRow.state !== MOUNT_HOLDING && mountRow.state !== MOUNT_FIRING) return;
  if (r.bool()) mountRow.target = r.u32();
  if (mountRow.state === MOUNT_FIRING) mountRow.since = r.u16();
}

/** The open mount as read: `open` false for none. */
export const ownMount = { open: false, ref: 0, state: 0, powered: false, limited: false, magazine: 0, stored: 0, enabled: true, range: 1 };

export function writeOwnMount(w: BitWriter, open: boolean, ref = 0, state = 0, powered = false, limited = false, magazine = 0, stored = 0, enabled = true, range = 1): void {
  w.bool(open);
  if (!open) return;
  w.u32(ref >>> 0);
  w.bits(state, 2);
  w.bool(powered);
  w.bool(limited);
  w.u32(magazine >>> 0);
  w.varint(stored);
  w.bool(enabled);
  w.bits(range, 2);
}

export function readOwnMount(r: BitReader): void {
  ownMount.open = r.bool();
  if (!ownMount.open) return;
  ownMount.ref = r.u32();
  ownMount.state = r.bits(2);
  ownMount.powered = r.bool();
  ownMount.limited = r.bool();
  ownMount.magazine = r.u32();
  ownMount.stored = r.varint();
  ownMount.enabled = r.bool();
  ownMount.range = r.bits(2);
}
