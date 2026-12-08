// What a wielded blade's blows are heard by (planning/workstreams/greatsword.md, "Second pass: energy"). Nothing is sent
// for them. Each sound is cued to a tick of its move as that move is drawn (wield-late.ts), so a blow its hit stop holds
// is heard held too, and a body first seen in the middle of a blow is heard from there on.
//
// Every name is in the table below. A cue the catalogue lacks is skipped and counted, and one with no sound made yet
// plays nothing, so this is in place before the sounds are.

import { TICK_RATE } from "../../../shared/coords.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import type { Hear } from "./bodies.ts";
import type { Ear } from "./mixer.ts";
import type { OwnedLoop, SoundProducer } from "./sounds.ts";

/** Who the sounds are asked of. */
export const WIELD_OWNER = "core:greatsword";

/** One sound of a move: its cue, the tick of the move it is heard on, how loud of 1, and the rate it plays at. */
export interface WieldCue {
  readonly cue: string;
  readonly tick: number;
  readonly level?: number;
  readonly rate?: number;
}

/**
 * Each move's sounds by its name (wield-cuts.ts `Cut.move`), then the sounds of a moment: "hit", a blade's blow landing
 * on a body, and "clash", two blades meeting. A new move is a row here.
 */
export const WIELD_CUES: Readonly<Record<string, readonly WieldCue[]>> = {
  // It rears from tick 10, comes down from 40, lands from 42 and is in the ground on 46.
  chop: [
    { cue: "sword/grunt", tick: 30 },
    { cue: "sword/whoosh/heavy", tick: 40 },
    { cue: "sword/energy", tick: 42, rate: 0.85 },
    { cue: "sword/ground", tick: 46 },
  ],
  // Two half turns: the first lands from tick 32, the second from 53.
  spin: [
    { cue: "sword/grunt", tick: 28 },
    { cue: "sword/whoosh/heavy", tick: 30 },
    { cue: "sword/energy", tick: 32 },
    { cue: "sword/whoosh/heavy", tick: 51, level: 0.9 },
    { cue: "sword/energy", tick: 53, rate: 1.06 },
  ],
  hit: [{ cue: "sword/hit/flesh", tick: 0 }],
  clash: [{ cue: "sword/clash", tick: 0 }],
};

/** A blow as it is drawn: who swings, its move, the low byte of the tick it began on, the tick of it drawn, and where its blade is. */
export interface WieldSwing {
  id: number;
  move: string;
  start: number;
  tick: number;
  x: number;
  y: number;
  z: number;
}

/** A moment heard once, by its name in the table, and where. */
export interface WieldMoment {
  move: string;
  x: number;
  y: number;
  z: number;
}

/** What the producer hears from: the blows drawn this frame, and the moments since it last looked, which it takes. */
export interface WieldHeard {
  readonly swings: readonly WieldSwing[];
  readonly moments: WieldMoment[];
}

/** Ticks past which a sound of a blow first seen in its middle is not heard, and ticks ahead a sound is asked for, with its delay. */
const LATE = 2, AHEAD = 1;
/** Frames a body's blow is remembered with none drawn. */
const KEPT = 60;

export class WieldHearing implements SoundProducer {
  /** Sounds asked for, and those skipped for a cue the catalogue lacks, since it was made. */
  asked = 0;
  skipped = 0;
  private readonly from: WieldHeard;
  private readonly cues: Readonly<Record<string, readonly WieldCue[]>>;
  private readonly keys = new Map<string, number>();
  /** Per body: its blow's move and start, the tick its sounds are asked up to, and the frame it was last drawn on. */
  private readonly heard = new Map<number, { move: string; start: number; upTo: number; frame: number }>();
  private frame = 0;

  constructor(from: WieldHeard, cues: Readonly<Record<string, readonly WieldCue[]>> = WIELD_CUES) {
    this.from = from;
    this.cues = cues;
  }

  update(_ear: Readonly<Ear>, owner: (id: string) => number, hear: Hear, _loop: OwnedLoop): void {
    const who = owner(WIELD_OWNER), frame = ++this.frame;
    for (const s of this.from.swings) {
      let h = this.heard.get(s.id);
      if (!h || h.move !== s.move || h.start !== s.start) this.heard.set(s.id, (h = { move: s.move, start: s.start, upTo: s.tick - LATE, frame }));
      h.frame = frame;
      const upTo = s.tick + AHEAD;
      for (const cue of this.cues[s.move] ?? []) {
        if (cue.tick >= h.upTo && cue.tick < upTo) this.play(hear, who, cue, s.id, s.x, s.y, s.z, Math.max(0, cue.tick - s.tick) / TICK_RATE);
      }
      if (upTo > h.upTo) h.upTo = upTo;
    }
    for (const [id, h] of this.heard) if (frame - h.frame > KEPT) this.heard.delete(id);
    for (const m of this.from.moments) for (const cue of this.cues[m.move] ?? []) this.play(hear, who, cue, -1, m.x, m.y, m.z, 0);
    this.from.moments.length = 0;
  }

  /** The key of cue `name`, or -1 where the catalogue has none: looked up once. */
  private key(name: string): number {
    let key = this.keys.get(name);
    if (key === undefined) {
      try {
        key = cueKey(name);
      } catch {
        key = -1;
      }
      this.keys.set(name, key);
    }
    return key;
  }

  private play(hear: Hear, who: number, cue: WieldCue, entity: number, x: number, y: number, z: number, delay: number): void {
    const key = this.key(cue.cue);
    if (key < 0) {
      this.skipped++;
      return;
    }
    this.asked++;
    hear(who, key, entity, x, y, z, 0, cue.level ?? 1, false, delay, cue.rate ?? 1);
  }
}
