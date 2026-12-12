// How a flyer with moves (CreatureGroundActions.soar, shared/sim/soar.ts) is posed: its flight by how it flies, and
// each act by its own clip. The first frame's script must not import this file: creaturePose reaches it through a slot
// it fills as it loads. Every pose is a function of the tick and the state sent, so the server's blows and every
// client's drawing use the same one.
//
// In the air its wing beat is its `fly`, toward its sprint its `fly_fast`, and at rest its `hover`. Coasting it holds
// its `glide`, and sinking to land it flares on its `fall`. Its path lagging its facing in a turn, it holds its `bank`
// to that side; sliding sideways at a hover, its `strafe`. Its body is pitched with its flight path and rolled into its turn.

import type { CreatureAttackDef } from "../content/defs.ts";
import { quatAxis, quatMul } from "../math/quat.ts";
import { PI } from "../math/scalar.ts";
import { MODE_FLYER, MODE_WALK } from "../sim/character.ts";
import { BEAK_HIGH, BEAK_LOW, SOAR_GLIDE, SOAR_SINK } from "../sim/soar.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_RELOAD, ACT_SWING } from "../sim/weapon.ts";
import { blendPose, sampleClip, type Clip, type Pose } from "./clip.ts";
import { FADE, SOARED, beatAt, oneShot, since, smooth, turnBody, type CreatureAnim } from "./creature.ts";
import type { Gait } from "./gait.ts";
import { BANK_STEPS, FLY_SPEED_STEP, PITCH_STEPS, type AnimState } from "./pose.ts";

const DEGREE = PI / 180;
/** Metres a second from which it no longer hovers, and those between which its beat goes from `fly` to `fly_fast`. */
const HOVER_TO = 5;
const FAST_FROM = 12;
const FAST_TO = 16;
/** Its look below level over which a powered descent spreads its wings to the glide. */
const GLIDE_FROM = 5 * DEGREE;
const GLIDE_TO = 25 * DEGREE;
/** The most its body pitches up and down with its look, and rolls into a turn. */
const PITCH_UP = 35 * DEGREE;
const PITCH_DOWN = 50 * DEGREE;
const ROLL_MOST = 32 * DEGREE;
/** A stoop's own pitch: the most its body goes nose down, and what its clip already holds of that. */
const STOOP_DOWN = 75 * DEGREE;
const STOOP_OWN = 15 * DEGREE;
/** Ticks an alighting comes in over from its flare, and a landing from a drop. */
const ALIGHT_FADE = 10;
const DROP_FADE = 4;

function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

/** The shares of each way it flies, into `into`: hovering, flying fast, gliding, and in `diving` sinking. Returns its bank, -1 (left) to 1. */
function shares(a: CreatureAnim, st: AnimState, into: { hover: number; fast: number; gliding: number; diving: number }): number {
  const speed = st.speed * FLY_SPEED_STEP, how = (st.action >> 4) & 3;
  const down = (-st.pitch / PITCH_STEPS) * (PI / 2);
  into.diving = how === SOAR_SINK ? 1 : 0;
  into.hover = (1 - clamp01((speed - 1) / (HOVER_TO - 1))) * (1 - into.diving);
  into.fast = clamp01((speed - FAST_FROM) / (FAST_TO - FAST_FROM));
  into.gliding = how === SOAR_GLIDE ? 1 : smooth((down - GLIDE_FROM) / (GLIDE_TO - GLIDE_FROM));
  // Its path a step off its facing is already most of its bank, as any flyer's is.
  const k = 1 - Math.abs(st.bank) / BANK_STEPS;
  return (st.bank > 0 ? -1 : 1) * (1 - k * k);
}

const now = { hover: 0, fast: 0, gliding: 0, diving: 0 };

/** Lays `clip` at `frame` over `out` by the share `w`. */
function mix(a: CreatureAnim, clip: Clip | null | undefined, frame: number, w: number, out: Pose): void {
  if (!clip || !(w > 0)) return;
  if (w >= 1) return sampleClip(clip, frame, out);
  sampleClip(clip, frame, a.rig.b);
  blendPose(out, out, a.rig.b, w);
}

