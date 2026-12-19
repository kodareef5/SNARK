// The viewer's own arms in first person. Its body is the body everyone sees, pushed back from the eye, so a blow posed
// for the body would land where the push-back and the stance happen to leave it. Here the wrists of a blow, a carried
// tool or a soul ball go where the move says they are seen (a key's `eye` in shared/anim/strikes.ts), whatever the pitch
// or stance.
// Only what this client draws of itself: the server and every other client keep the shared pose.

import { TICK_RATE } from "../../../shared/coords.ts";
import { clamp } from "../../../shared/math/scalar.ts";
import { chainsaw } from "./chainsaw.ts";
import { closeGrip } from "./grip.ts";
import { weaponGrip } from "./weapon-grip.ts";
import { ARM_POSES } from "./arm-poses.ts";
import { caughtStrikeTick, hasContact, strikeBounce, type StrikeContact } from "./strike-contact.ts";
import { toward } from "../../../shared/anim/ik.ts";
import { reach } from "../../../shared/anim/limb-pose.ts";
import { PoseBuilder } from "../../../shared/anim/pose-builder.ts";
import { blendPose, type Pose } from "../../../shared/anim/clip.ts";
import { B_FINGERS_L, B_FINGERS_R, B_FINGERTIPS_L, B_FINGERTIPS_R, B_HAND_L, B_HAND_R, B_LOWER_ARM_L, B_LOWER_ARM_R, B_PROP_L, B_PROP_R, B_SHOULDER_L, B_SHOULDER_R, B_THUMB_R, B_UPPER_ARM_L, B_UPPER_ARM_R, B_UPPER_LEG_L, HUMAN } from "../../../shared/anim/human.ts";
import { WIND_TICKS, actElapsed, castShare, castTick, holdsBall, smooth, swingShare, type AnimState } from "../../../shared/anim/pose.ts";
import { poseSportArms } from "../../../shared/anim/sport-throw.ts";
import { BALL_CARRY_MOVE, BALL_CAST_MOVE, CARRY_MOVE, SAMPLE, S_AT, S_BEND, S_CURL, S_EYE, S_EYE_HAFT, S_EYE_EDGE, TOOL_HOLDS, S_JOIN, S_LEFT, S_POLE, S_RIGHT, S_ROLL, gripRotation, poseArm, sampleMove, strikeMove, type ArmKey, type EyeFrame, type Move } from "../../../shared/anim/strikes.ts";
import { reactAge } from "../../../shared/anim/reactions.ts";
import { seatEyeKeys } from "../../../shared/anim/seat-eye.ts";
import { seatMovePhase } from "../../../shared/anim/seat-phase.ts";
import { quatAxis, quatMul, quatNormalize, quatRotate, quatUnrotate } from "../../../shared/math/quat.ts";
import type { Camera } from "./camera.ts";
import { JET_FIST, MODE_WALK, STANCE_CROUCH } from "../../../shared/sim/character.ts";
import { BALL_CATCH, BALL_RELEASE } from "../../../shared/sim/balls.ts";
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
  const age = reactAge(word, tick), phase = seatMovePhase(word, tick, openTicks);
  // The fitted arms take over as the hands meet the driver's coat and sleeve.
  const share = smooth(age / 3) * (1 - smooth((phase - .48) / .34));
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
    // The near hand follows the handle as the head turns toward the driver.
    const touch = which === side ? seatSample[S_JOIN]! : 0;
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
  const latch = smooth(phase / .14) * (1 - smooth((phase - .32) / .16));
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

/** A critically damped spring stepped in animation ticks. */
class Spring {
  value = 0;
  rate = 0;

  step(goal: number, dt: number, frequency: number): void {
    const offset = this.value - goal, fall = Math.exp(-frequency * dt);
    const drift = this.rate + frequency * offset;
    this.value = goal + (offset + drift * dt) * fall;
    this.rate = (this.rate - frequency * drift * dt) * fall;
  }

  reset(value: number): void {
    this.value = value;
    this.rate = 0;
  }
}

const HOLD_FIELDS = [S_EYE, S_EYE_HAFT, S_EYE_EDGE] as const;
const MAX_SWAY = 1.5 * Math.PI / 180;

