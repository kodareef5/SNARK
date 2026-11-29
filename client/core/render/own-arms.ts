// The viewer's own arms in first person. Its body is the body everyone sees, pushed back from the eye, so a blow posed
// for the body would land where the push-back and the stance happen to leave it. Here the wrists of a blow, a carried
// tool or a soul ball go where the move says they are seen (a key's `eye` in shared/anim/strikes.ts), whatever the pitch
// or stance.
// Only what this client draws of itself: the server and every other client keep the shared pose.

import { toward } from "../../../shared/anim/ik.ts";
import { reach } from "../../../shared/anim/limb-pose.ts";
import { PoseBuilder } from "../../../shared/anim/pose-builder.ts";
import { blendPose, type Pose } from "../../../shared/anim/clip.ts";
import { B_FINGERS_L, B_FINGERS_R, B_FINGERTIPS_L, B_FINGERTIPS_R, B_HAND_L, B_HAND_R, B_LOWER_ARM_L, B_LOWER_ARM_R, B_PROP_L, B_PROP_R, B_SHOULDER_L, B_SHOULDER_R, B_UPPER_ARM_L, B_UPPER_ARM_R, B_UPPER_LEG_L, HUMAN } from "../../../shared/anim/human.ts";
import { WIND_TICKS, actElapsed, castShare, castTick, holdsBall, smooth, swingShare, type AnimState } from "../../../shared/anim/pose.ts";
import { BALL_CARRY_MOVE, BALL_CAST_MOVE, CARRY_MOVE, SAMPLE, S_AT, S_BEND, S_CURL, S_EYE, S_JOIN, S_LEFT, S_POLE, S_RIGHT, S_ROLL, gripRotation, poseArm, sampleMove, strikeMove, type EyeFrame, type Move } from "../../../shared/anim/strikes.ts";
import { JACK_HAUL, jackSettleFrom, jackSettleShare, reactAge, reactFrames, seatMoveOf } from "../../../shared/anim/reactions.ts";
import { seatEyeKeys } from "../../../shared/anim/seat-eye.ts";
import { seatMovePhase } from "../../../shared/anim/seat-move.ts";
import { quatAxis, quatMul, quatNormalize, quatRotate, quatUnrotate } from "../../../shared/math/quat.ts";
import type { Camera } from "./camera.ts";
import { JET_FIST, MODE_WALK } from "../../../shared/sim/character.ts";
import { ACT_EQUIP, ACT_SWING, EQUIP_TICKS, HOLD_HANDS, HOLD_TOOL, SWING_TICKS } from "../../../shared/sim/weapon.ts";

/** Metres a carried hand rides up and down, and side to side, with a full stride; and the speed it rides that far at. */
const RIDE_UP = 0.012;
const RIDE_SIDE = 0.007;
const RIDE_SPEED = 4;

const builder = new PoseBuilder();
const sample = new Float64Array(SAMPLE);
const eye: EyeFrame = { y: 0, ahead: 0, sin: 0, cos: 1, left: 0, up: 0, width: 1, height: 1 };
const palm = new Float64Array(4), shoulderShift = new Float64Array(3);
const seatSample = new Float64Array(SAMPLE);
const wrist = new Float64Array(3), screen = new Float32Array(3);