/** Its flight by the tick into `out`, with no pitch or roll yet. Returns its bank, and leaves its shares in `now`. */
function cruise(a: CreatureAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null): number {
  const rig = a.rig, t = tick + st.seed;
  let bank = shares(a, st, now);
  if (gait !== null && gait.hover >= 0) {
    now.hover = gait.hover;
    now.fast = gait.fast;
    now.gliding = gait.glide;
    now.diving = gait.dive;
    bank = gait.roll;
  }
  const u = beatAt(a, st, tick), beat = a.fly ?? a.hover!;
  sampleClip(beat, u * beat.frames, out);
  mix(a, a.flyFast, t, now.fast, out);
  mix(a, a.hover, u * (a.hover?.frames ?? 0), now.hover, out);
  const spread = (1 - now.hover) * (1 - now.diving);
  mix(a, a.glide, t, now.gliding * spread, out);
  mix(a, a.fall, t, now.diving, out);
  // Left of its travel is a turn to its left at speed, and a slide to its right at a hover.
  const left = bank < 0, share = left ? -bank : bank;
  mix(a, rig.clips.get(left ? "bank_l" : "bank_r"), t, share * spread, out);
  // The slide's clip is two of the hover's beats.
  const two = (tick + st.seed) / (2 * a.beat);
  mix(a, rig.clips.get(left ? "strafe_r" : "strafe_l"), (two - Math.floor(two)) * 90, share * now.hover, out);
  return bank;
}

/**
 * Plays `clip` at `frame` whole over `out`: in from it over FADE frames, or by the share `into` where one is given, and
 * with `left` ticks of its act to go, out into it again.
 */
function play(a: CreatureAnim, clip: Clip, frame: number, out: Pose, left: number, into = -1): void {
  const rig = a.rig, at = Math.min(frame, clip.frames - 1);
  if (left < FADE) blendPose(rig.e, out, out, 0);
  if (into < 0) oneShot(rig, clip, at, out, null);
  else {
    sampleClip(clip, at, rig.f);
    blendPose(out, out, rig.f, into);
  }
  if (left < FADE) blendPose(out, rig.e, out, smooth(left / FADE));
}

/** The clip of a strike on its `side`, or at a `height` it has a clip for. */
function clipOf(a: CreatureAnim, attack: CreatureAttackDef, side: number, height: number): Clip | undefined {
  const h = attack.heights;
  return a.rig.clips.get(h && height === BEAK_HIGH ? h.high : h && height === BEAK_LOW ? h.low : side && attack.alternateClip ? attack.alternateClip : attack.clip);
}

/** The speed that clip plays at. */
function rateOf(attack: CreatureAttackDef, height: number): number {
  return (attack.heights && (height === BEAK_HIGH || height === BEAK_LOW) ? attack.heights.rate : attack.rate) ?? 1;
}

// Additive neck compression, release, jaw and tail. The base layers continue
// to support a rider, even when the player changes gait in the middle of a cast.
const aim = new Float64Array(4);
function cast(a: CreatureAnim, out: Pose, t: number, look: number, side: number): void {
  const rig = a.rig, breath = a.combat!.soar!.breath!;
  const clip = rig.clips.get(breath.element === "fire" && !side ? "breath_fireball" : "breath_" + breath.element);
  if (!clip) return;
  sampleClip(clip, t, rig.f);
  const w = smooth(Math.min(t / breath.release, (breath.ticks - t) / 9));
  for (let b = 0; b < rig.bones; b++) {
    const i = b * 4;
    if (rig.f.rot[i + 3] !== 1) quatMul(out.rot, i, out.rot, i, rig.f.rot, i);
    const n = rig.names[b]!;
    if (n.startsWith("neck_") || n === "head") {
      quatAxis(aim, 0, 1, 0, 0, -w * look * (n === "head" ? .46 : .18));
      quatMul(out.rot, i, aim, 0, out.rot, i);
    }
  }
}

