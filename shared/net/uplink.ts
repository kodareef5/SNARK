// OWN_UPLINK: the tribe's uplinks and whether the survivor has signal (server/coverage.ts). Sent whole when either changes:
// signal 1 bit, helmet 1 bit (a Tek helmet may use the signal: the module's `uplink.view` lets it), shown 1 bit (signal or
// a dish listed links: the HUD's mark shows), ion 1 bit (the module's `uplink.ion` lets the survivor fire through the
// dish serving them), count u8, and per dish its id (a record's pid, uint53), x and z f32, reach in metres u16, state 2
// bits, ion charges in its slots u8 and the tick it may fire again u32. The first frame reads the first three bits alone
// (client/core/uplink-load.ts).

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
  /** Ion charges in its slots, and the tick it may fire again (0 for now). */
  charges: number;
  ready: number;
}

export interface UplinkState {
  signal: boolean;
  /** A Tek helmet may use the signal here (UplinkHelmetLink, the dish's ranks). */
  helmet: boolean;
  /** The ion cannon answers the survivor here (UplinkIonCannonEnabled, Uplink.ion, the dish's rank to fire). */
  ion: boolean;
  dishes: UplinkRow[];
}

export function writeUplinks(w: BitWriter, signal: boolean, helmet: boolean, ion: boolean, dishes: readonly UplinkRow[]): void {
  w.bool(signal);
  w.bool(helmet);
  const n = Math.min(UPLINKS_MOST, dishes.length);
  w.bool(signal || dishes.slice(0, n).some((d) => d.state === UPLINK_LINKED));
  w.bool(ion);
  w.u8(n);
  for (let i = 0; i < n; i++) {
    const d = dishes[i]!;
    w.uint53(d.id);
    w.f32(d.x);
    w.f32(d.z);
    w.u16(Math.min(65535, Math.max(0, Math.round(d.reach))));
    w.bits(d.state, 2);
    w.u8(Math.min(255, Math.max(0, d.charges)));
    w.u32(d.ready);
  }
}

/** Reads into `out`, or leaves it as it was where the message runs short. */
export function readUplinks(r: BitReader, out: UplinkState): void {
  const signal = r.bool();
  const helmet = r.bool();
  r.bool();
  const ion = r.bool();
  const n = r.u8();
  const dishes: UplinkRow[] = [];
  for (let i = 0; i < n; i++) dishes.push({ id: r.uint53(), x: r.f32(), z: r.f32(), reach: r.u16(), state: r.bits(2), charges: r.u8(), ready: r.u32() });
  if (r.overflow) return;
  out.signal = signal;
  out.helmet = helmet;
  out.ion = ion;
  out.dishes = dishes;
}
