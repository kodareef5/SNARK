import { sampleClip, type Pose } from "../../../../../shared/anim/clip.ts";
import { layer, type CreatureAnim } from "../../../../../shared/anim/creature.ts";

export function sampleReviewPose(anim: CreatureAnim, name: string, frame: number, out: Pose): void {
  const clip = anim.rig.clips.get(name)!;
  const primary = anim.combat?.primary;
  const swing = name === primary?.clip || name === primary?.alternateClip;
  const bones = swing ? anim.primaryBones : clip === anim.flinch ? anim.flinchBones : clip === anim.torporEat ? anim.eatBones : null;
  if (!bones) {
    sampleClip(clip, frame, out);
    return;
  }
  if (!anim.idle) throw new Error(`The review needs an idle clip under ${name}`);
  sampleClip(anim.idle, frame, out);
  if (swing || frame < clip.frames - 1) layer(out, clip, frame, bones);
}
