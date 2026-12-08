// A wielder's blows as their effects read them (planning/workstreams/greatsword.md, "Second pass: energy"): a clip, its
// timings, the side the blade starts out on and its lean, and how the blow feels. Today's chop and spin are put into
// that shape here. A later move is one more row, picked by the wield word in `cutOf`.

import { Pose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { layer, type CreatureAnim } from "../../shared/anim/creature.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { leanWeight, sweepTilt, wieldIn, type Lean, type SwordTiming } from "../../shared/anim/wielded.ts";
import type { WieldFacet } from "../../shared/content/creature-combat.ts";
import type { CreatureAttackDef } from "../../shared/content/kinds/species.ts";
import type { HeldLocal } from "../../shared/sim/heavy.ts";
import { ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";

const DEGREE = Math.PI / 180;

/** How a blow feels to its rider. Shakes are shares of the most a view shakes; a kick is radians. */
export interface Feel {
  /** Ticks the drawn clocks hold when the blade first meets a body, once a blow. */
  readonly stop: number;
  /** The view's shake as the blow's window opens, as its blade meets the ground, and more as it meets a body. */
  readonly shakeOpen: number;
  readonly shakeGround: number;
  readonly shakeHit: number;
  /** The view's kick up as the blade lands. */
  readonly kick: number;
  /** The share the view widens by as the window opens, for WIDEN_MS. */
  readonly widen: number;
  /** How hard its sparks are thrown, against a hand's blow (Impacts.melee). */
  readonly weight: number;
}

/** Milliseconds a blow's widening of the view lasts. */
export const WIDEN_MS = 250;
/** A blow that kills holds this many ticks longer. */
export const KILL_STOP = 2;

/** The blow that comes down into the ground, and the one that goes all round. */
const HEAVY: Feel = { stop: 4, shakeOpen: 0, shakeGround: 0.7, shakeHit: 0.3, kick: 0.6 * DEGREE, widen: 0, weight: 3 };
const SWEEP: Feel = { stop: 3, shakeOpen: 0.5, shakeGround: 0, shakeHit: 0.25, kick: 0, widen: 0.05, weight: 2.2 };

/** One blow: what its arc is drawn from, how it feels, and its name in the sound table (sound/wield.ts). */
export interface Cut {
  readonly move: string;
  readonly clip: Clip;
  readonly timing: SwordTiming;
  /** The side the blade is out on as the blow begins: 0 left, 1 right. */
  readonly side: number;
  readonly lean: Lean | null;
  readonly feel: Feel;
}

const cuts = new WeakMap<CreatureAnim, readonly (Cut | null)[]>();

function cutFrom(anim: CreatureAnim, attack: CreatureAttackDef, move: string, feel: Feel): Cut | null {
  const clip = anim.rig.clips.get(attack.clip);
  return clip ? { move, clip, timing: { frames: attack.ticks, hit: [attack.lands, attack.through] }, side: 0, lean: null, feel } : null;
}

/** The blow a wielder of `wield` plays in act `act`, or null for an act that is no blow. */
export function cutOf(anim: CreatureAnim, wield: WieldFacet, act: number): Cut | null {
  if (act !== ACT_SWING && act !== ACT_RELOAD) return null;
  let made = cuts.get(anim);
  if (!made) cuts.set(anim, (made = [cutFrom(anim, wield.def.primary, "chop", HEAVY), cutFrom(anim, wield.def.secondary, "spin", SWEEP)]));
  return made[act === ACT_SWING ? 0 : 1]!;
}

/** Ticks before and after a blow's hit window its path is lit over. */
export const ARC_BEFORE = 3, ARC_AFTER = 3;
/** Ticks between the samples of a baked path. */
export const BAKE_STEP = 0.25;
/** Metres over its wielder's feet under which a blade's tip has met level ground. */
const GROUND = 0.1;
/** Metres a tick a blade's tip moves from which its path is lit in full. */
export const PATH_FAST = 0.6;

/** A blow's blade path, baked once from its clip, in its wielder's own space. */
export interface CutPath {
  /** The tick of the first sample, and how many there are, BAKE_STEP apart. */
  readonly from: number;
  readonly count: number;
  /** Six numbers a sample: the blade's guard, then its tip. */
  readonly points: Float32Array;
  /** Metres the tip has gone by each sample. */
  readonly along: Float32Array;
  /** The tick the tip moves fastest on, the tick it first meets level ground, or -1, and the last tick it is fast on. */
  readonly peak: number;
  readonly ground: number;
  readonly still: number;
}

/**
 * `cut`'s sword at `tick` of its clip in its wielder's own space, into `out` as heldIn lays it out: its grip's centre,
 * then its +X, +Y and +Z. It is posed as the drawing poses a wielder: the clip, the jaw shut on the grip as biteDown
 * shuts it (shared/anim/creature.ts), then the lean. `solved` is left holding that pose.
 */
export function swordAt(anim: CreatureAnim, cut: Cut, held: HeldLocal, tick: number, pose: Pose, solved: Solved, out: Float64Array): void {
  sampleClip(cut.clip, tick, pose);
  const hold = anim.wieldHold;
  if (hold) {
    const rot = (anim.idle ?? hold).rot;
    for (const bone of anim.wieldBones) for (let k = bone * 4; k < bone * 4 + 4; k++) pose.rot[k] = rot[k]!;
    if (anim.idle) layer(pose, hold, 0, anim.wieldBones);
  }
  if (cut.lean) sweepTilt(anim.rig, pose, cut.lean, leanWeight(cut.timing, tick));
  solve(anim.rig, pose, solved);
  wieldIn(solved, held, cut.side, cut.timing.regrip ?? null, tick, out);
}

const paths = new WeakMap<Cut, CutPath>();

/** The path of `cut`'s blade, held as `held` has it and cutting along `blade` of its length. */
export function pathOf(anim: CreatureAnim, cut: Cut, held: HeldLocal, blade: { readonly from: number; readonly to: number }): CutPath {
  let path = paths.get(cut);
  if (path) return path;
  const hit = cut.timing.hit ?? [0, cut.timing.frames - 1];
  const from = Math.max(0, hit[0] - ARC_BEFORE), to = Math.min(cut.timing.frames - 1, hit[1] + ARC_AFTER);
  const count = Math.floor((to - from) / BAKE_STEP) + 1, points = new Float32Array(count * 6), along = new Float32Array(count);
  const pose = new Pose(anim.rig.bones), solved = new Solved(anim.rig.bones), m = new Float64Array(12);
  for (let i = 0; i < count; i++) {
    swordAt(anim, cut, held, from + i * BAKE_STEP, pose, solved, m);
    for (let k = 0; k < 3; k++) {
      points[i * 6 + k] = m[k]! + m[9 + k]! * blade.from;
      points[i * 6 + 3 + k] = m[k]! + m[9 + k]! * blade.to;
    }
  }
  let peak = from, most = 0, ground = -1, still = from;
  for (let i = 1; i < count; i++) {
    const o = i * 6, step = Math.hypot(points[o + 3]! - points[o - 3]!, points[o + 4]! - points[o - 2]!, points[o + 5]! - points[o - 1]!);
    along[i] = along[i - 1]! + step;
    const tick = from + i * BAKE_STEP;
    if (step > most && tick >= hit[0] && tick <= hit[1]) {
      most = step;
      peak = tick;
    }
    if (ground < 0 && tick >= hit[0] && points[o + 4]! <= GROUND && points[o + 4]! < points[o - 2]!) ground = tick;
    if (step >= PATH_FAST * BAKE_STEP) still = tick;
  }
  paths.set(cut, (path = { from, count, points, along, peak, ground, still }));
  return path;
}

/** The guard and then the tip at `tick` of `path`, into `out` from `at`: six numbers, between the two samples nearest. */
export function pathAt(path: CutPath, tick: number, out: Float64Array, at: number): void {
  const f = Math.max(0, Math.min(path.count - 1, (tick - path.from) / BAKE_STEP)), i = Math.min(path.count - 2, Math.floor(f)), k = f - i;
  const p = path.points, o = i * 6;
  for (let j = 0; j < 6; j++) out[at + j] = p[o + j]! + (p[o + 6 + j]! - p[o + j]!) * k;
}

/** Metres the tip has gone by `tick` of `path`. */
export function pathGone(path: CutPath, tick: number): number {
  const f = Math.max(0, Math.min(path.count - 1, (tick - path.from) / BAKE_STEP)), i = Math.min(path.count - 2, Math.floor(f));
  return path.along[i]! + (path.along[i + 1]! - path.along[i]!) * (f - i);
}

/** The last tick `path` has a sample on. */
export const pathEnd = (path: CutPath): number => path.from + (path.count - 1) * BAKE_STEP;

/** Ticks since an act that began on the tick whose low byte is `start`, at `tick`: as the pose counts them. */
export function ticksInto(tick: number, start: number): number {
  const whole = Math.floor(tick), s = ((whole & 255) - start) & 255;
  return s > 250 ? 0 : s + (tick - whole);
}
