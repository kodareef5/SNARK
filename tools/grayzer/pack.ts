// A native import preserves the articulated plates and the authored distance meshes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Clip, JointTrack } from "../../shared/anim/clip.ts";
import type { PackRig } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { describe } from "../art/materials.ts";
import type { CreatureAsset } from "../art/spec.ts";
import { withMotion, withStatedZones } from "../pack/creature.ts";
import type { SourceLod } from "../pack/write.ts";

interface GrayzerRig {
  names: string[];
  parent: number[];
  rest: number[];
  clips: { name: string; frames: number; loop: boolean }[];
  sockets: { name: string; bone: string; offset: number[] }[];
}

export function bakeGrayzer(id: string, dir: string, spec: CreatureAsset) {
  const work = process.env.GRAYZER_WORK;
  if (!work) throw Error("Prepare the Motion Library with tools/grayzer/build.sh and set GRAYZER_WORK to its intermediate directory");
  const read = (name: string) => Uint8Array.from(readFileSync(join(work, name)));
  const floats = (name: string) => new Float32Array(read(name).buffer);
  const meta: GrayzerRig = JSON.parse(readFileSync(join(dir, "rig.json"), "utf8"));
  const { names, parent, rest } = meta, bones = names.length;
  const clips = meta.clips.map(({ name, frames, loop }): Clip => {
    const data = floats(name + ".track"), n = frames * bones;
    if (data.length !== n * 7) throw Error(name + " track length");
    const joints: JointTrack[] = [], root = new Float32Array(frames * 3);
    for (let bone = 0; bone < bones; bone++) {
      const offsets = bone ? new Float32Array(frames * 3) : root;
      for (let f = 0; f < frames; f++) for (let k = 0; k < 3; k++) offsets[3 * f + k] = data[4 * n + (f * bones + bone) * 3 + k]!;
      if (bone && offsets.some(v => Math.abs(v) > .00008)) joints.push({ bone, offsets });
    }
    return { id: id + "/" + name, frames, loop, bones, joints, root, rot: data.slice(0, n * 4) };
  });
  const sockets = meta.sockets.map(({ name, bone, offset }) => {
    const index = names.indexOf(bone);
    if (index < 0) throw Error("Missing joint for " + name);
    return { name, bone: index, x: offset[0]!, y: offset[1]!, z: offset[2]! };
  });
  const skeleton = spec.skeleton.id;
  const bare: PackRig = { id, skeleton, names, rest, parent, sockets };
  const { faults, material, textures } = describe({ id: id + "/plates", name: "plates", spec: spec.materials!.plates!, dir }, 2048, defaultPalette(), 512);
  const rig = withMotion(withStatedZones(bare, spec, faults), spec, clips, faults);
  const lods = spec.budgets.triangles.map((budget, i): SourceLod => {
    const indices = new Uint32Array(read(i + ".tri").buffer);
    if (indices.length > budget * 3) throw Error("Grayzer level exceeds budget");
    const level = { positions: floats(i + ".pos"), indices, colors: read(i + ".colors"), bones: read(i + ".bones") };
    return i >= spec.flat! ? level : { ...level, normals: floats(i + ".normal"), uvs: floats(i + ".uv"), joints: read(i + ".joints"), weights: floats(i + ".weights") };
  });
  const base = { id, skeleton, rig: id, lods, flat: spec.flat, materials: [material], textures };
  return { faults, clips, rigs: [rig], meshes: [base] };
}
