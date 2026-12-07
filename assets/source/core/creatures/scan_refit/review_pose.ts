import { sampleClip, type Pose } from "../../../../../shared/anim/clip.ts";
import { layer, type CreatureAnim } from "../../../../../shared/anim/creature.ts";

export function sampleReviewPose(anim: CreatureAnim, name: string, frame: number, out: Pose, modeIndex = 0): void {
  const clip = anim.rig.clips.get(name)!;
  const combat = anim.combat, primary = combat?.primary;
  const swing = name === primary?.clip || name === primary?.alternateClip;
  const impale = combat?.secondary?.impale && [combat.secondary.clip, "impale_hold", "impale_out"].includes(name);
  const modes = combat?.modes ?? [], mode = modes.find(m => m.clip === name);
  const bones = swing ? anim.primaryBones : impale ? anim.secondaryBones : mode ? anim.modeBones
    : clip === anim.flinch ? anim.flinchBones : clip === anim.torporEat ? anim.eatBones : null;
  if (bones) {
    const base = clip === anim.torporEat ? anim.torporIdle ?? anim.idle : anim.idle;
    if (!base) throw new Error(`The review needs a carrier for ${name}`);
    sampleClip(base, frame, out);
    if (swing || impale || mode || frame < clip.frames - 1) layer(out, clip, frame, bones);
  } else {
    sampleClip(clip, frame, out);
  }
  if (mode || !modes.length || name.startsWith("torpor") || name === "death") return;
  const current = anim.rig.clips.get(modes[modeIndex]!.clip)!;
  if (name === "plate_switch") {
    const t = Math.min(1, frame / (combat?.switchTicks ?? 30)), k = t * t * (3 - 2 * t);
    const next = anim.rig.clips.get(modes[(modeIndex + 1) % modes.length]!.clip)!;
    layer(out, current, 0, anim.modeBones, 1 - k);
    layer(out, next, 0, anim.modeBones, k);
  } else {
    layer(out, current, 0, anim.modeBones);
  }
}
