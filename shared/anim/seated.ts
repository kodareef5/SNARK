// The plain seated poses of shared/anim/mount.ts, and where a seated body's origin goes: what the first frame and the
// hit test need of seats, apart from the seats' motions (mount.ts) and fits (occupant.ts).

import { quatRotate, type Numbers } from "../math/quat.ts";
import { Pose } from "./clip.ts";
import {
  B_CHEST, B_FOOT_L, B_FOOT_R, B_HAND_L, B_HAND_R, B_HEAD, B_HIPS, B_LOWER_ARM_L, B_LOWER_ARM_R,
  B_LOWER_LEG_L, B_LOWER_LEG_R, B_NECK, B_SPINE, B_UPPER_ARM_L, B_UPPER_ARM_R, B_UPPER_LEG_L, B_UPPER_LEG_R,
} from "./human.ts";
import { PoseBuilder } from "./pose-builder.ts";
import type { Solved } from "./skeleton.ts";

/**
 * Actor origin that pins the solved pelvis to a seat's world position. Solve with the actual body's rest/scale first.
 * actorRotation is the unit quaternion from actor/model space to world (including vehicle pitch/roll and seat facing).
 * Use while attached; approach/exit movement and choosing when attachment changes remain the simulation's job.
 * Both renderer and hit capsules must use this same origin and rotation. out may alias seatPosition.
 */
export function mountOrigin(solved: Solved, seatPosition: Numbers, actorRotation: Numbers, out: Numbers, pelvis: Numbers = solved.pos): void {
  const x = seatPosition[0]!, y = seatPosition[1]!, z = seatPosition[2]!;
  quatRotate(actorRotation, 0, pelvis[B_HIPS * 3]!, pelvis[B_HIPS * 3 + 1]!, pelvis[B_HIPS * 3 + 2]!, out, 0);
  out[0] = x - out[0]!;
  out[1] = y - out[1]!;
  out[2] = z - out[2]!;
}

export function seated(driver: boolean, steering = 0): Pose {
  const b = new PoseBuilder().hips(0, 0.62, 0);
  for (const side of [1, -1] as const) {
    const left = side === 1;
    b.aim(left ? B_UPPER_LEG_L : B_UPPER_LEG_R, side * 0.08, -0.15, 1);
    // Shins reach into the footwell. Near-vertical shins put the foot capsules through a low compact's floor.
    b.aim(left ? B_LOWER_LEG_L : B_LOWER_LEG_R, 0, -0.6, 0.8);
    b.level(left ? B_FOOT_L : B_FOOT_R).turn(left ? B_FOOT_L : B_FOOT_R, -10);
    b.aim(left ? B_UPPER_ARM_L : B_UPPER_ARM_R, side * 0.1, driver ? -0.58 - steering * side * 0.18 : -0.95, driver ? 0.85 : 0.2);
    b.aim(left ? B_LOWER_ARM_L : B_LOWER_ARM_R, -side * (driver ? 0.35 : 0.1), driver ? -steering * side * 0.6 : -0.3, 1);
    b.level(left ? B_HAND_L : B_HAND_R);
  }
  return b.pose;
}

/** Abdominal contact at capsule centre: knees and elbows fold away from the tail. */
export function impaled(): Pose {
  return new PoseBuilder().hips(0, .9, 0)
    .turn(B_HIPS, -12).turn(B_SPINE, 24).turn(B_CHEST, 12).turn(B_NECK, -16).turn(B_HEAD, -8)
    .aim(B_UPPER_LEG_L, .25, -.9, .35).aim(B_LOWER_LEG_L, .05, -.65, -.75).level(B_FOOT_L)
    .aim(B_UPPER_LEG_R, -.2, -.75, .5).aim(B_LOWER_LEG_R, -.1, -.8, -.6).level(B_FOOT_R)
    .aim(B_UPPER_ARM_L, .55, -.4, .7).aim(B_LOWER_ARM_L, -.6, -.3, -.4).level(B_HAND_L)
    .aim(B_UPPER_ARM_R, -.55, -.3, .7).aim(B_LOWER_ARM_R, .6, -.4, -.4).level(B_HAND_R).pose;
}

let impaledKept: Pose | undefined, sittingKept: Pose | undefined;

/** Writes the impaled pose into `out`, as mountPose gives it for role "impaled" without a clip of its own. */
export function poseImpaled(out: Pose): void {
  const p = (impaledKept ??= impaled());
  out.rot.set(p.rot);
  out.root.set(p.root);
}

/** Writes a passenger's plain seated pose into `out`. */
export function poseSitting(out: Pose): void {
  const p = (sittingKept ??= seated(false));
  out.rot.set(p.rot);
  out.root.set(p.root);
}