/** The eye keys travel with the camera while the shoulders travel with the car. Origin is camera-relative. */
export function ownSeatArms(pose: Pose, word: number, tick: number, side: number, openTicks: number, cam: Camera,
  rotation: Float64Array, origin: Float64Array, rest = HUMAN.rest, openAngle = -side): boolean {
  const move = seatEyeKeys(word, tick, openTicks, seatSample);
  if (!move) return false;
  const age = reactAge(word, tick), frames = reactFrames(word), haul = seatMoveOf(word) === JACK_HAUL;
  const from = jackSettleFrom(word);
  const share = from >= 0 ? smooth((21 - from) / 4) * (1 - jackSettleShare(word, tick)) : haul ? smooth((frames - 1 - age) / 4) : frames ? smooth(age / 3) : 1;
  if (share <= 0) return false;
  const aperture = Math.tan(cam.fovY / 2) / Math.tan(35 * Math.PI / 180);
  const width = Math.min(1, aperture * cam.aspect / (16 / 9)), height = Math.min(1, aperture);
  const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw), sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
  const b = builder.from(pose, rest);
  for (const which of [-1, 1] as const) {
    const at = which < 0 ? S_RIGHT : S_LEFT, key = which * side < 0 ? S_RIGHT : S_LEFT;
    const left = side * seatSample[key + S_EYE]! * width, up = seatSample[key + S_EYE + 1]! * height, ahead = seatSample[key + S_EYE + 2]!;
    const z = cp * ahead - sp * up;
    quatUnrotate(rotation, 0, cy * left + sy * z - origin[0]!, sp * ahead + cp * up - origin[1]!,
      cy * z - sy * left - origin[2]!, sample, at + S_AT);
    // A grip inside the view stays on the handle or driver as the head moves.
    const touch = seatSample[S_JOIN]! * (which === side || haul || !frames ? 1 : smooth((age / (frames - 1) - .54) / .28));
    if (touch > 0) {
      const hand = b.joint(which > 0 ? B_HAND_L : B_HAND_R);
      quatRotate(rotation, 0, hand[0], hand[1], hand[2], wrist, 0);
      if (cam.project(cam.x + origin[0]! + wrist[0]!, cam.y + origin[1]! + wrist[1]!, cam.z + origin[2]! + wrist[2]!, screen)) {
        const edge = Math.max(Math.abs(screen[0]! - .5), Math.abs(screen[1]! - .5));
        const weight = touch * smooth((.48 - edge) / .12);
        for (let i = 0; i < 3; i++) sample[at + i]! += (hand[i]! - sample[at + i]!) * weight;
      }
    }
    sample[at + S_CURL] = seatSample[key + S_CURL]!;
    sample[at + S_BEND] = seatSample[key + S_BEND]!;
    sample[at + S_POLE] = which * .7; sample[at + S_POLE + 1] = -.65; sample[at + S_POLE + 2] = -.4;
    sample[at + S_ROLL] = 12;
    poseArm(b, move, sample, which);
  }
  const phase = seatMovePhase(word, tick, openTicks);
  const latch = haul ? 0 : smooth(phase / .14) * (1 - smooth((phase - .32) / .16));
  arm(pose, b.pose, share * (side < 0 ? 1 - latch : 1), B_SHOULDER_R, B_UPPER_LEG_L, B_FINGERS_R, B_PROP_R, B_FINGERTIPS_R);
  arm(pose, b.pose, share * (side > 0 ? 1 - latch : 1), B_SHOULDER_L, B_SHOULDER_R, B_FINGERS_L, B_PROP_L, B_FINGERTIPS_L);
  if (latch > 0) {
    const left = side > 0, wrist = left ? B_HAND_L : B_HAND_R, fingers = left ? B_FINGERS_L : B_FINGERS_R;
    const tips = left ? B_FINGERTIPS_L : B_FINGERTIPS_R;
    b.from(pose, rest);
    const upper = left ? B_UPPER_ARM_L : B_UPPER_ARM_R, lower = left ? B_LOWER_ARM_L : B_LOWER_ARM_R;
    const shoulder = b.joint(upper), elbow = b.joint(lower), lever = b.joint(wrist);
    const upperLength = Math.hypot(shoulder[0] - elbow[0], shoulder[1] - elbow[1], shoulder[2] - elbow[2]);
    const foreLength = Math.hypot(lever[0] - elbow[0], lever[1] - elbow[1], lever[2] - elbow[2]);
    // The near arm enters from below the eye, with its sleeve and wrist still joined at the lever.
    const length = upperLength + foreLength, ahead = -.64 * length, down = -.64 * length, aside = side * .12 * length;
    const depth = cp * ahead - sp * down;
    quatUnrotate(rotation, 0, cy * aside + sy * depth, sp * ahead + cp * down, cy * depth - sy * aside, shoulderShift, 0);
    for (let i = 0; i < 3; i++) {
      shoulderShift[i] = latch * (lever[i]! + shoulderShift[i]! - shoulder[i]!);
      lever[i]! -= shoulderShift[i]!;
    }
    quatRotate(rotation, 0, shoulderShift[0]!, shoulderShift[1]!, shoulderShift[2]!, shoulderShift, 0);
    for (let i = 0; i < 3; i++) origin[i]! += shoulderShift[i]!;
    reach(b, upper, lower, upperLength, foreLength, lever, [side * .6, -.7, -.3], 0);
    blendPose(pose, pose, b.pose, 1, upper, lower + 1);
    // The palm faces the swinging panel, fingers rising from the lever while the wrist stays put.
    const swing = Math.min(1, age / openTicks) * openAngle;
    gripRotation(left ? 1 : -1, Math.sin(swing), 0, Math.cos(swing), -.25 * side, .9, .12, palm);
    b.rotate(wrist, palm, 0).straighten(fingers).straighten(fingers + 1).straighten(tips);
    b.local(fingers, 0, 0, -side * 12).local(tips, 0, 0, -side * 16);
    blendPose(pose, pose, b.pose, latch, wrist, wrist + 1);
    blendPose(pose, pose, b.pose, latch, fingers, fingers + 2);
    blendPose(pose, pose, b.pose, latch, tips, tips + 1);
  }
  return true;
}

