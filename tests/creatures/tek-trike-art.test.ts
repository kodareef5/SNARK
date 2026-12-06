import { expect, spyOn, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { Assets } from "../../client/core/assets/assets.ts";
import { Characters, writeBones } from "../../client/core/render/characters.ts";
import { BONE_FLOATS, FramePacket, InstanceWriter } from "../../client/core/render/packet.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { GEAR_COUNT, GEAR_WORN } from "../../shared/sim/entities.ts";
import { skeletonClips } from "../../shared/pack/manifest.ts";
import { parsePack, type PackRig } from "../../shared/pack/pack.ts";
import { splitPack } from "../../tools/pack/split.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { creatureAnims } from "../../shared/anim/creature.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { slotsOf } from "../../shared/content/slots.ts";
import { checkClipSource } from "../../tools/art/shared-rig.ts";
import { solve } from "../../shared/anim/skeleton.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { materialsOf, mipsOf } from "../../tools/art/materials.ts";
import { skin } from "../../tools/art/measure.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { buildPack, unpackMeshes } from "../../tools/pack/write.ts";
import { artTest, fromArt } from "../fixtures/needs-art.ts";
import { jointBounds, tekBody } from "../fixtures/tek-body.ts";
import { coreRegistry } from "../fixtures/world.ts";

const body = fromArt(() => tekBody("trike"));

test("the Tek Trike uses the Trike saddle, charge and its own egg", () => {
  const registry = coreRegistry(), id = registry.index.get("core:tek_trike")!;
  const host = registry.saddleFits[registry.index.get("core:saddle_trike")!]!;
  expect(registry.family[id]).toBe(host);
  const family = registry.defs[host]!, tek = registry.defs[id]!;
  expect(tek.type === "species" && tek.combat?.charge).toEqual(family.type === "species" && family.combat?.charge);
  expect(tek.type === "species" && tek.breeds?.egg).toBe("core:egg_tek_trike");
});

artTest("the Tek owns its bind and plays the Trike tracks on its four soles", () => {
  const { owner, pack, mesh, rig } = body;
  const tek = pack.header.rigs[0]!, donor = owner.header.rigs[0]!;
  expect(tek.clipSource).toBe(donor.id);
  expect(tek.sharedWorn).toEqual(["core:saddle_trike/worn"]);
  expect([mesh.rig, mesh.sharedRig, pack.header.clips.length]).toEqual([tek.id, undefined, 0]);
  expect([tek.names, tek.parent]).toEqual([donor.names, donor.parent]);
  expect(tek.rest).not.toEqual(donor.rest);
  const saddle = unpackMeshes(owner).filter(m => m.id.endsWith("/worn"));
  expect(() => checkClipSource(tek, donor, saddle)).not.toThrow();
  const chest = tek.names!.indexOf("chest");
  const moved = { ...tek, rest: [...tek.rest] };
  moved.rest[3 * chest + 1]! += .02;
  expect(() => checkClipSource(moved, donor, saddle)).toThrow("chest has a different bind");
  const rigs = buildRigs([donor, tek], owner.clips);
  const registry = coreRegistry(), kind = registry.index.get(tek.id)!;
  const anim = creatureAnims(registry, d => rigs.get(d.mesh))[kind]!;
  expect(anim.rig.id).toBe(tek.id);
  expect(anim.rig.clips.get("walk")).toBe(rigs.get(donor.id)!.clips.get("walk"));
  const slots = slotsOf(registry.defs.filter(d => d !== null)).filter(s => s.owner === tek.id);
  expect(slots.find(s => s.slot === "rig")?.id).toBe(tek.id);
  expect(slots.find(s => s.slot === "clip" && s.key === "walk")?.id).toBe(donor.id + "/walk");
  expect([...rig.sockets.keys()]).toEqual(donor.sockets!.map(s => s.name));
  expect(rig.feet).toEqual(donor.feet!);
  expect(rig.ragdoll?.limp).toBe(donor.ragdoll!.limp);
  expect(tek.hitSurfaces?.length).toBe(donor.hitSurfaces!.length);
  const native = unpackMeshes(owner).find(m => m.id === "core:trike")!.lods[0]!;
  const scan = mesh.lods[0]!;
  for (const toe of rig.feet) {
    const leg = [toe, rig.parent[toe]!, ...rig.names.flatMap((_, b) => rig.parent[b] === toe ? [b] : [])];
    const floor = (lod: typeof scan) => Math.min(...leg.map(j => jointBounds(lod, j).min[1]!));
    expect(Math.abs(floor(scan) - floor(native))).toBeLessThanOrEqual(.02);
  }
});

artTest("the packed tail follows scan lengths and the legs keep their native offsets", async () => {
  const { owner, pack } = body, native = owner.header.rigs[0]!, tek = pack.header.rigs[0]!;
  const file = new URL("../../assets/source/core/creatures/tek_trike/landmarks.json", import.meta.url);
  const plan: { landmarks: Record<string, number[]>; sizePairs: [string, string][] } = await Bun.file(file).json();
  const scanLength = (a: string, b: string) => Math.hypot(...plan.landmarks[b]!.map((p, i) => p - plan.landmarks[a]![i]!));
  const segment = (rig: PackRig, a: string, b: string) => {
    const start = 3 * rig.names!.indexOf(a), end = 3 * rig.names!.indexOf(b);
    return [0, 1, 2].map(i => rig.rest[end + i]! - rig.rest[start + i]!);
  };
  let measured = 0, squared = 0;
  for (const [a, b] of plan.sizePairs) {
    const length = scanLength(a, b);
    measured += length * Math.hypot(...segment(native, a, b));
    squared += length * length;
  }
  for (const [a, b] of [["body", "neck"], ["neck", "skull"], ["tail_1", "tail_2"], ["tail_2", "tail_3"], ["tail_3", "tail_tip"]] as const) {
    const offset = segment(native, a, b), ratio = scanLength(a, b) * (measured / squared) / Math.hypot(...offset);
    segment(tek, a, b).forEach((value, i) => expect(value).toBeCloseTo(offset[i]! * ratio, 4));
  }
  for (const end of ["back", "front"]) for (const side of ["l", "r"]) {
    const a = `${end}_foot_${side}`, b = `${end}_toes_${side}`, offset = segment(native, a, b);
    segment(tek, a, b).forEach((value, i) => expect(value).toBeCloseTo(offset[i]!, 4));
  }
});

artTest("one streamed Trike clip range drives both rigs and draws the base saddle", () => {
  const { pack, owner } = body;
  const meshes = [...unpackMeshes(owner), ...unpackMeshes(pack)].map(m => ({
    ...m, flat: undefined, materials: undefined, textures: undefined, lods: [m.lods.at(-1)!],
  }));
  const rigs = [...owner.header.rigs, ...pack.header.rigs];
  const file = buildPack(meshes, pack.palette, owner.clips.clips, rigs);
  const { files, manifest } = splitPack(file, "trikes"), boot = parsePack(files[0]!.bytes);
  expect(manifest.clips!.map(c => c.rig)).toEqual(["core:trike"]);
  const range = manifest.clips![0]!;
  const tracks = skeletonClips(range, files[range.file]!.bytes.subarray(range.at, range.at + range.part.bytes));
  const reg = coreRegistry(), tek = reg.index.get("core:tek_trike")!, base = reg.index.get("core:trike")!;
  const assets = new Assets(reg, boot, manifest), draw = new Characters(reg, boot, assets);
  const fetch = spyOn(assets, "clips").mockReturnValue(tracks);
  draw.begin();
  expect(fetch.mock.calls).toEqual([[0], [0]]);
  expect(draw.anims[base]!.rig.id).toBe("core:trike");
  expect(draw.anims[tek]!.rig.id).toBe("core:tek_trike");
  expect(draw.anims[tek]!.rig.clips.get("walk")).toBe(draw.anims[base]!.rig.clips.get("walk"));
  const packet = new FramePacket(), gear = new Uint16Array(GEAR_COUNT), state = new AnimState();
  gear[GEAR_WORN] = reg.index.get("core:saddle_trike")!;
  state.grounded = true;
  expect(draw.add(packet, tek, 0, 0, 6, 0, state, 20, null, 0, new Uint8Array(6), 0, gear, 0, 11, false, false)).toBe(true);
  const drawn: string[] = [];
  draw.flush(packet, new InstanceWriter(packet.transient), false, mesh => drawn.push(manifest.meshes[mesh]!.id));
  expect(drawn.sort()).toEqual(["core:saddle_trike/worn", "core:tek_trike"]);
});

artTest("the mirrored scan fits the close mesh budget in one textured draw", () => {
  const { pack, mesh } = body;
  const fine = mesh.lods[0]!, head = pack.header.meshes[pack.meshIndex.get(mesh.id)!]!;
  expect(head.lods[0]!.sections).toEqual([0, 0, fine.indices.length]);
  expect(mesh.materials).toHaveLength(1);
  const material = mesh.materials![0]!;
  expect(material).toMatchObject({ id: "core:tek_trike/body", emissive: 1.3, glowRegion: 4, glassRegion: 3 });
  expect(mesh.textures![material.base]!.top).toBe(2048);
  expect(mesh.textures![material.normal]!.top).toBe(1024);
  for (const slot of [material.mro, material.mask, material.mask2, material.layer]) expect(slot).toBeGreaterThanOrEqual(0);
  const positions = new Set<string>();
  for (let i = 0; i < fine.positions.length; i += 3) positions.add(fine.positions.subarray(i, i + 3).join(","));
  expect(fine.positions.length / 3).toBeLessThanOrEqual(1.35 * positions.size);
  expect(fine.indices.length / 3).toBeLessThanOrEqual(32000);
  const handedness = new Set(fine.tangents!.filter((_, i) => i % 4 === 3));
  expect(handedness).toEqual(new Set([-1, 1]));
});

artTest("the packed map has occlusion and each damage layer marks its own texels", () => {
  const picture = (role: string) => readPicture(fileURLToPath(new URL(
    `../../assets/source/core/creatures/tek_trike/tex/body_${role}.png`, import.meta.url)));
  const orm = picture("packed");
  let dark = false, light = false;
  for (let i = 0; i < orm.data.length; i += orm.channels) {
    dark ||= orm.data[i]! < 128;
    light ||= orm.data[i]! > 200;
  }
  expect(dark && light).toBe(true);
  const hurt = picture("hurt"), decay = picture("decay");
  expect([hurt.width, hurt.height, hurt.channels]).toEqual([decay.width, decay.height, 4]);
  expect(decay.channels).toBe(4);
  let scratched = 0, corroded = 0, overlap = 0;
  for (let i = 3; i < hurt.data.length; i += 4) {
    if (hurt.data[i]) scratched++;
    if (decay.data[i]) corroded++;
    if (hurt.data[i] && decay.data[i]) overlap++;
  }
  expect(scratched).toBeGreaterThan(0);
  expect(corroded).toBeGreaterThan(0);
  expect(overlap).toBe(0);
});

artTest("the two brow horns hold their length during the native attack", () => {
  const { rig, mesh } = body, fine = mesh.lods[0]!;
  const attack = rig.clips.get("attack")!;
  sampleClip(attack, Math.floor(attack.frames / 2), rig.a);
  solve(rig, rig.a, rig.solved);
  const matrices = new Float32Array(rig.bones * BONE_FLOATS);
  writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  const posed = new Float64Array(fine.positions.length);
  skin(fine, matrices, posed);
  for (const name of ["horn_l", "horn_r"]) {
    const joint = rig.names.indexOf(name);
    let root = -1, tip = -1;
    for (let v = 0; v < fine.bones!.length; v++) {
      if (fine.bones![v] !== joint) continue;
      if (root < 0 || fine.positions[v * 3 + 2]! < fine.positions[root * 3 + 2]!) root = v;
      if (tip < 0 || fine.positions[v * 3 + 2]! > fine.positions[tip * 3 + 2]!) tip = v;
    }
    const length = (p: ArrayLike<number>) => Math.hypot(...[0, 1, 2].map(k => p[tip * 3 + k]! - p[root * 3 + k]!));
    const rest = length(fine.positions);
    expect(rest).toBeGreaterThan(.5);
    expect(Math.abs(length(posed) / rest - 1)).toBeLessThan(.02);
  }
});

artTest("the far body carries the two brows, the nose horn, the frill and tail tip", () => {
  const { mesh, rig } = body;
  const bones = new Set(mesh.lods.at(-1)!.bones!);
  for (const name of ["frill_l", "frill_r", "horn_l", "horn_r", "horn_nose", "tail_tip"]) {
    expect(bones.has(rig.names.indexOf(name))).toBe(true);
  }
});

artTest("the cheek insert stays with the skull when the foreleg folds", () => {
  const { mesh, rig } = body, fine = mesh.lods[0]!;
  const cheek = [-.78991, 1.50256, 1.25433];
  let nearest = Infinity, face = 0;
  for (let i = 0; i < fine.indices.length; i += 3) {
    const distance = Math.hypot(...cheek.map((at, axis) => {
      const coord = (k: number) => fine.positions[3 * fine.indices[i + k]! + axis]!;
      return (coord(0) + coord(1) + coord(2)) / 3 - at;
    }));
    if (distance < nearest) { nearest = distance; face = i; }
  }
  expect(nearest).toBeLessThan(.01);
  for (const vertex of fine.indices.subarray(face, face + 3)) {
    expect(rig.names[fine.bones![vertex]!]).toBe("skull");
  }
});

artTest("the normal cook reads its independently softened mips", async () => {
  const dir = fileURLToPath(new URL("../../assets/source/core/creatures/tek_trike/", import.meta.url));
  const [asset] = await findAssets(dir);
  const material = materialsOf(asset!).find(m => m.name === "body")!;
  const mips = mipsOf(material, "normal", 1024);
  for (const side of [64, 1024]) {
    const p = readPicture(dir + `tex/normal/${side}.png`);
    const mip = mips[Math.log2(side)]!;
    for (let sample = 0; sample < side * side; sample += 503) {
      for (let c = 0; c < 3; c++) expect(mip[sample * 4 + c]).toBe(p.data[sample * p.channels + c]);
    }
  }
});

artTest("the frill's metal rims stay outside the glass at every mip", async () => {
  const dir = fileURLToPath(new URL("../../assets/source/core/creatures/tek_trike/", import.meta.url));
  const [asset] = await findAssets(dir);
  const material = materialsOf(asset!).find(m => m.name === "body")!;
  const mips = mipsOf(material, "mask2", 512);
  // These points mark the upper notch, the lower rim and the silver tab on the far casting.
  for (const [level, rgba] of mips.entries()) {
    const side = 2 ** level;
    for (const [u, v] of [[.337867, .678060], [.336202, .746146], [.29627126, .62526990]] as const) {
      const x = Math.floor(u * side - .5), y = Math.floor(v * side - .5);
      for (const row of [y, y + 1]) for (const col of [x, x + 1]) {
        const i = 4 * (((row + side) % side) * side + (col + side) % side);
        expect(rgba[i]).toBe(0);
        expect(rgba[i + 1]).toBe(0);
      }
    }
  }
  const at = (u: number, v: number) => 4 * (Math.floor(v * 512) * 512 + Math.floor(u * 512));
  expect(mips.at(-1)![at(.952828, .106094)]).toBeGreaterThan(128);
  expect(mips.at(-1)![at(.248903, .788077) + 1]).toBeGreaterThan(128);
});
