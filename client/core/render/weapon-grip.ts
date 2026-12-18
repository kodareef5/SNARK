// The viewer holds the gun by its own sockets. The shared pose still sets the barrel's exact direction.

import { blendPose, type Pose } from "../../../shared/anim/clip.ts";
import { B_FINGERS_L, B_FINGERTIPS_R, B_PROP_L, B_PROP_R, B_SHOULDER_L, B_UPPER_LEG_L } from "../../../shared/anim/human.ts";
import { arm, fist, reach, type Side } from "../../../shared/anim/limb-pose.ts";
import { actElapsed, smooth, type AnimState } from "../../../shared/anim/pose.ts";
import { PoseBuilder } from "../../../shared/anim/pose-builder.ts";
import { gripRotation, reachShoulder, rollForearm } from "../../../shared/anim/strikes.ts";
import { quatMul, quatRotate } from "../../../shared/math/quat.ts";
import { MODE_WALK } from "../../../shared/sim/character.ts";
import { ACT_COOL, ACT_EQUIP, ACT_RELOAD, ACT_SWING, EQUIP_TICKS, HOLD_PISTOL, HOLD_RIFLE, POSE_SIGHTED } from "../../../shared/sim/weapon.ts";

const builder = new PoseBuilder();
const gun = new Float64Array(4), offset = new Float64Array(3);
type Point = [number, number, number];

function span(rest: Float32Array, a: number, b: number): number {
  const i = a * 3, j = b * 3;
  return Math.hypot(rest[i]! - rest[j]!, rest[i + 1]! - rest[j + 1]!, rest[i + 2]! - rest[j + 2]!);
}

class Grip {
  readonly side: Side;
  readonly prop: number;
  readonly bones;
  readonly rotation = new Float64Array(4);
  readonly wrist: Point = [0, 0, 0];
  upper = 0;
  lower = 0;

  constructor(side: Side, prop: number) {
    this.side = side;
    this.prop = prop;
    this.bones = arm(side);
  }

  // The wrist offset follows the actual hand size, including the survivor's body sliders.
  fit(b: PoseBuilder, rifle: boolean, origin: Point, joints: Float32Array): void {
    const m = this.bones, r = b.rest, h = m.hand * 3, p = this.prop * 3;
    this.upper = span(r, m.upper, m.lower);
    this.lower = span(r, m.lower, m.hand);
    const q = this.rotation;
    if (this.side < 0) gripRotation(-1, 0, 1, .14, rifle ? .12 : .28, 0, 1, q);
    else if (rifle) gripRotation(1, .28, .06, 1, -1, .16, .28, q);
    else gripRotation(1, 0, 1, .14, -.28, 0, 1, q);
    quatMul(q, 0, gun, 0, q, 0);
    quatRotate(q, 0, r[h]! - r[p]! - joints[p]!, r[h + 1]! - r[p + 1]! - joints[p + 1]!, r[h + 2]! - r[p + 2]! - joints[p + 2]!, offset, 0);
    const w = this.wrist;
    w[0] = offset[0]!; w[1] = offset[1]!; w[2] = offset[2]!;
    if (this.side > 0) {
      if (rifle) quatRotate(gun, 0, 0, -.005, .19, offset, 0);
      else quatRotate(gun, 0, 0, -.047, -.002, offset, 0);
      w[0] += offset[0]!; w[1] += offset[1]!; w[2] += offset[2]!;
    }
    // Bring the entire weapon in when a steep look would pull either hand off it.
    const shoulder = b.joint(m.shoulder);
    const x = origin[0] + w[0] - shoulder[0], y = origin[1] + w[1] - shoulder[1], z = origin[2] + w[2] - shoulder[2];
    const range = span(r, m.shoulder, m.upper) + (this.upper + this.lower) * .985;
    const pull = 1 - range / Math.hypot(x, y, z);
    if (pull > 0) {
      origin[0] -= x * pull; origin[1] -= y * pull; origin[2] -= z * pull;
    }
  }

