// The Tek Parasaur scan on its own retargeted Parasaur rig.
import { expect, spyOn, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { Assets } from "../../client/core/assets/assets.ts";
import { Characters, writeBones } from "../../client/core/render/characters.ts";
import { BONE_FLOATS, FramePacket, InstanceWriter } from "../../client/core/render/packet.ts";
import { joinClips, sampleClip } from "../../shared/anim/clip.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { buildRig, type Rig } from "../../shared/anim/rigs.ts";
import { solve } from "../../shared/anim/skeleton.ts";
import { skeletonClips } from "../../shared/pack/manifest.ts";
import { fittedSaddleId, parsePack } from "../../shared/pack/pack.ts";
import { GEAR_COUNT, GEAR_WORN } from "../../shared/sim/entities.ts";
import { splitPack } from "../../tools/pack/split.ts";
import { checkFamilySaddles } from "../../tools/art/shared-rig.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { materialsOf, mipsOf } from "../../tools/art/materials.ts";
import { skin } from "../../tools/art/measure.ts";
import { buildPack, unpackMeshes, type SourceLod } from "../../tools/pack/write.ts";
import { artTest, fromArt } from "../fixtures/needs-art.ts";
import { tekBody } from "../fixtures/tek-body.ts";
import { coreRegistry } from "../fixtures/world.ts";

const body = fromArt(() => tekBody("parasaur"));
const folder = new URL("../../assets/source/core/creatures/tek_parasaur/", import.meta.url);

function lowest(rig: Rig, lod: SourceLod, clip: string, frame: number, bones: readonly string[]): number {
  sampleClip(rig.clips.get(clip)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
  const matrices = new Float32Array(rig.bones * BONE_FLOATS), moved = new Float64Array(lod.positions.length);
  writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  skin(lod, matrices, moved);
  const group = bones.map(b => rig.names.indexOf(b));
  let floor = Infinity;
  for (let v = 0; v < lod.bones!.length; v++) if (group.includes(lod.bones![v]!)) floor = Math.min(floor, moved[3 * v + 1]!);
  return floor;
}

test("the Tek Parasaur is a rare Parasaur with its saddle, its own egg and six dyes", () => {
  const registry = coreRegistry(), id = registry.index.get("core:tek_parasaur")!;
  expect(registry.family[id]).toBe(registry.saddleFits[registry.index.get("core:saddle_parasaur")!]!);
  const tek = registry.defs[id]!;
  if (tek.type !== "species") throw new Error("The Tek Parasaur is a species");
  expect(tek.family).toEqual({ base: "core:parasaur", chance: .05, levelScale: 1.2 });
  expect(tek.breeds?.egg).toBe("core:egg_tek_parasaur");
  expect(tek.regions?.map(r => r?.name)).toEqual(["Silver armor", "Steel edges", "Graphite underbody",
    "Fin and crest glass", "Light strips and lenses", "Joint mechanisms"]);
});

artTest("the client streams the Tek's own tracks and its saddle hides the seat fin", () => {
  const { owner, pack, rig } = body;
  const tekRig = pack.header.rigs[0]!, donor = owner.header.rigs[0]!;
  // The Parasaur's joints come first, then the seat fin's.
  expect([tekRig.names!.slice(0, -1), tekRig.parent!.slice(0, -1)]).toEqual([donor.names!, donor.parent!]);
  expect([tekRig.names!.at(-1), tekRig.parent!.at(-1)]).toEqual(["fin_seat", 0]);
  expect(tekRig.rest).not.toEqual(donor.rest);
  expect([...rig.sockets.keys()]).toEqual(donor.sockets!.map(s => s.name));
  const all = [...unpackMeshes(owner), ...unpackMeshes(pack)];
  expect(() => checkFamilySaddles(coreRegistry().defs.filter(d => d !== null), all, [tekRig, donor])).not.toThrow();
  const meshes = all.map(m => ({ ...m, flat: undefined, materials: undefined, textures: undefined, lods: [m.lods.at(-1)!] }));
  const file = buildPack(meshes, pack.palette, joinClips([owner.clips, pack.clips]).clips, [donor, tekRig]);
  const { files, manifest } = splitPack(file, "parasaurs"), boot = parsePack(files[0]!.bytes);
  const ranges = manifest.clips!;
  expect(ranges.map(c => c.rig).sort()).toEqual(["core:parasaur", "core:tek_parasaur"]);
  const tracks = ranges.map(range => skeletonClips(range, files[range.file]!.bytes.subarray(range.at, range.at + range.part.bytes)));
  const reg = coreRegistry(), tek = reg.index.get("core:tek_parasaur")!, base = reg.index.get("core:parasaur")!;
  const assets = new Assets(reg, boot, manifest), draw = new Characters(reg, boot, assets);
  spyOn(assets, "clips").mockImplementation(range => tracks[range]!);
  draw.begin();
  const own = draw.anims[tek]!.rig, native = draw.anims[base]!.rig;
  expect(own.clips.get("walk")!.id).toBe("core:tek_parasaur/walk");
  expect([...own.clips].map(([name, c]) => [name, c.frames, c.loop])).toEqual([...native.clips].map(([name, c]) => [name, c.frames, c.loop]));
  const packet = new FramePacket(), gear = new Uint16Array(GEAR_COUNT), state = new AnimState();
  gear[GEAR_WORN] = reg.index.get("core:saddle_parasaur")!;
  state.grounded = true;
  expect(draw.add(packet, tek, 0, 0, 6, 0, state, 20, null, 0, new Uint8Array(6), 0, gear, 0, 11, false, false)).toBe(true);
  const drawn: string[] = [];
  draw.flush(packet, new InstanceWriter(packet.transient), false, mesh => drawn.push(manifest.meshes[mesh]!.id));
  expect(drawn.sort()).toEqual([fittedSaddleId("core:saddle_parasaur/worn", "core:tek_parasaur"), "core:tek_parasaur"].sort());
  const fin = own.names.indexOf("fin_seat") * BONE_FLOATS;
  expect([0, 4, 8].flatMap(r => Array.from(packet.bones.subarray(fin + r, fin + r + 3)))).toEqual(Array(9).fill(0));
});

artTest("the bind keeps the scan's proportions on the Parasaur's joint directions", async () => {
  const { owner, pack } = body, native = owner.header.rigs[0]!, tek = pack.header.rigs[0]!;
  const plan: { landmarks: Record<string, number[]> } = await Bun.file(new URL("landmarks.json", folder)).json();
  const offset = (rig: typeof tek, a: string, b: string) => {
    const i = 3 * rig.names!.indexOf(a), j = 3 * rig.names!.indexOf(b);
    return [0, 1, 2].map(k => rig.rest[j + k]! - rig.rest[i + k]!);
  };
  const scanned = (a: string, b: string) => Math.hypot(...plan.landmarks[b]!.map((v, k) => v - plan.landmarks[a]![k]!));
  const chain = [["pelvis", "chest"], ["neck_1", "neck_2"], ["tail_2", "tail_3"], ["tail_4", "tail_5"], ["thigh_l", "shank_l"],
    ["shank_l", "hock_l"], ["hock_r", "toes_r"], ["upper_arm_r", "forearm_r"], ["forearm_l", "manus_l"]] as const;
  const scale = Math.hypot(...offset(tek, "pelvis", "chest")) / scanned("pelvis", "chest");
  for (const [a, b] of chain) {
    const mine = offset(tek, a, b), theirs = offset(native, a, b);
    const cosine = mine.reduce((n, v, k) => n + v * theirs[k]!, 0) / Math.hypot(...mine) / Math.hypot(...theirs);
    expect(cosine).toBeGreaterThan(.99999);
    expect(Math.hypot(...mine) / scanned(a, b) / scale).toBeCloseTo(1, 4);
  }
});

artTest("the mirrored scan is one textured draw within the close mesh budget", () => {
  const { pack, mesh } = body;
  const fine = mesh.lods[0]!, head = pack.header.meshes[pack.meshIndex.get(mesh.id)!]!;
  // A section is a material, a first index and a count; the refitted saddle's tack takes the pack's first material.
  expect(head.lods[0]!.sections!.slice(1)).toEqual([0, fine.indices.length]);
  expect(mesh.materials).toHaveLength(1);
  const material = mesh.materials![0]!;
  expect(material).toMatchObject({ id: "core:tek_parasaur/body", emissive: 1.3, glowRegion: 4, glassRegion: 3 });
  expect(mesh.textures![material.base]!.top).toBe(2048);
  expect(mesh.textures![material.normal]!.top).toBe(1024);
  const positions = new Set<string>();
  for (let i = 0; i < fine.positions.length; i += 3) positions.add(fine.positions.subarray(i, i + 3).join(","));
  expect(fine.positions.length / 3).toBeLessThanOrEqual(1.35 * positions.size);
  expect(fine.indices.length / 3).toBeLessThanOrEqual(24000);
});

function boneShare(lod: SourceLod, vertex: number, bone: number): number {
  if (!lod.joints && !lod.weights) return lod.bones![vertex] === bone ? 1 : 0;
  let share = 0;
  for (let k = vertex * 4; k < vertex * 4 + 4; k++) if (lod.joints![k] === bone) share += lod.weights![k]!;
  return share;
}

artTest("the crest rides whole on its root bone down to the farthest body", () => {
  const { mesh, rig } = body, root = rig.names.indexOf("crest_root");
  const fine = mesh.lods[0]!;
  let rigid = 0;
  for (let v = 0; v < fine.bones!.length; v++) {
    if (fine.bones![v] !== root) continue;
    expect(boneShare(fine, v, root)).toBeCloseTo(1, 2);
    rigid++;
  }
  expect(rigid).toBeGreaterThan(300);
  expect(new Set(mesh.lods.at(-1)!.bones!).has(root)).toBe(true);
});

artTest("the seat fin stands full height on a still bone of its own that a saddle hides", () => {
  const { pack, mesh, rig } = body, fin = rig.names.indexOf("fin_seat");
  expect(pack.header.rigs[0]!.saddleHides).toEqual([fin]);
  const fine = mesh.lods[0]!;
  let riders = 0, top = -Infinity;
  for (let v = 0; v < fine.bones!.length; v++) {
    const share = boneShare(fine, v, fin);
    if (share === 0) continue;
    expect(share).toBeCloseTo(1, 2);
    riders++;
    top = Math.max(top, fine.positions[3 * v + 1]!);
  }
  expect(riders).toBeGreaterThan(150);
  // The scanned fin tops out at 3.53 m in the bind.
  expect(top).toBeGreaterThan(3.45);
  // It holds its rest on the pelvis through every clip.
  let turn = 0;
  for (const clip of rig.clips.values()) for (let frame = 0; frame < clip.frames; frame += 4) {
    sampleClip(clip, frame, rig.a);
    turn = Math.max(turn, 1 - Math.abs(rig.a.rot[4 * fin + 3]!));
  }
  expect(turn).toBeLessThan(1e-4);
});

artTest("the Tek's soles stand where the Parasaur's do and the planted foot holds", () => {
  const { mesh, rig, owner } = body;
  const base = buildRig(owner.header.rigs[0]!, owner.clips)!;
  const native = unpackMeshes(owner).find(m => m.id === "core:parasaur")!.lods[0]!;
  for (const side of ["l", "r"]) {
    const feet = [`toes_${side}`];
    expect(Math.abs(lowest(rig, mesh.lods[0]!, "idle", 0, feet) - lowest(base, native, "idle", 0, feet))).toBeLessThan(.02);
  }
  const clip = rig.clips.get("walk")!, toe = rig.names.indexOf("toes_l"), stride = rig.strides.get("walk")!;
  const at = (frame: number) => {
    expect(lowest(rig, mesh.lods[0]!, "walk", frame, ["toes_l"])).toBeLessThan(.04);
    return [rig.solved.pos[3 * toe]!, rig.solved.pos[3 * toe + 2]! + frame * stride / clip.frames];
  };
  const a = at(2), b = at(14);
  expect(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!)).toBeLessThan(.03);
});

artTest("one dye owns most painted texels and the strips and glass stay lit at 256", async () => {
  const [asset] = await findAssets(fileURLToPath(folder));
  const material = materialsOf(asset!).find(m => m.name === "body")!;
  const mask = mipsOf(material, "mask", material.spec.tops!.mask!)[8]!;
  const optics = mipsOf(material, "mask2", material.spec.tops!.mask2!)[8]!;
  let painted = 0, owned = 0, glass = 0, light = 0;
  for (let i = 0; i < mask.length; i += 4) {
    const dyes = [mask[i]!, mask[i + 1]!, mask[i + 2]!, optics[i]!, optics[i + 1]!, optics[i + 2]!];
    const sum = dyes.reduce((n, weight) => n + weight, 0);
    if (sum > 0) painted++;
    if (sum >= .75 * 255 && Math.max(...dyes) >= .70 * 255) owned++;
    if (optics[i]! > 128) glass++;
    if (optics[i + 1]! > 128) light++;
  }
  expect(owned / painted).toBeGreaterThanOrEqual(.85);
  expect(glass / painted).toBeGreaterThan(.02);
  expect(light / painted).toBeGreaterThan(.005);
});
