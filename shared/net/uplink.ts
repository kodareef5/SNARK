// OWN_UPLINK: the tribe's uplinks and whether the survivor has signal (server/coverage.ts). Sent whole when either changes:
// signal 1 bit, helmet 1 bit (a Tek helmet may use the signal: the module's `uplink.view` lets it), count u8, and per dish
// its id (a record's pid, uint53), x and z f32, reach in metres u16 and state 2 bits.

import type { BitReader, BitWriter } from "./codec.ts";

/** A dish's state: dark, lit under a roof, lit and open but not linked (its module is off), and giving signal. */
export const UPLINK_OFF = 0, UPLINK_BLOCKED = 1, UPLINK_IDLE = 2, UPLINK_LINKED = 3;
/** The most dishes one message lists. */
export const UPLINKS_MOST = 255;

export interface UplinkRow {
  id: number;
  x: number;
  z: number;
  reach: number;
  state: number;
}

export interface UplinkState {
  signal: boolean;
  /** A Tek helmet may use the signal here (UplinkHelmetLink, the dish's ranks). */
  helmet: boolean;
  dishes: UplinkRow[];
}

export function writeUplinks(w: BitWriter, signal: boolean, helmet: boolean, dishes: readonly UplinkRow[]): void {
  w.bool(signal);
  w.bool(helmet);
  const n = Math.min(UPLINKS_MOST, dishes.length);
  w.u8(n);
  for (let i = 0; i < n; i++) {
    const d = dishes[i]!;
    w.uint53(d.id);
    w.f32(d.x);
    w.f32(d.z);
    w.u16(Math.min(65535, Math.max(0, Math.round(d.reach))));
    w.bits(d.state, 2);
  }
}

/** Reads into `out`, or leaves it as it was where the message runs short. */
export function readUplinks(r: BitReader, out: UplinkState): void {
  const signal = r.bool();
  const helmet = r.bool();
  const n = r.u8();
  const dishes: UplinkRow[] = [];
  for (let i = 0; i < n; i++) dishes.push({ id: r.uint53(), x: r.f32(), z: r.f32(), reach: r.u16(), state: r.bits(2) });
  if (r.overflow) return;
  out.signal = signal;
  out.helmet = helmet;
  out.dishes = dishes;
}
