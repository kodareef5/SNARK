// What a teleport is heard by: nothing is sent for its sounds. Each pad hums as it charges, louder toward the move; the
// lock sounds at both; at the move the near pad whooshes and the far one thumps; a cancel for a blocked far pad is heard
// refused at the near one. At most three voices an end: the hum, and one of the others over it.

import { TP_LOCK_TICKS, TP_LOOK_PAD, TP_LOOK_PLAIN, TP_WHY_BLOCKED, TP_WHY_REFUSED, type TeleportEnd } from "../../../shared/net/teleport.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import type { Hear } from "../sound/bodies.ts";
import type { Ear } from "../sound/mixer.ts";
import type { OwnedLoop, SoundProducer } from "../sound/sounds.ts";
import { ARRIVAL_TICKS, type Show, type Shows } from "./show.ts";

const K = {
  hum: cueKey("teleport/hum"),
  lock: cueKey("teleport/lock"),
  out: cueKey("teleport/out"),
  in: cueKey("teleport/in"),
  refused: cueKey("teleport/refused"),
};

/** Who a teleport's sounds are asked of: the pad, whose own takes play once the build has them, else each cue's fallback. */
export const TELEPORT_OWNER = "core:teleporter_large";
/** The first of the loops' numbers that are the teleports': two a kept teleport, its near hum and its far. */
export const TELEPORT_LOOPS = 60_000_000;

/** What of a teleport has been heard, as bits on the show. */
export const HEARD_LOCK = 1;
export const HEARD_MOVE = 2;
export const HEARD_CANCEL = 4;
export const HEARD_SEEN = 8;
export const HEARD_HUM = 16;
const HEARD_ARRIVAL = 32;

export class TeleportHearing implements SoundProducer {
  private readonly from: { readonly shows: Shows; readonly tick: number };

  constructor(from: { readonly shows: Shows; readonly tick: number }) {
    this.from = from;
  }

  update(_ear: Readonly<Ear>, owner: (id: string) => number, hear: Hear, loop: OwnedLoop): void {
    const list = this.from.shows.list, tick = this.from.tick, who = owner(TELEPORT_OWNER);
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      if (!s.live) {
        if (s.heard & HEARD_HUM) this.hum(s, i, who, loop, 0, false);
        s.heard = 0;
        continue;
      }
      const u = tick - s.at;
      const landing = s.look === TP_LOOK_PAD ? ARRIVAL_TICKS : 0;
      if (!(s.heard & HEARD_SEEN)) {
        // Told of it late: what has passed is not heard now.
        s.heard |= HEARD_SEEN | (u >= -TP_LOCK_TICKS ? HEARD_LOCK : 0) | (u > 2 ? HEARD_MOVE : 0) | (u > landing + 2 ? HEARD_ARRIVAL : 0);
      }
      const charging = s.look !== TP_LOOK_PLAIN && s.cancelAt < 0 && s.charge > 0 && u >= -s.charge && u < 0;
      const q = charging ? (u + s.charge) / s.charge : 0;
      if (charging || s.heard & HEARD_HUM) this.hum(s, i, who, loop, 0.35 + 0.65 * q, charging);
      if (s.cancelAt >= 0) {
        if (!(s.heard & HEARD_CANCEL)) {
          s.heard |= HEARD_CANCEL;
          if ((s.why === TP_WHY_BLOCKED || s.why === TP_WHY_REFUSED) && s.leaves) at(hear, who, K.refused, s.from);
        }
        continue;
      }
      if (!(s.heard & HEARD_LOCK) && u >= -TP_LOCK_TICKS && s.charge > 0 && s.look !== TP_LOOK_PLAIN) {
        s.heard |= HEARD_LOCK;
        if (s.leaves) at(hear, who, K.lock, s.from);
        if (s.arrives) at(hear, who, K.lock, s.to);
      }
      if (!(s.heard & HEARD_MOVE) && u >= 0) {
        s.heard |= HEARD_MOVE;
        // An admin's move is one cue, where the body comes.
        if (s.leaves && s.look !== TP_LOOK_PLAIN) at(hear, who, K.out, s.from);
      }
      if (!(s.heard & HEARD_ARRIVAL) && s.arrives && u >= landing) {
        s.heard |= HEARD_ARRIVAL;
        at(hear, who, K.in, s.to);
      }
    }
  }

  /** Both pads' hums, on at `level` or off. */
  private hum(s: Show, slot: number, who: number, loop: OwnedLoop, level: number, on: boolean): void {
    if (on) s.heard |= HEARD_HUM;
    else s.heard &= ~HEARD_HUM;
    if (s.leaves) loop(TELEPORT_LOOPS + slot * 2, who, K.hum, s.from.x, s.from.y + 1, s.from.z, level, on, false);
    if (s.arrives) loop(TELEPORT_LOOPS + slot * 2 + 1, who, K.hum, s.to.x, s.to.y + 1, s.to.z, level, on, false);
  }
}

function at(hear: Hear, who: number, key: number, e: TeleportEnd): void {
  hear(who, key, -1, e.x, e.y + 1, e.z, 0, 1, false);
}