/** The tool follows the feet and trails the turn of its owner's eye. */
export class ToolCarry {
  private last = -Infinity;
  private ground = true;
  private lastYaw = 0;
  private lastPitch = 0;
  private fallSpeed = 0;
  private readonly speed = new Spring();
  private readonly crouch = new Spring();
  private readonly air = new Spring();
  private readonly landing = new Spring();
  private readonly yaw = new Spring();
  private readonly pitch = new Spring();
  private readonly row = new Float64Array(9);

  step(st: AnimState, tick: number, speed: number, yaw: number, pitch: number, vy: number): void {
    const dt = tick - this.last, crouch = st.stance === STANCE_CROUCH ? 1 : 0, air = st.grounded ? 0 : 1;
    if (dt < 0 || dt > TICK_RATE / 2) {
      this.speed.reset(speed); this.crouch.reset(crouch); this.air.reset(air);
      this.landing.reset(0); this.yaw.reset(0); this.pitch.reset(0);
    } else if (dt > 0) {
      this.speed.step(speed, dt, .40);
      this.air.step(air, dt, .45);
      this.crouch.step(crouch, dt, .65);
      if (!this.ground && st.grounded) this.landing.rate -= .05 * Math.E * .65 * clamp(this.fallSpeed / 7, 0, 1);
      this.landing.step(0, dt, .65);
      const dy = yaw - this.lastYaw;
      this.yaw.step(clamp(-Math.atan2(Math.sin(dy), Math.cos(dy)) / dt, -MAX_SWAY, MAX_SWAY), dt, .7);
      this.pitch.step(clamp(-(pitch - this.lastPitch) / dt, -MAX_SWAY, MAX_SWAY), dt, .7);
    }
    this.last = tick; this.lastYaw = yaw; this.lastPitch = pitch;
    this.ground = st.grounded;
    this.fallSpeed = st.grounded ? 0 : -vy;
  }

  private blend(key: ArmKey, share: number): void {
    if (share <= 0) return;
    const row = this.row, at = key.eye!, haft = key.eyeHaft ?? key.haft!, edge = key.eyeEdge ?? key.edge!;
    for (let i = 0; i < 3; i++) {
      row[i]! += (at[i]! - row[i]!) * share;
      row[i + 3]! += (haft[i]! - row[i + 3]!) * share;
      row[i + 6]! += (edge[i]! - row[i + 6]!) * share;
    }
  }

