// What turrets are heard by (mounts-late.ts finds their shots from their rows; nothing is sent for a sound). The three
// firing nearest the ear play each shot; the rest are one loop where they are, louder the more of them there are. So a
// line of a hundred costs four of the weapon kind's ten voices: three one-shots at once at most, and the loop. A Tek
// turret's bolt, told as a rocket, is a shot of its own cue, ranked with the rest and never in the loop.

import { cueKey } from "../../../shared/sound/cues.ts";
import type { Hear } from "./bodies.ts";
import type { Ear } from "./mixer.ts";
import type { OwnedLoop, SoundProducer } from "./sounds.ts";

const K = { fire: cueKey("mount/fire"), bolt: cueKey("mount/bolt"), battery: cueKey("mount/battery") };

/** The loop's number among the owned loops. */
export const MOUNT_LOOP = 9100000;
/** Mounts whose every shot is heard, nearest the ear first, and the one-shots that may sound at once. */
export const MOUNTS_HEARD = 3;
/** Milliseconds a shot is taken to sound for. */
export const SHOT_SOUNDS_MS = 350;
/** Mounts firing in the loop at which it is at its loudest. */
const BATTERY_FULL = 8;
/** Metres past which a turret is not heard. */
export const MOUNT_HEARD = 260;

/** What the mounts' code hands the sounds each frame. */
export interface MountsHeard {
  /** This frame's shots, and its bolts seen to leave: per shot its mount's ref, x, y, z. */
  readonly shots: number[];
  readonly bolts: number[];
  /** Mounts firing now: per mount its ref, x, y, z. */
  readonly firing: number[];
  /** The owner's id each ref is heard as: its structure's kind. */
  ownerOf(ref: number): string;
  /** Mounts holding on the player this frame, and those of them firing at it (music.ts). */
  readonly threat?: { readonly aimed: number; readonly firing: number };
}

export class MountSounds implements SoundProducer {
  private readonly from: MountsHeard;
  /** When each one-shot sounding ends, in ms of `now`. */
  private readonly ends = new Float64Array(MOUNTS_HEARD);
  /** The refs of the nearest firing mounts this frame. */
  private readonly near = new Float64Array(MOUNTS_HEARD);
  private readonly far = new Float64Array(MOUNTS_HEARD);
  /** The clock in ms; the app's sounds do not give one, so it is the mounts' code's. */
  now = 0;
  /** One-shots and loops asked for since the start, for the tests. */
  played = 0;
  battery = 0;
  /** The loop's owner as last on, kept so the loop that stops is the one that played. */
  private owner = -1;

  constructor(from: MountsHeard) {
    this.from = from;
  }

  get threat(): { readonly aimed: number; readonly firing: number } | undefined {
    return this.from.threat;
  }

  update(ear: Readonly<Ear>, owner: (id: string) => number, hear: Hear, loop: OwnedLoop): void {
    const { shots, bolts, firing } = this.from, near = this.near, far = this.far;
    near.fill(-1);
    far.fill(Infinity);
    let n = 0, bx = 0, by = 0, bz = 0, first = -1;
    for (let i = 0; i < firing.length; i += 4) this.rank(firing, i, ear);
    for (let i = 0; i < bolts.length; i += 4) this.rank(bolts, i, ear);
    for (let i = 0; i < firing.length; i += 4) {
      const ref = firing[i]!;
      if (near.includes(ref) || Math.hypot(firing[i + 1]! - ear.x, firing[i + 2]! - ear.y, firing[i + 3]! - ear.z) > MOUNT_HEARD) continue;
      if (first < 0) first = ref;
      bx += firing[i + 1]!;
      by += firing[i + 2]!;
      bz += firing[i + 3]!;
      n++;
    }
    this.play(shots, K.fire, owner, hear);
    this.play(bolts, K.bolt, owner, hear);
    const on = n > 0;
    if (on) {
      this.battery++;
      this.owner = owner(this.from.ownerOf(first));
    }
    if (this.owner < 0) return;
    loop(MOUNT_LOOP, this.owner, K.battery, on ? bx / n : 0, on ? by / n : 0, on ? bz / n : 0, Math.min(1, 0.35 + (0.65 * n) / BATTERY_FULL), on, false);
  }

  /** Mount `i` of `list` among the MOUNTS_HEARD nearest, by an insertion into a short list. */
  private rank(list: readonly number[], i: number, ear: Readonly<Ear>): void {
    const near = this.near, far = this.far, ref = list[i]!;
    const d = Math.hypot(list[i + 1]! - ear.x, list[i + 2]! - ear.y, list[i + 3]! - ear.z);
    if (d > MOUNT_HEARD || near.includes(ref)) return;
    let k = MOUNTS_HEARD;
    while (k > 0 && d < far[k - 1]!) k--;
    if (k >= MOUNTS_HEARD) return;
    for (let j = MOUNTS_HEARD - 1; j > k; j--) {
      far[j] = far[j - 1]!;
      near[j] = near[j - 1]!;
    }
    far[k] = d;
    near[k] = ref;
  }

  /** The shots of `list` from the nearest mounts, as `key`, while a one-shot is free. */
  private play(list: readonly number[], key: number, owner: (id: string) => number, hear: Hear): void {
    for (let i = 0; i < list.length; i += 4) {
      const ref = list[i]!;
      if (!this.near.includes(ref)) continue;
      let free = -1;
      for (let k = 0; k < MOUNTS_HEARD; k++) if (this.ends[k]! <= this.now) free = k;
      // A shot that finds every one-shot sounding is in the loop's noise.
      if (free < 0) continue;
      this.ends[free] = this.now + SHOT_SOUNDS_MS;
      hear(owner(this.from.ownerOf(ref)), key, -1, list[i + 1]!, list[i + 2]!, list[i + 3]!, 0, 1, false);
      this.played++;
    }
  }
}
