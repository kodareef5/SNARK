// A wielder's moves as their effects read them (planning/workstreams/greatsword.md, "Second pass: slices in play" and
// "sweep, toss and guard in play"): a clip, its timings, the side the blade starts out on, how the move feels, what it
// sounds, and how its arc is drawn. A move is picked by the act and the wield word, as the pose picks it
// (shared/anim/wielded.ts `playing`). With no sweep the second attack is the wield's own, the spin. Every tick here is
// read from a move's timing.

import { Pose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { layer, type CreatureAnim } from "../../shared/anim/creature.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { leanWeight, sweepTilt, wieldIn, type Lean, type SwordTiming } from "../../shared/anim/wielded.ts";
import type { WieldFacet } from "../../shared/content/creature-combat.ts";
import type { WieldMoves } from "../../shared/content/defs.ts";
import type { HeldLocal } from "../../shared/sim/heavy.ts";
import { ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { CUT_JOINED, HEIGHT_HIGH, HEIGHT_LOW, POWER_STEP, wordHeight, wordPerfect, wordSide, wordStep } from "../../shared/sim/wield.ts";
import type { WieldCue } from "./sound/wield.ts";

const DEGREE = Math.PI / 180;

/** How a move feels to its rider. Shakes are shares of the most a view shakes; a kick is radians. */
export interface Feel {
  /** Ticks the drawn clocks hold when the blade first meets a body, once a blow. */
  readonly stop: number;
  /** The view's shake as the blow's window opens, or as it is let go (`release`), as its blade meets the ground, and more as it meets a body. */
  readonly shakeOpen: number;
  readonly shakeGround: number;
  readonly shakeHit: number;
  /** The view's kick as the blade lands: up, and aside the way the blade goes. */
  readonly kick: number;
  readonly aside: number;
  /** The share the view widens by as the window opens, or as it is let go, for WIDEN_MS. */
  readonly widen: number;
  /** Whether the widening and the first shake come on the move's first tick, as it is let go, not as its window opens. */
  readonly release: boolean;
  /** How far the view dips as the jaws catch the sword at the end of its flight. */
  readonly settle: number;
  /** How hard its sparks are thrown, against a hand's blow (Impacts.melee). */
  readonly weight: number;
}

/** Milliseconds a blow's widening of the view lasts. */
export const WIDEN_MS = 250;
/** A blow that kills holds this many ticks longer. */
export const KILL_STOP = 2;

const feel = (more: Partial<Feel>): Feel => ({ stop: 0, shakeOpen: 0, shakeGround: 0, shakeHit: 0.25, kick: 0, aside: 0, widen: 0, release: false, settle: 0, weight: 2.2, ...more });
/** A cut of the string, its last cut, which comes down into the ground, and the spin. */
const SLICE = feel({ stop: 2, kick: 0.4 * DEGREE, aside: 0.5 * DEGREE });
const FINISH = feel({ stop: 4, shakeGround: 0.7, shakeHit: 0.3, kick: 0.6 * DEGREE, weight: 3 });
const SPIN = feel({ stop: 3, shakeOpen: 0.5, widen: 0.05 });
/** The sweep let go wound, let go early, and let go on a glint: each felt as it is let go. */
const SWEEP = feel({ stop: 3, shakeOpen: 0.5, widen: 0.05, release: true });
const QUICK = feel({ stop: 2, shakeOpen: 0.3, widen: 0.03, release: true });
const PERFECT = feel({ stop: 3, shakeOpen: 0.9, shakeHit: 0.35, widen: 0.09, release: true, weight: 3 });
/** The toss: the view settles a little as the jaws take the sword again. A wind-up and a guard are felt by other means. */
const TOSS = feel({ shakeHit: 0, settle: 0.5 * DEGREE });
const STILL = feel({ shakeHit: 0 });

/**
 * How a move's arc is drawn against a cut's (render/sword-arcs.ts): how many times as wide, as long-lived and as bright,
 * how many times the lengths its path is cut into and the cards it may take, whether it has the pale second line a cut
 * chained in time has, whether it is the rim alone, and how much of the tube that faces the eye shows at the least.
 */
export interface ArcStyle {
  readonly wide: number;
  readonly long: number;
  readonly shows: number;
  readonly lengths: number;
  readonly cards: number;
  readonly echo: boolean;
  readonly thin: boolean;
  readonly tube: number;
}

const style = (more: Partial<ArcStyle>): ArcStyle => ({ wide: 1, long: 1, shows: 1, lengths: 1, cards: 1, echo: false, thin: false, tube: 0, ...more });
const CUT_ARC = style({});
/**
 * A sweep's light lasts through most of its turn, so the whole round reads as a ring: in more lengths, for its size. A
 * rider sees the ring from just over its plane, where bands are thin, so its tube always shows.
 */
export const SWEEP_ARC = style({ wide: 1.15, long: 2.2, lengths: 2.5, cards: 2.2, tube: 0.6 });
const QUICK_ARC = style({ wide: 0.8, long: 1.5, shows: 0.75, lengths: 2.5, cards: 1.6, tube: 0.4 });
const PERFECT_ARC = style({ wide: 1.35, long: 2.6, shows: 1.4, lengths: 2.5, cards: 2.5, echo: true, tube: 0.75 });
/** The toss: a thin line where the tip turns over, so the turn reads at its speed. */
const TOSS_ARC = style({ wide: 0.4, long: 0.55, lengths: 1.5, cards: 0.45, thin: true });

/** How well a cut was chained: not in time, in time, and in time as every cut before it was. */
export const TIMED_NOT = 0, TIMED_JOINED = 1, TIMED_PERFECT = 2;

/** One move as its effects read it: what its arc is drawn from, how it feels, and its sounds (sound/wield.ts). */
export interface Cut {
  /** Its name for the sounds and the tests: slice, back, finish, spin, sweep, quick, perfect, toss, wind or guard. */
  readonly move: string;
  readonly clip: Clip;
  readonly timing: SwordTiming;
  /** The side the blade is out on as the move begins: 0 left, 1 right. */
  readonly side: number;
  readonly lean: Lean | null;
  readonly feel: Feel;
  /** The clip its jaw is posed from under the hold: its own, or for a blow that is no move the rest's (SWORD.pose `last`). */
  readonly jaw: Clip;
  /** Whether it comes down into the ground, and whether a perfect one strikes harder (WieldCutDef.perfect). */
  readonly bites: boolean;
  readonly perfects: boolean;
  readonly cues: readonly WieldCue[];
  /** The ticks its path is lit over, with a few before and after (ARC_BEFORE): a blow's, or a toss's flight. Null for no arc. */
  readonly lit: readonly [number, number] | null;
  readonly arc: ArcStyle;
  /** The move whose baked path is this one's: a sweep let go early or on a glint passes where a wound one does. */
  readonly same: Cut | null;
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

/** Ticks after a sweep's blow lands that its blade passes across the front once more, after the turn. */
const ACROSS = 17;

/**
 * The sounds of a sweep by its timing: let go wound, early (`quick`: lighter, and no grunt), or on a glint (`perfect`,
 * which rings as it goes). Each whooshes as it turns and again as it passes across the front.
 */
function sweepCues(t: SwordTiming, quick: boolean, perfect: boolean): WieldCue[] {
  const lands = t.hit?.[0] ?? 0, whoosh = quick ? "sword/whoosh/light" : "sword/whoosh/heavy", level = quick ? 0.6 : 1;
  const cues: WieldCue[] = [
    { cue: whoosh, tick: Math.max(0, lands - 3) }, { cue: "sword/energy", tick: lands, level, rate: perfect ? 0.9 : 1 },
    { cue: whoosh, tick: lands + ACROSS - 1, level: 0.9 * level }, { cue: "sword/energy", tick: lands + ACROSS, level: 0.8 * level, rate: 1.06 },
  ];
  if (!quick) cues.push({ cue: "sword/grunt", tick: 0 });
  if (perfect) cues.push({ cue: "sword/perfect", tick: 0 });
  if (t.regrip) cues.push({ cue: "sword/catch", tick: t.regrip.to, level: 0.45 });
  return cues.sort((a, b) => a.tick - b.tick);
}

/** The tick of a guard on which its blade is set level. */
const GUARD_SET = 3;

/**
 * The ticks of a wind-up's act on which a glint is drawn: each one tick before the rules' own, as a release is seen on
 * the tick after the one drawn (shared/sim/wield-late.ts). A release while one shows is perfect.
 */
export function glintTicks(sweep: NonNullable<WieldMoves["sweep"]>): number[] {
  const full = sweep.wind.timing.frames, loop = sweep.wound.timing, ticks: number[] = [];
  if (!loop.glints) return ticks;
  for (let g = full + loop.glints[0]!; g < sweep.most; g += loop.glintEvery || sweep.most) ticks.push(g - 1);
  return ticks;
}

/** How far through a glint a wind-up drawn `s` ticks into its act is, 0 to 1, or -1 outside one (glintTicks). */
export function glintAt(sweep: NonNullable<WieldMoves["sweep"]>, s: number): number {
  const full = sweep.wind.timing.frames, loop = sweep.wound.timing, first = loop.glints?.[0];
  if (first === undefined || s >= sweep.most - 1) return -1;
  const since = s - (full + first - 1), into = loop.glintEvery ? since % loop.glintEvery : since;
  return since >= 0 && into < sweep.glint ? into / sweep.glint : -1;
}

/**
 * The move a wielder of `wield` plays in act `act` with wield word `word`, as its effects read it, or null for an act
 * that shows nothing. A creature whose wield has no moves shows none.
 */
export function cutOf(anim: CreatureAnim, wield: WieldFacet, act: number, word: number): Cut | null {
  const moves = wield.actions.wield;
  if (!moves || act < ACT_EQUIP || act > ACT_RELOAD) return null;
  let made = cuts.get(anim);
  if (!made) cuts.set(anim, (made = new Map()));
  const key = (act << 6) | word;
  let cut = made.get(key);
  if (cut !== undefined) return cut;
  cut = madeOf(anim, wield, moves, act, word);
  made.set(key, cut);
  return cut;
}

function madeOf(anim: CreatureAnim, wield: WieldFacet, moves: WieldMoves, act: number, word: number): Cut | null {
  const clips = anim.rig.clips, side = wordSide(word), step = wordStep(word), height = wordHeight(word), sweep = moves.sweep;
  const clipOf = (m: { readonly clip: string; readonly alternateClip: string }): Clip | undefined => clips.get(side ? m.alternateClip : m.clip);
  const plain = { lean: null, feel: STILL, bites: false, perfects: false, arc: CUT_ARC, same: null };
  if (act === ACT_SWING) {
    const c = moves.string[step - 1], clip = c && clipOf(c);
    const last = step === moves.string.length && step > 1;
    if (!c || !clip) return null;
    return { ...plain, move: last ? "finish" : step === 1 ? "slice" : "back", clip, timing: c.timing, side, feel: last ? FINISH : SLICE, jaw: clip, bites: last, perfects: (c.perfect ?? 1) > 1, cues: cutCues(c.timing, step === 1, last), lit: c.timing.hit ?? null };
  }
  if (act === ACT_RELOAD && sweep) {
    const clip = clipOf(sweep.cut), t = sweep.cut.timing;
    if (!clip) return null;
    const lean = height === HEIGHT_HIGH ? sweep.lean.high : height === HEIGHT_LOW ? sweep.lean.low : null;
    // One let go early says in its step which tick of the wind-up it was. It passes where a wound one at its height does.
    const quick = step > 0, perfect = !quick && wordPerfect(word);
    const same = quick || perfect ? cutOf(anim, wield, act, word & ~((POWER_STEP << 1) | 32)) : null;
    return { ...plain, move: quick ? "quick" : perfect ? "perfect" : "sweep", clip, timing: t, side, lean, feel: quick ? QUICK : perfect ? PERFECT : SWEEP, jaw: clip, cues: sweepCues(t, quick, perfect), lit: t.hit ?? null, arc: quick ? QUICK_ARC : perfect ? PERFECT_ARC : SWEEP_ARC, same };
  }
  if (act === ACT_RELOAD) {
    // The wield's own second attack: its one clip, begun with the blade out the left, over the rest's jaw.
    const a = wield.actions.secondary, clip = a && clips.get(a.clip), rest = clips.get(moves.rest.clip);
    if (!a || !clip || !rest) return null;
    // Its second half turn lands 21 ticks after its first.
    const cues: WieldCue[] = [
      { cue: "sword/grunt", tick: a.lands - 4 }, { cue: "sword/whoosh/heavy", tick: a.lands - 2 }, { cue: "sword/energy", tick: a.lands },
      { cue: "sword/whoosh/heavy", tick: a.lands + 19, level: 0.9 }, { cue: "sword/energy", tick: a.lands + 21, rate: 1.06 },
    ];
    return { ...plain, move: "spin", clip, timing: { frames: a.ticks, hit: [a.lands, a.through] }, side: 0, feel: SPIN, jaw: rest, cues, lit: [a.lands, a.through] };
  }
  if (act === ACT_EQUIP && moves.toss) {
    const clip = clipOf(moves.toss), t = moves.toss.timing, flight = t.regrip;
    if (!clip || !flight) return null;
    // The flick, and the jaws taking it again: louder than a re-grip's catch.
    const cues: WieldCue[] = [{ cue: "sword/toss", tick: flight.from }, { cue: "sword/catch", tick: flight.to, level: 0.8 }];
    return { ...plain, move: "toss", clip, timing: t, side, feel: TOSS, jaw: clip, cues, lit: [flight.from + 1, flight.to - 1], arc: TOSS_ARC };
  }
  if (act === ACT_DRAW && sweep) {
    const clip = clipOf(sweep.wind);
    if (!clip) return null;
    return { ...plain, move: "wind", clip, timing: sweep.wind.timing, side, jaw: clip, cues: glintTicks(sweep).map((tick) => ({ cue: "sword/glint", tick })), lit: null };
  }
  if (act === ACT_HOLD && moves.guard) {
    const clip = clipOf(moves.guard);
    if (!clip) return null;
    // A guard that took a blow begins its ticks again: it is set already, and the blow is heard by its event.
    return { ...plain, move: "guard", clip, timing: moves.guard.timing, side, jaw: clip, cues: height ? [] : [{ cue: "sword/guard", tick: GUARD_SET }], lit: null };
  }
  return null;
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

/** Ticks before and after a move's lit ticks its path is lit over. */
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
  const own = cut.same ?? cut;
  let path = paths.get(own);
  if (path) return path;
  const hit = own.lit ?? [0, own.timing.frames - 1];
  const from = Math.max(0, hit[0] - ARC_BEFORE), to = Math.min(own.timing.frames - 1, hit[1] + ARC_AFTER);
  const count = Math.floor((to - from) / BAKE_STEP) + 1, points = new Float32Array(count * 6), along = new Float32Array(count);
  const pose = new Pose(anim.rig.bones), solved = new Solved(anim.rig.bones), m = new Float64Array(12);
  let ground = -1, bite = 0;
  for (let i = 0; i < count; i++) {
    const tick = from + i * BAKE_STEP;
    swordAt(anim, own, held, tick, pose, solved, m);
    for (let k = 0; k < 3; k++) {
      points[i * 6 + k] = m[k]! + m[9 + k]! * blade.from;
      points[i * 6 + 3 + k] = m[k]! + m[9 + k]! * blade.to;
    }
    // The cutting edge is the sword's -Y. A cut that comes down bites where the edge first goes under the ground.
    for (let u = 0.3; own.bites && ground < 0 && tick >= hit[0] && u < 0.95; u += 0.1) {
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
  paths.set(own, (path = { from, count, points, along, peak, ground, still, bite }));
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