  apply(out: Float64Array, phase: number, share: number): void {
    if (share <= 0) return;
    const h = TOOL_HOLDS, speed = this.speed.value;
    const walk = smooth(speed / 1.4), run = smooth((speed - 1.5) / 3), sprint = smooth((speed - 4.6) / 2.6);
    this.blend(h.idle, 1); this.blend(h.walk, walk); this.blend(h.run, run); this.blend(h.sprint, sprint);
    this.blend(h.crouch, this.crouch.value); this.blend(h.air, this.air.value);
    const ground = 1 - this.air.value, step = Math.sin(phase * Math.PI * 2) * walk * ground;
    const breath = Math.sin(this.last * (Math.PI / (2 * TICK_RATE))) * (1 - walk) * ground;
    const row = this.row;
    row[0]! += RIDE_SIDE * step;
    row[1]! += Math.sin(phase * 4 * Math.PI) * RIDE_UP * walk * ground + .004 * breath + this.landing.value;
    row[2]! += step * (.012 + .048 * run) * (1 - .7 * this.crouch.value);
    const pitch = this.pitch.value + step * (.035 + .09 * run);
    const roll = .5 * Math.PI / 180 * breath + .65 * this.yaw.value;
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(this.yaw.value), sy = Math.sin(this.yaw.value);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    for (let field = 0; field < HOLD_FIELDS.length; field++) {
      const i = field * 3, j = HOLD_FIELDS[field]!;
      const x = row[i]!, y = cp * row[i + 1]! + sp * row[i + 2]!, z = cp * row[i + 2]! - sp * row[i + 1]!;
      const side = cy * x + sy * z;
      out[j]! += (cr * side - sr * y - out[j]!) * share;
      out[j + 1]! += (sr * side + cr * y - out[j + 1]!) * share;
      out[j + 2]! += (cy * z - sy * x - out[j + 2]!) * share;
    }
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
  // The wrist takes a third of the reach correction so the palm keeps its cup as the elbow moves.
  swing[3]! += 2;
  quatNormalize(swing, 0);
  quatMul(palm, 0, swing, 0, palm, 0);
  b.rotate(B_LOWER_ARM_R, forearm, 0).rotate(B_HAND_R, palm, 0);
}

/**
 * Puts the arms of `pose` where its own eye sees them, for a blow, a carried tool or a ball, and says whether it changed
 * any. The eye is `eyeY` over the body's origin and `ahead` of it, pitched `pitch` radians up; `phase` and `speed` are
 * its gait's.
 */
export function ownArms(pose: Pose, st: AnimState, tick: number, eyeY: number, ahead: number, pitch: number, phase: number, speed: number, guard?: PunchGuard, rest = HUMAN.rest, halfFov = 35 * Math.PI / 180, aspect = 16 / 9, tool?: ToolCarry, contact?: StrikeContact, grip?: Move): boolean {
  const act = st.action & 7, hold = st.action >>> 3;
  const bare = hold === HOLD_HANDS;
  const fist = bare && !(st.jet && st.jetMode === JET_FIST);
  // A flying punch winding holds both fists up, the right drawn back toward the edge of the view as it charges.
  const wind = fist && st.wind && !st.grounded;
  const canPose = st.mode === MODE_WALK && !st.emote && !(st.glide && !st.grounded);
  if (!canPose || !fist) guard?.lower();
  if (canPose && st.sportGrip) {
    poseSportArms(pose, st, tick, rest, { y: eyeY, ahead, pitch });
    return true;
  }
  const ball = holdsBall(st);
  if (!grip && (!canPose || (!fist && hold !== HOLD_TOOL && !ball))) return false;
  const hit = hasContact(st, tick, contact) ? contact : null;
  const e = actElapsed(st, hit ? caughtStrikeTick(tick, hit) : tick);
  // A ball's swing is its cast, played over the whole act.
  const at = act === ACT_SWING ? (ball ? castTick(st, e) : e) : 0;
  const swing = act !== ACT_SWING ? null : ball ? BALL_CAST_MOVE : strikeMove(hold, st.pick, (st.actionStart & 1) !== 0);
  const k = swing ? (ball ? castShare(at) : swingShare(e)) : 0;
  const left = wind ? (guard?.step(tick, true, SWING_TICKS), 1) : fist ? (guard?.step(tick, !!swing, e) ?? k) : k;
  const right = bare ? left : act === ACT_EQUIP ? smooth(e / EQUIP_TICKS) : 1;
  if (right <= 0 && left <= 0) return false;
  const move = grip ?? swing ?? (fist ? strikeMove(HOLD_HANDS, false, false)! : ball ? BALL_CARRY_MOVE : CARRY_MOVE);
  sampleMove(move, swing ? at : 0, sample);
  eye.separation = .10;
  eye.carry = eye.lift = 0;
  if (ball) {
    // Breathe at rest, squeeze on the backswing and close the fingers just after landing.
    const breath = Math.sin(tick * Math.PI / (2 * TICK_RATE)) * (1 - k) * (1 - Math.min(1, speed / RIDE_SPEED));
    sample[S_EYE + 1]! += .004 * breath;
    sample[S_ROLL]! += 1.7 * breath - 27 * (1 - k);
    sample[S_BEND]! -= 6 * (1 - k);
    const load = smooth(at / 2.5) * smooth((BALL_RELEASE - at) / 2);
    const catchAge = at - BALL_CATCH;
    const close = smooth(catchAge / .9) * smooth((4 - catchAge) / 3);
    sample[S_CURL]! += .055 * load + .05 * close;
  }
  if (hold === HOLD_TOOL) {
    tool?.apply(sample, phase, 1 - k);
    if (st.pick) {
      // The guide hand slides down to the lower hand as the bit accelerates.
      const lift = smooth(e / 2.6) * smooth((5 - e) / 2.4);
      // Move the guide hand through the bottom of the view before turning it onto the handle.
      sample[S_LEFT + S_EYE + 1]! -= .47 * (1 - k);
      eye.lift = lift;
      eye.separation += .03 + .043 * lift;
      const drive = smooth((e - 2.5) / 2.3) * smooth((10 - e) / 4);
      sample[S_CURL] = .94 + .06 * drive;
      sample[S_LEFT + S_CURL] = .29 + clamp(sample[S_JOIN]!, 0, 1) * (.63 + .08 * drive);
    } else if (!grip) sample[S_CURL] = .94 + .06 * k;
    if (!grip) {
      // Bring the elbow out as the bit clears the target so the wrist can unwind.
      const recover = smooth((e - 5.8) / 1.8);
      eye.carry = Math.max(1 - k, recover);
      const out = smooth((e - 4.3) / 3.6) * k;
      sample[S_POLE] = -.67 + .47 * k;
      sample[S_POLE + 1] = -.28 - .17 * k;
      sample[S_POLE + 2] = -.96 - .04 * k;
      sample[S_POLE]! += (-1.4 - sample[S_POLE]!) * out;
      sample[S_POLE + 1]! += (-.15 - sample[S_POLE + 1]!) * out;
      sample[S_POLE + 2]! += (-.55 - sample[S_POLE + 2]!) * out;
    }
    if (hit) {
      const reach = clamp(hit.strikeDistance, .35, .65) - .46;
      sample[S_EYE + 2]! += reach * smooth((8.2 - e) / 2.3);
      if (st.pick && hit.strikeMaterial === "stone") {
        const age = tick - hit.strikeAt;
        const kick = Math.sin(age * 4) * Math.exp(-age * 1.8);
        sample[S_EYE + 1]! += .015 * kick;
        sample[S_EYE + 2]! -= .026 * kick;
      }
      const angle = strikeBounce(tick, hit), c = Math.cos(angle), s = Math.sin(angle);
      for (let i = 1; i < HOLD_FIELDS.length; i++) {
        const j = HOLD_FIELDS[i]!, up = sample[j + 1]!, ahead = sample[j + 2]!;
        sample[j + 1] = c * up + s * ahead;
        sample[j + 2] = c * ahead - s * up;
      }
    }
  }
  if (wind) {
    let held = (tick - st.actionStart) % 256;
    if (held < 0) held += 256;
    const c = smooth(Math.min(1, held / WIND_TICKS));
    sample[S_RIGHT + S_EYE]! -= 0.06 * c;
    sample[S_RIGHT + S_EYE + 1]! -= 0.07 * c;
    sample[S_RIGHT + S_EYE + 2]! -= 0.16 * c;
  }
  const ride = hold === HOLD_TOOL ? 0 : Math.min(1, speed / RIDE_SPEED) * (st.grounded ? 1 : 0);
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
  if (ball && Math.abs(rest[3 * B_FINGERS_R]! - rest[3 * B_HAND_R]!) < .097) {
    const curl = sample[S_RIGHT + S_CURL]!;
    // The shorter hand pivots its thumb at the wrist, so roll the pad onto the side of the shell.
    b.straighten(B_THUMB_R).local(B_THUMB_R, -60 * curl, -40 * curl, 0);
  }
  // Turn the lens out of the palm. The ball stays centred on the pads in Characters.
  if (ball) b.local(B_PROP_R, 0, 118).local(B_PROP_R, 32 + 10 * k);
  if (left > 0) poseArm(b, move, sample, 1, eye);
  arm(pose, b.pose, right, B_SHOULDER_R, B_UPPER_LEG_L, B_FINGERS_R, B_PROP_R, B_FINGERTIPS_R);
  arm(pose, b.pose, st.pick ? smooth(left / .12) : left, B_SHOULDER_L, B_SHOULDER_R, B_FINGERS_L, B_PROP_L, B_FINGERTIPS_L);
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

ARM_POSES.code = { closeGrip, chainsaw, weaponGrip, ownArms, ownSeatArms, PunchGuard, ToolCarry };
