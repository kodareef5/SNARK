// A survivor's fall as drawn: its last physical pose re-expressed about the body that rises from it, and blended into the
// rise. Kept apart from the ragdoll (human-fall.ts), which comes after the first frame on a client.

import { detCos, detSin } from "../math/scalar.ts";
import { quatMulConj } from "../math/quat.ts";
import { Pose, blendPose } from "./clip.ts";
import { HUMAN } from "./human.ts";
import type { Solved } from "./skeleton.ts";

/** The last world frame of a physical fall, held through its handoff to the rise. */
export interface FallenPose {
  readonly solved: Solved;
  readonly x: number; readonly y: number; readonly z: number;
  readonly yaw: number;
}

/** Ticks spent blending from the final physical pose to the get-up animation. */
export const RISE_BLEND = 4;
const lyingLocal = new Pose(HUMAN.bones);

/** Re-expresses a world-space fall about the rising body's origin, facing and rest skeleton. */
export function fallenPose(h: FallenPose, x: number, y: number, z: number, yaw: number, rest: Float32Array, out: Pose): void {
  const src = h.solved, d = (h.yaw - yaw) / 2, sd = detSin(d), cd = detCos(d);
  const s = detSin(h.yaw), c = detCos(h.yaw), s1 = detSin(yaw), c1 = detCos(yaw);
  for (let b = 0; b < HUMAN.bones; b++) {
    const p = HUMAN.parent[b]!, r = b * 4;
    if (p >= 0) {
      quatMulConj(out.rot, r, src.rot, p * 4, src.rot, r);
      continue;
    }
    const ax = src.rot[r]!, ay = src.rot[r + 1]!, az = src.rot[r + 2]!, aw = src.rot[r + 3]!;
    out.rot[r] = cd * ax + sd * az;
    out.rot[r + 1] = cd * ay + sd * aw;
    out.rot[r + 2] = cd * az - sd * ax;
    out.rot[r + 3] = cd * aw - sd * ay;
    const mx = src.pos[b * 3]!, mz = src.pos[b * 3 + 2]!;
    const dx = h.x + c * mx + s * mz - x, dz = h.z - s * mx + c * mz - z;
    out.root[0] = c1 * dx - s1 * dz - rest[b * 3]!;
    out.root[1] = h.y + src.pos[b * 3 + 1]! - y - rest[b * 3 + 1]!;
    out.root[2] = s1 * dx + c1 * dz - rest[b * 3 + 2]!;
  }
}

/** Blends the final physical pose into the animated rise by its elapsed share. */
export function blendFromFall(h: FallenPose, x: number, y: number, z: number, yaw: number, rest: Float32Array, share: number, out: Pose): void {
  fallenPose(h, x, y, z, yaw, rest, lyingLocal);
  blendPose(out, lyingLocal, out, share * share * (3 - 2 * share));
}
