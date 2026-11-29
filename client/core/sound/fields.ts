// What fields' shells are heard by (../fields-seen.ts). Nothing is sent for it: the nearest shell hums at its point
// nearest the ear, as an orb does (orb.ts); a strike rings where it struck; and a shell that falls is heard as a far blast.

import { cueKey } from "../../../shared/sound/cues.ts";
import { FIELD_HIDDEN } from "../../../shared/sim/field-flags.ts";
import { FIELD_MOST, FIELD_UP, type Fields } from "../../../shared/sim/fields.ts";
import { STRIKE_FLOATS, type FieldsSeen } from "../fields-seen.ts";
import type { Hear } from "./bodies.ts";

const HUM = cueKey("orb/hum");
const RING = cueKey("impact/glass");
const FALL = cueKey("blast/far");

/** The loop's number: one hum, the nearest shell's. */
export const FIELD_LOOP = 710000;
/** Metres from the shell the hum is heard to, and its level beside it under its sound's own. */
export const HUM_RANGE = 40;
export const HUM_LEVEL = 0.35;
/** Strikes heard a frame at the most, the newest. */
const RINGS = 6;
/** The look that is the orb's faint rim (field-shell.ts LOOK_RIM), whose orb hums for it. */
const LOOK_RIM = 1;

type Loop = (id: number, key: number, x: number, y: number, z: number, level: number, on: boolean) => void;

export class FieldSounds {
  /** The strikes heard so far, of the view's count. */
  private heard = 0;
  /** Which rows stood last frame, of the table heard then. */
  private readonly stood = new Uint8Array(FIELD_MOST);
  private table: Fields | null = null;

  /** One frame, heard from (ex, ey, ez), in the voice of `owner`. A client with no fields hears nothing. */
  update(seen: FieldsSeen | null | undefined, ex: number, ey: number, ez: number, owner: number, hear: Hear, loop: Loop): void {
    const t = seen?.table ?? null;
    if (!seen || !t) {
      loop(FIELD_LOOP, HUM, ex, ey, ez, 0, false);
      if (seen) this.heard = seen.struck;
      return;
    }
    const tick = seen.tick, fresh = t !== this.table;
    this.table = t;
    let best = -1, bestOff = HUM_RANGE, bx = 0, by = 0, bz = 0;
    for (let i = 0; i < FIELD_MOST; i++) {
      const up = t.used[i] !== 0 && t.stateAt(i, tick) === FIELD_UP && (t.flagsAt(i, tick) & FIELD_HIDDEN) === 0 ? 1 : 0;
      const cx = t.x[i]!, cy = t.y[i]!, cz = t.z[i]!, r = t.radiusAt(i, tick);
      const dx = ex - cx, dy = ey - cy, dz = ez - cz, d = Math.hypot(dx, dy, dz);
      // From the centre itself the top is taken.
      const k = d > 0 ? r / d : 0, x = cx + dx * k, y = d > 0 ? cy + dy * k : cy + r, z = cz + dz * k;
      if (!fresh && this.stood[i] === 1 && up === 0 && t.used[i] !== 0) hear(owner, FALL, -1, x, y, z, 0, 1, false);
      this.stood[i] = up;
      if (up === 0 || t.look[i] === LOOK_RIM) continue;
      const off = Math.abs(d - r);
      if (off >= bestOff) continue;
      best = i;
      bestOff = off;
      bx = x;
      by = y;
      bz = z;
    }
    loop(FIELD_LOOP, HUM, bx, by, bz, HUM_LEVEL * Math.min(1, (HUM_RANGE - bestOff) / (HUM_RANGE * 0.25)), best >= 0);
    const s = seen.strikes, ring = s.length / STRIKE_FLOATS;
    for (let n = Math.max(this.heard, seen.struck - RINGS); n < seen.struck; n++) {
      const o = (n % ring) * STRIKE_FLOATS;
      hear(owner, RING, -1, s[o]!, s[o + 1]!, s[o + 2]!, 0, s[o + 5]! > 1 ? 1 : 0.6, false);
    }
    this.heard = seen.struck;
  }
}