function act(a: CreatureAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null): boolean {
  const c = a.combat!, s = c.soar!, rig = a.rig, kind = st.action & 7, side = (st.action >> 3) & 1, how = (st.action >> 4) & 3;
  const t = kind === 0 ? 0 : since(tick, st.actionStart);
  const alight = rig.clips.get("alight");
  if (st.mode === MODE_FLYER) {
    if (!a.flies) return false;
    if (kind === ACT_EQUIP && a.takeOff) {
      // From where it stands, up into its flight: the clip starts on its idle and ends on its beat.
      sampleClip(a.takeOff, Math.min(t, a.takeOff.frames - 1), out);
      return true;
    }
    const bank = cruise(a, st, tick, out, gait);
    if (kind === ACT_COOL && how === SOAR_SINK && alight) {
      oneShot(rig, alight, Math.min(t, s.alight.touch), out, null, ALIGHT_FADE);
      return true;
    }
    const look = (st.pitch / PITCH_STEPS) * (PI / 2), st2 = s.stoop;
    let pitch = (look > PITCH_UP ? PITCH_UP : look < -PITCH_DOWN ? -PITCH_DOWN : look) * (1 - now.hover) * (1 - now.diving);
    if (kind === ACT_DRAW && s.breath) {
      pitch = look * .32 * (1 - now.hover);
      cast(a, out, t, look - pitch, side);
    } else if (kind === ACT_RELOAD && s.whip) {
      const clip = rig.clips.get(s.whip.clip);
      if (clip) play(a, clip, t, out, s.whip.ticks - t);
    } else if (a.dive && (kind === ACT_HOLD || kind === ACT_COOL)) {
      // The stoop: its wings fold, stay folded while it lasts, and open through the pull-out.
      const held = st2.open - st2.fold, over = t - st2.fold, round = over - Math.floor(over / (2 * held)) * 2 * held;
      const frame = kind === ACT_COOL ? st2.open + t : t <= st2.fold ? t : st2.fold + (round <= held ? round : 2 * held - round);
      const w = kind === ACT_COOL ? smooth((st2.ticks - st2.open - t) / FADE) : smooth(t / FADE);
      sampleClip(a.dive, Math.min(frame, a.dive.frames - 1), rig.f);
      blendPose(out, out, rig.f, w);
      // The clip tips it nose down already: the rest of the way to its look is the body's.
      const down = look < -STOOP_DOWN ? -STOOP_DOWN : look;
      pitch += (Math.min(0, down + STOOP_OWN) - pitch) * w;
    } else if (kind === ACT_SWING && a.attackAir) {
      const from = side ? s.swoop.from : 0;
      // A diving swipe starts twelve frames into the ordinary rake. Ease out of the
      // tucked wing over its wind-up, meeting the exact strike pose on the first hit tick.
      const tuck = side && a.dive && t < s.swoop.lands ? smooth((-look - GLIDE_TO) / GLIDE_TO) : 0;
      if (tuck > 0) {
        mix(a, a.dive, st2.fold, tuck, out);
        play(a, a.attackAir, t + from, out, s.rake.ticks - from - t, 1 - tuck * (1 - smooth(t / s.swoop.lands)));
        pitch += (Math.min(0, Math.max(look, -STOOP_DOWN) + STOOP_OWN) - pitch) * tuck * (1 - smooth(t / s.swoop.lands));
      } else play(a, a.attackAir, t + from, out, s.rake.ticks - from - t);
    }
    turnBody(a, out, pitch, bank * ROLL_MOST * (1 - now.hover) * (1 - now.diving));
    return true;
  }
  if (st.mode !== MODE_WALK) return false;
  if (kind === ACT_SWING && c.primary) {
    const clip = clipOf(a, c.primary, 0, how);
    if (!clip) return false;
    const frame = t * rateOf(c.primary, how), left = c.primary.ticks - t;
    if (st.speed === 0) play(a, clip, frame, out, left);
    else {
      // Walking, it strikes with what is above its legs, in over two ticks and out over three.
      const k = Math.min(1, t / 2, left / 3);
      if (k <= 0) return true;
      sampleClip(clip, Math.min(frame, clip.frames - 1), rig.f);
      for (const b of a.biteBones) blendPose(out, out, rig.f, k, b, b + 1);
    }
    return true;
  }
  if (kind === ACT_RELOAD && c.secondary) {
    const clip = clipOf(a, c.secondary, side, 0);
    if (clip) play(a, clip, t * rateOf(c.secondary, 0), out, c.secondary.ticks - t);
    return !!clip;
  }
  if (kind === ACT_DRAW && s.breath) {
    cast(a, out, t, st.pitch / PITCH_STEPS * PI / 2, side);
    return true;
  }
  if (kind === ACT_DRAW && c.pounce) {
    const clip = rig.clips.get(c.pounce.attack.clip);
    if (clip) play(a, clip, t, out, c.pounce.ticks - t);
    return !!clip;
  }
  if (kind === ACT_COOL && alight) {
    // The end of its landing, from the touchdown. Come down as a drop (1), it comes into it from standing.
    play(a, alight, t, out, s.alight.ticks - t, how === 1 ? smooth((t - s.alight.touch + 1) / DROP_FADE) : 1);
    return true;
  }
  return false;
}

SOARED.pose = { act, shares };
