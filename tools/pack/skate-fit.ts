import { Pose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { B_FOOT_L, B_FOOT_R, B_TOE_L, B_TOE_R, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { solve, Solved } from "../../shared/anim/skeleton.ts";
import { quatAxis, quatIdentity, quatMulConj, quatRotate } from "../../shared/math/quat.ts";
import { checkReach } from "./contacts.ts";

export const SKATE_TAKES = [
  "Duck Under", "Go Forward", "Lean Turn Right", "Motorcycle", "Pump Jump", "Push Turn Left", "Push Turn Left",
  "Push Turn Right", "Push Turn Right", "Start", "Start", "Stop and Go", "Stop and Go", "Stop and Go", "Lean Turn Left",
];

/** Place the selected pose over the middle of the board. A whole audition keeps its jump height and foot travel. */
export function fitSkateTake(clip: Clip): Clip {
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const left = B_FOOT_L * 3, right = B_FOOT_R * 3;
  let lowest = Infinity, x = 0, z = 0;
  for (let f = 0; f < clip.frames; f++) {
    sampleClip(clip, f, pose);
    solve(HUMAN, pose, solved);
    const p = solved.pos;
    lowest = Math.min(lowest, p[left + 1]!, p[right + 1]!);
    x += (p[left]! + p[right]!) / (2 * clip.frames);
    z += (p[left + 2]! + p[right + 2]!) / (2 * clip.frames);
  }
  for (let f = 0; f < clip.frames; f++) {
    clip.root[f * 3]! -= x;
    clip.root[f * 3 + 1]! += HUMAN.rest[left + 1]! - lowest;
    clip.root[f * 3 + 2]! -= z;
  }
  if (clip.frames === 1) {
    const forward = new Float64Array(3), yaw = new Float64Array(4);
    for (const [foot, toe] of [[B_FOOT_L, B_TOE_L], [B_FOOT_R, B_TOE_R]] as const) {
      quatRotate(solved.rot, foot * 4, 0, 0, 1, forward, 0);
      quatAxis(yaw, 0, 0, 1, 0, Math.atan2(forward[0]!, forward[2]!));
      quatMulConj(clip.rot, foot * 4, solved.rot, HUMAN.parent[foot]! * 4, yaw, 0);
      quatIdentity(clip.rot, toe * 4);
    }
    checkReach(clip);
  }
  return clip;
}