  place(b: PoseBuilder, origin: Point, sin: number, cos: number, rifle: boolean): void {
    const m = this.bones, w = this.wrist, side = this.side;
    w[0] += origin[0]; w[1] += origin[1]; w[2] += origin[2];
    const advance = side > 0 ? .56 : rifle ? -.41 : -.12;
    b.aim(m.shoulder, side * .84, sin * advance - .12, cos * advance);
    reachShoulder(b, m.shoulder, m.upper, w[0], w[1], w[2], (this.upper + this.lower) * .97);
    const back = side < 0 ? .66 : 0;
    reach(b, m.upper, m.lower, this.upper, this.lower, w, [side * (rifle ? .54 : 1.05), -cos - back * sin, sin - back * cos]);
    rollForearm(b, side, this.rotation);
    b.rotate(m.hand, this.rotation, 0).straighten(m.fingers).straighten(m.tips).straighten(m.thumb);
    const small = span(b.rest, m.fingers, m.hand) < .097;
    const thumb = side < 0 ? -.82 : rifle ? -.38 : -.52;
    fist(b, side, side < 0 ? 1.1 : rifle ? .94 : .99, small ? thumb * .44 : thumb);
  }
}

const right = new Grip(-1, B_PROP_R), left = new Grip(1, B_PROP_L);
const origin: Point = [0, 0, 0];

export function weaponGrip(pose: Pose, st: AnimState, tick: number, eyeY: number, ahead: number, pitch: number,
  phase: number, speed: number, rest: Float32Array, half: number, aspect: number, joints: Float32Array): boolean {
  const act = st.action & 7, hold = st.action >>> 3, rifle = hold === HOLD_RIFLE;
  if (st.wields !== POSE_SIGHTED || (!rifle && hold !== HOLD_PISTOL) || act === ACT_SWING ||
    st.mode !== MODE_WALK || st.emote || st.dead || st.out || (st.glide && !st.grounded)) return false;
  const age = actElapsed(st, tick);
  const share = act === ACT_EQUIP ? smooth(age / EQUIP_TICKS) : act === ACT_RELOAD ? 1 - smooth(age / 5) : 1;
  if (!share) return false;

  const b = builder.from(pose, rest);
  b.rotation(B_PROP_R, gun, 0);
  const sin = Math.sin(pitch), cos = Math.cos(pitch), aperture = Math.tan(half) / .7;
  const stride = Math.min(1, speed / 4), step = phase * Math.PI * 2;
  const kick = act === ACT_COOL ? 1 - smooth(age / (st.kickTicks || 5)) : 0;
  const forward = (rifle ? .35 : .451) - kick * (rifle ? .037 : .026);
  const up = (-.128 + kick * .009 + Math.sin(step * 2) * stride * .005) * Math.min(1, aperture);
  origin[0] = ((rifle ? -.18 : -.10) + Math.sin(step) * stride * .006) * Math.min(1, aperture * aspect / 1.76);
  origin[1] = eyeY + forward * sin + up * cos;
  origin[2] = ahead + forward * cos - up * sin;
  // The grip starts below the receiver. Set its socket high in the palm so the thumb clears the sights.
  const small = span(rest, right.bones.fingers, right.bones.hand) < .097;
  joints[B_PROP_R * 3] = (rifle ? -.009 : small ? -.019 : -.04) * share;
  joints[B_PROP_R * 3 + 1] = (rifle ? -.01 : small ? -.004 : .003) * share;
  joints[B_PROP_R * 3 + 2] = (rifle ? .033 : .04) * share;
  right.fit(b, rifle, origin, joints);
  left.fit(b, rifle, origin, joints);
  right.place(b, origin, sin, cos, rifle);
  left.place(b, origin, sin, cos, rifle);
  if (share === 1) {
    b.rotate(B_PROP_R, gun, 0);
    pose.rot.set(b.pose.rot);
    return true;
  }
  blendPose(pose, pose, b.pose, share, B_SHOULDER_L, B_UPPER_LEG_L);
  blendPose(pose, pose, b.pose, share, B_FINGERS_L, B_FINGERTIPS_R + 1);
  // Restore the barrel after blending the joints, even partway through an equip or reload.
  b.from(pose, rest).rotate(B_PROP_R, gun, 0);
  pose.rot.set(b.pose.rot);
  return true;
}