/** Fists stay raised between blows and lower over eight ticks after the last. */
export class PunchGuard {
  private last = -Infinity;
  private lift = 0;

  step(tick: number, punching: boolean, elapsed: number): number {
    const dt = tick - this.last;
    if (dt < 0 || dt > SWING_TICKS) this.lift = 0;
    this.last = tick;
    if (punching) this.lift = Math.min(1, this.lift + Math.min(Math.max(0, dt), elapsed) / 1.5);
    else this.lift = Math.max(0, this.lift - Math.max(0, dt) / 8);
    return smooth(this.lift);
  }

  lower(): void {
    this.lift = 0;
    this.last = -Infinity;
  }
}

/** Below this pitch the right forearm can point opposite its rest axis during the catch. */
const BALL_PITCH = -Math.PI / 9;
const forearm = new Float64Array(4), swing = new Float64Array(4), along = new Float64Array(3);

/** Carries the forearm roll from a shallow throw into the same reach at a steep pitch. */
function downwardBallArm(b: PoseBuilder, move: Move, pitch: number): void {
  eye.sin = Math.sin(BALL_PITCH); eye.cos = Math.cos(BALL_PITCH);
  poseArm(b, move, sample, -1, eye);
  b.rotation(B_LOWER_ARM_R, forearm, 0);
  b.rotation(B_HAND_R, palm, 0);
  quatAxis(swing, 0, 1, 0, 0, BALL_PITCH - pitch);
  quatMul(forearm, 0, swing, 0, forearm, 0);
  quatMul(palm, 0, swing, 0, palm, 0);

  eye.sin = Math.sin(pitch); eye.cos = Math.cos(pitch);
  poseArm(b, move, sample, -1, eye);
  const elbow = b.joint(B_LOWER_ARM_R), hand = b.joint(B_HAND_R);
  const e = B_LOWER_ARM_R * 3, h = B_HAND_R * 3, rest = b.rest;
  quatRotate(forearm, 0, rest[h]! - rest[e]!, rest[h + 1]! - rest[e + 1]!, rest[h + 2]! - rest[e + 2]!, along, 0);
  toward(swing, 0, along[0]!, along[1]!, along[2]!, hand[0] - elbow[0], hand[1] - elbow[1], hand[2] - elbow[2]);
  quatMul(forearm, 0, swing, 0, forearm, 0);
  // The wrist takes half the reach correction so the palm keeps its cup as the elbow moves.
  swing[3]! += 1;
  quatNormalize(swing, 0);
  quatMul(palm, 0, swing, 0, palm, 0);
  b.rotate(B_LOWER_ARM_R, forearm, 0).rotate(B_HAND_R, palm, 0);
}

/**
 * Puts the arms of `pose` where its own eye sees them, for a blow, a carried tool or a ball, and says whether it changed
 * any. The eye is `eyeY` over the body's origin and `ahead` of it, pitched `pitch` radians up; `phase` and `speed` are
 * its gait's.
 */
