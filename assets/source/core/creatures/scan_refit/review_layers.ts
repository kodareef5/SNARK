// Sample the gameplay action on an idle carrier at quarter ticks for the contact trial.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { writeBones } from "../../../../../client/core/render/characters.ts";
import { BONE_FLOATS } from "../../../../../client/core/render/packet.ts";
import { CORE_CONTENT } from "../../../../../content/core.ts";
import { speciesAnim } from "../../../../../shared/anim/creature.ts";
import { buildRig } from "../../../../../shared/anim/rigs.ts";
import { solve } from "../../../../../shared/anim/skeleton.ts";
import { compileContent } from "../../../../../shared/content/registry.ts";
import { parsePack } from "../../../../../shared/pack/pack.ts";
import { sampleReviewPose } from "./review_pose.ts";

const [species, output, bindFile] = process.argv.slice(2);
if (!species || !output) throw new Error("Give the species and the motion directory");
const pack = parsePack(readFileSync(resolve(import.meta.dir, "..", species, species + ".snpk")));
const template = pack.header.rigs[0]!;
const header = bindFile ? { ...template, rest: JSON.parse(readFileSync(bindFile, "utf8")).heads.flat() } : template;
const clips = [...pack.clips.clips];
if (bindFile) {
  // During the leg-length trial the alternative bind carries the same additive actions on its own idle.
  const a = clips.findIndex(c => c.id === header.id + "/idle");
  const channel = async (name: string) => new Float32Array(await Bun.file(join(output, "idle." + name + ".f32")).arrayBuffer());
  clips[a] = { ...clips[a]!, root: await channel("root"), rot: await channel("rot") };
}
const rig = buildRig(header, { ...pack.clips, clips })!;
const registry = compileContent(CORE_CONTENT).registry!;
const anim = speciesAnim(registry, registry.index.get(header.id)!, rig);
const layered = [anim.combat?.primary?.bones && anim.combat.primary.clip, anim.flinch?.id.split("/").pop(), anim.torporEat?.id.split("/").pop()];
for (const name of layered) {
  if (!name) continue;
  const clip = rig.clips.get(name)!;
  const stride = BONE_FLOATS * rig.bones;
  const frames = new Float32Array(4 * clip.frames * stride);
  for (let i = 0; i < 4 * clip.frames; i++) {
    sampleReviewPose(anim, name, Math.min(i / 4, clip.frames - 1), rig.a);
    solve(rig, rig.a, rig.solved);
    writeBones(frames, i * stride, rig.solved, rig.rest, null, 0, 0, 0, 0);
  }
  writeFileSync(join(output, name + ".posed.f32"), new Uint8Array(frames.buffer));
}
