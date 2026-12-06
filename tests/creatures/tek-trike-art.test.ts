import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { writeBones } from "../../client/core/render/characters.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { solve } from "../../shared/anim/skeleton.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { materialsOf, mipsOf } from "../../tools/art/materials.ts";
import { skin } from "../../tools/art/measure.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { bindHash, unpackMeshes } from "../../tools/pack/write.ts";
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

artTest("the scan uses the native bind and stands on the four Trike soles", () => {
  const { owner, mesh, rig } = body;
  expect(mesh.sharedRig).toEqual({ id: "core:trike", bind: bindHash(owner.header.rigs[0]!) });
  const native = unpackMeshes(owner).find(m => m.id === "core:trike")!.lods[0]!;
  const scan = mesh.lods[0]!;
  for (const toe of rig.feet) {
    const leg = [toe, rig.parent[toe]!, ...rig.names.flatMap((_, b) => rig.parent[b] === toe ? [b] : [])];
    const floor = (lod: typeof scan) => Math.min(...leg.map(j => jointBounds(lod, j).min[1]!));
    expect(Math.abs(floor(scan) - floor(native))).toBeLessThanOrEqual(.02);
  }
});

artTest("the mirrored scan fits the close mesh budget in one textured draw", () => {
  const { pack, mesh } = body;
  const fine = mesh.lods[0]!, head = pack.header.meshes[pack.meshIndex.get(mesh.id)!]!;
  expect(head.lods[0]!.sections).toEqual([0, 0, fine.indices.length]);
  expect(mesh.materials).toHaveLength(1);
  const material = mesh.materials![0]!;
  expect(material).toMatchObject({ id: "core:tek_trike/body", emissive: 1.3, glowRegion: 4, glassRegion: 3 });
  for (const slot of [material.base, material.normal]) expect(mesh.textures![slot]!.top).toBe(2048);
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
  const cheek = [-.809, 1.507, 1.324];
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