export function ownArms(pose: Pose, st: AnimState, tick: number, eyeY: number, ahead: number, pitch: number, phase: number, speed: number, guard?: PunchGuard, rest = HUMAN.rest, halfFov = 35 * Math.PI / 180, aspect = 16 / 9): boolean {
  const act = st.action & 7, hold = st.action >>> 3;
  const bare = hold === HOLD_HANDS;
  const fist = bare && !(st.jet && st.jetMode === JET_FIST);
  // A flying punch winding holds both fists up, the right drawn back toward the edge of the view as it charges.
  const wind = fist && st.wind && !st.grounded;
  const canPose = st.mode === MODE_WALK && !st.emote && !(st.glide && !st.grounded);
  if (!canPose || !fist) guard?.lower();
  const ball = holdsBall(st);
  if (!canPose || (!fist && hold !== HOLD_TOOL && !ball)) return false;
  const e = actElapsed(st, tick);
  // A ball's swing is its cast, played over the whole act.
  const at = act === ACT_SWING ? (ball ? castTick(st, e) : e) : 0;
  const swing = act !== ACT_SWING ? null : ball ? BALL_CAST_MOVE : strikeMove(hold, st.pick, (st.actionStart & 1) !== 0);
  const k = swing ? (ball ? castShare(at) : swingShare(e)) : 0;
  const left = wind ? (guard?.step(tick, true, SWING_TICKS), 1) : fist ? (guard?.step(tick, !!swing, e) ?? k) : k;
  const right = bare ? left : act === ACT_EQUIP ? smooth(e / EQUIP_TICKS) : 1;
  if (right <= 0 && left <= 0) return false;
  const move = swing ?? (fist ? strikeMove(HOLD_HANDS, false, false)! : ball ? BALL_CARRY_MOVE : CARRY_MOVE);
  sampleMove(move, swing ? at : 0, sample);
  if (wind) {
    let held = (tick - st.actionStart) % 256;
    if (held < 0) held += 256;
    const c = smooth(Math.min(1, held / WIND_TICKS));
    sample[S_RIGHT + S_EYE]! -= 0.06 * c;
    sample[S_RIGHT + S_EYE + 1]! -= 0.07 * c;
    sample[S_RIGHT + S_EYE + 2]! -= 0.16 * c;
  }
  const ride = Math.min(1, speed / RIDE_SPEED) * (st.grounded ? 1 : 0);
  const aperture = Math.tan(halfFov) / Math.tan(35 * Math.PI / 180);
  eye.width = Math.min(1, aperture * aspect / (16 / 9));
  eye.height = Math.min(1, aperture);
  eye.y = eyeY;
  eye.ahead = ahead;
  eye.sin = Math.sin(pitch);
  eye.cos = Math.cos(pitch);
  eye.up = Math.sin(phase * 4 * Math.PI) * RIDE_UP * ride;
  eye.left = Math.sin(phase * 2 * Math.PI) * RIDE_SIDE * ride;
  const b = builder.from(pose, rest);
  if (ball && pitch < BALL_PITCH) downwardBallArm(b, move, pitch);
  else poseArm(b, move, sample, -1, eye);
  if (left > 0) poseArm(b, move, sample, 1, eye);
  arm(pose, b.pose, right, B_SHOULDER_R, B_UPPER_LEG_L, B_FINGERS_R, B_PROP_R, B_FINGERTIPS_R);
  arm(pose, b.pose, left, B_SHOULDER_L, B_SHOULDER_R, B_FINGERS_L, B_PROP_L, B_FINGERTIPS_L);
  return true;
}

/** Takes one arm of `from` into `pose` by `share`: its bones up to `to`, its fingers and thumb, its prop and its fingertips. */
function arm(pose: Pose, from: Pose, share: number, first: number, to: number, fingers: number, prop: number, tips: number): void {
  if (share <= 0) return;
  blendPose(pose, pose, from, share, first, to);
  blendPose(pose, pose, from, share, fingers, fingers + 2);
  blendPose(pose, pose, from, share, prop, prop + 1);
  blendPose(pose, pose, from, share, tips, tips + 1);
}
