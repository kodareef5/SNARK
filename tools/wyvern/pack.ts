// A native import preserves the moving membrane joints and the shared distance meshes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Clip, JointTrack } from "../../shared/anim/clip.ts";
import type { PackRig } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { describe } from "../art/materials.ts";
import type { CreatureAsset } from "../art/spec.ts";
import { withMotion, withStatedZones } from "../pack/creature.ts";
import { ROYAL_SCALE } from "../../content/creatures/wyvern.ts";
import type { SourceLod } from "../pack/write.ts";

interface WyvernRig {
  names: string[];
  parent: number[];
  rest: number[];
  clips: { name: string; frames: number; loop: boolean }[];
  sockets: { name: string; bone: string; offset: number[] }[];
}

export function bakeWyvern(id: string, dir: string, spec: CreatureAsset) {
  const work = process.env.WYVERN_WORK;
  if (!work) throw Error("Prepare the Motion Library with tools/wyvern/build.sh and set WYVERN_WORK to its intermediate directory");
  const read = (name: string) => Uint8Array.from(readFileSync(join(work, name)));
  const floats = (name: string) => new Float32Array(read(name).buffer);
  const meta: WyvernRig = JSON.parse(readFileSync(join(dir, "rig.json"), "utf8"));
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
  const { faults, material, textures } = describe({ id: id + "/scales", name: "scales", spec: spec.materials!.scales!, dir }, 2048, defaultPalette(), 512);
  const rig = withMotion(withStatedZones(bare, spec, faults), spec, clips, faults);
  const lods = spec.budgets.triangles.map((budget, i): SourceLod => {
    const indices = new Uint32Array(read(i + ".tri").buffer);
    if (indices.length > budget * 3) throw Error("Wyvern level exceeds budget");
    const level = { positions: floats(i + ".pos"), indices, colors: read(i + ".colors"), bones: read(i + ".bones") };
    return i >= spec.flat! ? level : { ...level, normals: floats(i + ".normal"), uvs: floats(i + ".uv"), joints: read(i + ".joints"), weights: floats(i + ".weights") };
  });
  const base = { id, skeleton, rig: id, lods, flat: spec.flat, materials: [material], textures };
  const rigs = [rig], meshes = [base], all = [...clips];
  for (const [rank, scale] of Object.entries(ROYAL_SCALE)) {
    const key = id + "_" + rank;
    rigs.push(royalRig(rig, key, scale));
    meshes.push({ ...base, id: key, rig: key, lods: lods.map(l => royalSkin(l, scale, rank === "queen")) });
    all.push(...royalClips(clips, key, scale));
  }
  return { faults, clips: all, rigs, meshes };
}

// Each rank has its own physical skin and sockets. Four elements share each size.
// Apply a continuous crest displacement before quantizing, so UV seams stay welded.
function royalSkin(l: SourceLod, scale: number, queen: boolean): SourceLod {
  const v = l.positions.slice();
  const ease = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t*t*(3-2*t); };
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i]!, y = v[i+1]!, z = v[i+2]!;
    const crown = ease((y-4.45)/.53)*ease((1.15-Math.abs(x))/.45)*ease((1.1-z)/.62);
    const barb = ease((-z-5.32)/.88);
    v[i] = scale*x*(1+crown*(queen ? .55 : .18)+barb*.42);
    v[i+1] = scale*(y+crown*(queen ? .36 : .1)+barb*(queen ? .06 : .2));
    v[i+2] = scale*(z-crown*(queen ? .14 : .38)-barb*.1);
  }
  return { ...l, positions: v };
}

function royalRig(r: PackRig, id: string, scale: number): PackRig {
  const g = r.ground!;
  return { ...r, id, rest: r.rest.map(v => v * scale), caps: r.caps!.map((v,i) => i%9 < 2 ? v : v*scale),
    sockets: r.sockets!.filter(s => !/^(seat|rest|grip|knee|sole)/.test(s.name)).map(s => ({ ...s, x: s.x*scale, y: s.y*scale, z: s.z*scale })),
    strides: Object.fromEntries(Object.entries(r.strides!).map(([k,v]) => [k,v*scale])),
    ground: { ...g, probe: g.probe*scale, maxStep: g.maxStep*scale } };
}

function royalClips(clips: Clip[], id: string, scale: number) {
  return clips.filter(c => !/\/(grab|carry|release|torpor_|idle_scratch)/.test(c.id)).map(c => ({
    ...c, id: id + c.id.slice(c.id.indexOf("/")), root: c.root.map(v => v*scale),
    joints: c.joints?.map(t => ({ bone: t.bone, offsets: t.offsets!.map(v => v*scale) })),
  }));
}
