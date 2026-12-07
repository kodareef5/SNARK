// The pack receives ordinary clips. The foot solve and posture changes run only while building it.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SpeciesDef } from "../../../../../shared/content/kinds/species.ts";
import type { Clip } from "../../../../../shared/anim/clip.ts";
import { withScratch } from "../../../../../tools/art/blender.ts";

interface Result {
  clips: { name: string; frames: number; loop: boolean }[];
  strides: Record<string, number>;
}

export function retarget(id: string, bones: readonly string[], combat?: SpeciesDef["combat"]): { clips: Clip[]; strides: Record<string, number> } {
  const species = id.split(":")[1]!;
  const bind = JSON.parse(readFileSync(join(import.meta.dir, "..", species, "bind.json"), "utf8"));
  if (JSON.stringify(bones) !== JSON.stringify(bind.names)) throw new Error(`${id}: rig and retarget bind have different joints`);
  return withScratch(dir => {
    const python = process.env.SNARK_ART_PYTHON || `${process.env.HOME}/.venvs/snark-art/bin/python`;
    execFileSync(python, ["-I", "-B", join(import.meta.dir, "retarget.py"), species, "--output", dir], { stdio: "inherit" });
    const result: Result = JSON.parse(readFileSync(join(dir, "clips.json"), "utf8"));
    const channel = (file: string, count: number) => {
      const bytes = readFileSync(join(dir, file));
      if (bytes.length !== 4 * count) throw new Error(`${id}: ${file} has the wrong channel length`);
      return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    };
    const posture: { angles: [string, number, number, number][] } = JSON.parse(readFileSync(join(dir, "posture.json"), "utf8"));
    const changed = posture.angles.map(row => row[0]);
    const layers = new Map<string, readonly string[]>([["flinch", changed], ["torpor_eat", changed]]);
    for (const action of [combat?.primary, combat?.secondary]) if (action?.bones) {
      layers.set(action.clip, action.bones);
      if (action.alternateClip) layers.set(action.alternateClip, action.bones);
    }
    if (combat?.secondary?.impale && combat.secondary.bones) {
      layers.set("impale_hold", combat.secondary.bones);
      layers.set("impale_out", combat.secondary.bones);
    }
    for (const mode of combat?.modes ?? []) layers.set(mode.clip, bones);
    const clips = result.clips.map(({ name, frames, loop }) => {
      const count = frames * bones.length * 4, rot = channel(name + ".rot.f32", count);
      const mask = layers.get(name);
      if (mask) {
        // Gameplay multiplies these local turns onto a carrier that already has the standing posture.
        const corrected = join("layers", name + ".rot.f32");
        const donor = channel(existsSync(join(dir, corrected)) ? corrected : join("donor", name + ".rot.f32"), count);
        for (const bone of mask) {
          const index = bones.indexOf(bone);
          if (index < 0) throw new Error(`${id}: ${name} names unknown layer bone ${bone}`);
          for (let at = index * 4; at < count; at += bones.length * 4) rot.set(donor.subarray(at, at + 4), at);
        }
      }
      return { id: id + "/" + name, bones: bones.length, frames, loop, rot, root: channel(name + ".root.f32", frames * 3) };
    });
    return { clips, strides: result.strides };
  });
}
