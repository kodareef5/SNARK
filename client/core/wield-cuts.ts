// A wielder's blows as their effects read them (planning/workstreams/greatsword.md, "Second pass: slices in play"): a
// clip, its timings, the side the blade starts out on, how the blow feels and what it sounds. A cut of the string is
// picked by the wield word, as the pose picks it (shared/anim/wielded.ts `playing`). With no sweep the second attack is
// the wield's own, the spin. Every tick here is read from a move's timing.

import { Pose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { layer, type CreatureAnim } from "../../shared/anim/creature.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { leanWeight, sweepTilt, wieldIn, type Lean, type SwordTiming } from "../../shared/anim/wielded.ts";
import type { WieldFacet } from "../../shared/content/creature-combat.ts";
import type { HeldLocal } from "../../shared/sim/heavy.ts";
import { ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { CUT_JOINED, wordHeight, wordPerfect, wordSide, wordStep } from "../../shared/sim/wield.ts";
import type { WieldCue } from "./sound/wield.ts";

const DEGREE = Math.PI / 180;

/** How a blow feels to its rider. Shakes are shares of the most a view shakes; a kick is radians. */
export interface Feel {
  /** Ticks the drawn clocks hold when the blade first meets a body, once a blow. */
  readonly stop: number;
  /** The view's shake as the blow's window opens, as its blade meets the ground, and more as it meets a body. */
  readonly shakeOpen: number;
  readonly shakeGround: number;
  readonly shakeHit: number;
  /** The view's kick as the blade lands: up, and aside the way the blade goes. */
  readonly kick: number;
  readonly aside: number;
  /** The share the view widens by as the window opens, for WIDEN_MS. */
  readonly widen: number;
  /** How hard its sparks are thrown, against a hand's blow (Impacts.melee). */
  readonly weight: number;
}

/** Milliseconds a blow's widening of the view lasts. */
export const WIDEN_MS = 250;
/** A blow that kills holds this many ticks longer. */
export const KILL_STOP = 2;

/** A cut of the string, its last cut, which comes down into the ground, and the blow that goes all round. */
const SLICE: Feel = { stop: 2, shakeOpen: 0, shakeGround: 0, shakeHit: 0.25, kick: 0.4 * DEGREE, aside: 0.5 * DEGREE, widen: 0, weight: 2.2 };
const FINISH: Feel = { stop: 4, shakeOpen: 0, shakeGround: 0.7, shakeHit: 0.3, kick: 0.6 * DEGREE, aside: 0, widen: 0, weight: 3 };
const SWEEP: Feel = { stop: 3, shakeOpen: 0.5, shakeGround: 0, shakeHit: 0.25, kick: 0, aside: 0, widen: 0.05, weight: 2.2 };

/** How well a cut was chained: not in time, in time, and in time as every cut before it was. */
export const TIMED_NOT = 0, TIMED_JOINED = 1, TIMED_PERFECT = 2;

/** One blow: what its arc is drawn from, how it feels, and its sounds (sound/wield.ts). */
export interface Cut {
  readonly move: string;
  readonly clip: Clip;
  readonly timing: SwordTiming;
  /** The side the blade is out on as the blow begins: 0 left, 1 right. */
  readonly side: number;
  readonly lean: Lean | null;
  readonly feel: Feel;
  /** The clip its jaw is posed from under the hold: its own, or for a blow that is no move the rest's (SWORD.pose `last`). */
  readonly jaw: Clip;
  /** Whether it comes down into the ground, and whether a perfect one strikes harder (WieldCutDef.perfect). */
  readonly bites: boolean;
  readonly perfects: boolean;
  readonly cues: readonly WieldCue[];
}

const cuts = new WeakMap<CreatureAnim, Map<number, Cut | null>>();

/** Ticks before its blow a cut's grunt and its whoosh are heard, and a last cut's grunt, which rears first. */
const GRUNT = 5, GRUNT_LAST = 10, WHOOSH = 2;

/** The sounds of a cut of the string by its timing: `last` for the cut that ends it, `first` for the one that begins it. */
function cutCues(t: SwordTiming, first: boolean, last: boolean): WieldCue[] {
  const lands = t.hit?.[0] ?? 0, cues: WieldCue[] = [];
  // A cut chained in time rings as it starts, and a perfect one with a ring of its own.
  cues.push({ cue: "sword/glint", tick: 0, level: 0.7, rate: 1.3, timed: TIMED_JOINED }, { cue: "sword/perfect", tick: 0, timed: TIMED_PERFECT });
  if (first || last) cues.push({ cue: "sword/grunt", tick: Math.max(0, lands - (last ? GRUNT_LAST : GRUNT)) });
  for (const tick of t.glints ?? []) cues.push({ cue: "sword/glint", tick });
  cues.push({ cue: last ? "sword/whoosh/heavy" : "sword/whoosh/light", tick: Math.max(0, lands - WHOOSH) });
  cues.push({ cue: "sword/energy", tick: lands, ...(last ? { rate: 0.85 } : {}) });
  if (t.regrip) cues.push({ cue: "sword/catch", tick: t.regrip.to, level: 0.45 });
  return cues.sort((a, b) => a.tick - b.tick);
}

/**
 * The blow a wielder of `wield` plays in act `act` with wield word `word`, or null for an act that is no blow. A
 * creature whose wield has no moves shows none.
 */
export function cutOf(anim: CreatureAnim, wield: WieldFacet, act: number, word: number): Cut | null {
  const moves = wield.actions.wield;
  if (!moves || (act !== ACT_SWING && act !== ACT_RELOAD)) return null;
  const step = act === ACT_SWING ? wordStep(word) : 0, side = act === ACT_SWING ? wordSide(word) : 0, key = step * 2 + side;
  let made = cuts.get(anim);
  if (!made) cuts.set(anim, (made = new Map()));
  let cut = made.get(key);
  if (cut !== undefined) return cut;
  cut = null;
  const clips = anim.rig.clips;
  if (act === ACT_SWING) {
    const c = moves.string[step - 1], clip = c ? clips.get(side ? c.alternateClip : c.clip) : undefined;
    const last = step === moves.string.length && step > 1;
    if (c && clip) cut = { move: last ? "finish" : step === 1 ? "slice" : "back", clip, timing: c.timing, side, lean: null, feel: last ? FINISH : SLICE, jaw: clip, bites: last, perfects: (c.perfect ?? 1) > 1, cues: cutCues(c.timing, step === 1, last) };
  } else if (!moves.sweep) {
    // The wield's own second attack: its one clip, begun with the blade out the left, over the rest's jaw.
    const a = wield.def.secondary, clip = clips.get(a.clip), rest = clips.get(moves.rest.clip);
    if (clip && rest) {
      // Its second half turn lands 21 ticks after its first.
      const cues: WieldCue[] = [
        { cue: "sword/grunt", tick: a.lands - 4 }, { cue: "sword/whoosh/heavy", tick: a.lands - 2 }, { cue: "sword/energy", tick: a.lands },
        { cue: "sword/whoosh/heavy", tick: a.lands + 19, level: 0.9 }, { cue: "sword/energy", tick: a.lands + 21, rate: 1.06 },
      ];
      cut = { move: "spin", clip, timing: { frames: a.ticks, hit: [a.lands, a.through] }, side: 0, lean: null, feel: SWEEP, jaw: rest, bites: false, perfects: false, cues };
    }
  }
  made.set(key, cut);
  return cut;
}

/**
 * How well `cut`, played in act `act` with wield word `word`, was chained (TIMED_). Only a cut of the string that began
 * on the join tick of the cut before is timed. It is perfect where the word says so and a perfect chain makes that cut
 * strike harder: the cut before the last is perfect whenever it is timed, and is not told apart for it.
 */
export function timedOf(cut: Cut, act: number, word: number): number {
  // A cut asked to give way keeps what was asked in the height bits too (POWER_GIVES).
  if (act !== ACT_SWING || (wordHeight(word) & CUT_JOINED) === 0) return TIMED_NOT;
  return cut.perfects && wordPerfect(word) ? TIMED_PERFECT : TIMED_JOINED;
}

/** Ticks before and after a blow's hit window its path is lit over. */
export const ARC_BEFORE = 3, ARC_AFTER = 3;
/** Ticks between the samples of a baked path. */
export const BAKE_STEP = 0.25;
/** Metres under its wielder's feet the blade's edge is when it has bitten level ground. */
const BITTEN = 0.1;
/** Metres the cutting edge stands out from the sword's middle line. */
export const EDGE = 0.9;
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
  /** The tick the tip moves fastest on, the tick its edge first bites level ground, or -1, and the last tick it is fast on. */
  readonly peak: number;
  readonly ground: number;
  readonly still: number;
  /** Where along the sword's length, in metres from its grip, the edge is deepest in the ground on that tick. */
  readonly bite: number;
}

const jawed = new WeakMap<Clip, Pose>();

/**
 * `cut`'s sword at `tick` of its clip in its wielder's own space, into `out` as heldIn lays it out: its grip's centre,
 * then its +X, +Y and +Z. It is posed as the drawing poses a wielder with moves: the clip, the jaw its hold is added
 * to, the hold, then the lean. `solved` is left holding that pose.
 */
export function swordAt(anim: CreatureAnim, cut: Cut, held: HeldLocal, tick: number, pose: Pose, solved: Solved, out: Float64Array): void {
  sampleClip(cut.clip, tick, pose);
  const hold = anim.wieldHold;
  if (hold) {
    if (cut.jaw !== cut.clip) {
      let from = jawed.get(cut.jaw);
      if (!from) jawed.set(cut.jaw, (from = new Pose(anim.rig.bones)));
      sampleClip(cut.jaw, tick, from);
      for (const bone of anim.wieldBones) for (let k = bone * 4; k < bone * 4 + 4; k++) pose.rot[k] = from.rot[k]!;
    }
    layer(pose, hold, 0, anim.wieldBones);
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
  let ground = -1, bite = 0;
  for (let i = 0; i < count; i++) {
    const tick = from + i * BAKE_STEP;
    swordAt(anim, cut, held, tick, pose, solved, m);
    for (let k = 0; k < 3; k++) {
      points[i * 6 + k] = m[k]! + m[9 + k]! * blade.from;
      points[i * 6 + 3 + k] = m[k]! + m[9 + k]! * blade.to;
    }
    // The cutting edge is the sword's -Y. A cut that comes down bites where the edge first goes under the ground.
    for (let u = 0.3; cut.bites && ground < 0 && tick >= hit[0] && u < 0.95; u += 0.1) {
      const d = blade.from + (blade.to - blade.from) * u;
      if (m[1]! + m[10]! * d - m[7]! * EDGE > -BITTEN) continue;
      ground = tick;
      bite = d;
    }
  }
  let peak = from, most = 0, still = from;
  for (let i = 1; i < count; i++) {
    const o = i * 6, step = Math.hypot(points[o + 3]! - points[o - 3]!, points[o + 4]! - points[o - 2]!, points[o + 5]! - points[o - 1]!);
    along[i] = along[i - 1]! + step;
    const tick = from + i * BAKE_STEP;
    if (step > most && tick >= hit[0] && tick <= hit[1]) {
      most = step;
      peak = tick;
    }
    if (step >= PATH_FAST * BAKE_STEP) still = tick;
  }
  paths.set(cut, (path = { from, count, points, along, peak, ground, still, bite }));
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
