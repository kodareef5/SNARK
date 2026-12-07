import { expect, spyOn, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { nearestTriangle } from "../../client/core/assets/look.ts";
import { Assets } from "../../client/core/assets/assets.ts";
import { Characters, writeBones } from "../../client/core/render/characters.ts";
import { BONE_FLOATS, FramePacket, InstanceWriter } from "../../client/core/render/packet.ts";
import { AnimState, LAYER_EAT, LAYER_FLINCH } from "../../shared/anim/pose.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { GEAR_COUNT, GEAR_WORN } from "../../shared/sim/entities.ts";
import { skeletonClips } from "../../shared/pack/manifest.ts";
import { parsePack, type PackRig } from "../../shared/pack/pack.ts";
import { splitPack } from "../../tools/pack/split.ts";
import { Pose, joinClips, sampleClip } from "../../shared/anim/clip.ts";
import { creatureAnims, creaturePose, speciesAnim } from "../../shared/anim/creature.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { fillSlot, slotsOf } from "../../shared/content/slots.ts";
import { checkFamilySaddles } from "../../tools/art/shared-rig.ts";
import { quatMul, quatRotate } from "../../shared/math/quat.ts";
import { solve } from "../../shared/anim/skeleton.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { materialsOf, mipsOf } from "../../tools/art/materials.ts";
import { skin } from "../../tools/art/measure.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { buildPack, unpackMeshes } from "../../tools/pack/write.ts";
import { artTest, fromArt } from "../fixtures/needs-art.ts";
import { tekBody } from "../fixtures/tek-body.ts";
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

artTest("the Tek owns its tracks, rig and contacts and wears the family saddle", () => {
  const { owner, pack, mesh, rig } = body;
  const tek = pack.header.rigs[0]!, donor = owner.header.rigs[0]!;
  expect([mesh.rig, mesh.sharedRig]).toEqual([tek.id, undefined]);
  expect([tek.names, tek.parent]).toEqual([donor.names, donor.parent]);
  expect(tek.rest).not.toEqual(donor.rest);
  const registry = coreRegistry(), kind = registry.index.get(tek.id)!;
  const defs = registry.defs.filter(d => d !== null);
  const saddle = unpackMeshes(owner).filter(m => m.id.endsWith("/worn"));
  expect(() => checkFamilySaddles(defs, saddle, [tek, donor])).not.toThrow();
  const moved = { ...tek, rest: [...tek.rest] };
  moved.rest[3 * tek.names!.indexOf("chest") + 1]! += .02;
  expect(() => checkFamilySaddles(defs, saddle, [moved, donor])).toThrow("chest has a different bind");
  const rigs = buildRigs([donor, tek], joinClips([owner.clips, pack.clips]));
  const anim = creatureAnims(registry, d => rigs.get(d.mesh))[kind]!;
  expect(anim.rig.id).toBe(tek.id);
  expect([...anim.rig.clips].map(([name, c]) => [name, c.frames, c.loop])).toEqual(
    [...rigs.get(donor.id)!.clips].map(([name, c]) => [name, c.frames, c.loop]));
  const walk = slotsOf(defs).find(s => s.owner === tek.id && s.slot === "clip" && s.key === "walk")!;
  expect(walk.id).toBe(tek.id + "/walk");
  expect(fillSlot(walk, (_, id) => owner.clips.index.has(id)).id).toBe(donor.id + "/walk");
  expect([...rig.sockets.keys()]).toEqual(donor.sockets!.map(s => s.name));
  expect(rig.feet).toEqual(donor.feet!);
  expect(rig.ragdoll?.limp).toBe(donor.ragdoll!.limp);
  expect(tek.hitSurfaces?.length).toBe(donor.hitSurfaces!.length);
});

artTest("the packed bind uses the measured segments on the native axes", async () => {
  const { owner, pack } = body, native = owner.header.rigs[0]!, tek = pack.header.rigs[0]!;
  const file = new URL("../../assets/source/core/creatures/tek_trike/landmarks.json", import.meta.url);
  const plan: { legLengths: string; landmarks: Record<string, number[]>; sizePairs: [string, string][] } = await Bun.file(file).json();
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
    const ratio = plan.legLengths === "scan" ? scanLength(a, b) * (measured / squared) / Math.hypot(...offset) : 1;
    segment(tek, a, b).forEach((value, i) => expect(value).toBeCloseTo(offset[i]! * ratio, 4));
  }
});

artTest("the client streams separate tracks and draws the base saddle on the Tek", () => {
  const { pack, owner } = body;
  const meshes = [...unpackMeshes(owner), ...unpackMeshes(pack)].map(m => ({
    ...m, flat: undefined, materials: undefined, textures: undefined, lods: [m.lods.at(-1)!],
  }));
  const rigs = [...owner.header.rigs, ...pack.header.rigs];
  const file = buildPack(meshes, pack.palette, joinClips([owner.clips, pack.clips]).clips, rigs);
  const { files, manifest } = splitPack(file, "trikes"), boot = parsePack(files[0]!.bytes);
  const ranges = manifest.clips!;
  expect(ranges.map(c => c.rig).sort()).toEqual(["core:tek_trike", "core:trike"]);
  const tracks = ranges.map(range => skeletonClips(range, files[range.file]!.bytes.subarray(range.at, range.at + range.part.bytes)));
  const reg = coreRegistry(), tek = reg.index.get("core:tek_trike")!, base = reg.index.get("core:trike")!;
  const assets = new Assets(reg, boot, manifest), draw = new Characters(reg, boot, assets);
  const fetch = spyOn(assets, "clips").mockImplementation(range => tracks[range]!);
  draw.begin();
  expect(fetch.mock.calls.map(call => call[0]).sort()).toEqual([0, 1]);
  expect(draw.anims[base]!.rig.id).toBe("core:trike");
  expect(draw.anims[tek]!.rig.id).toBe("core:tek_trike");
  expect(draw.anims[tek]!.rig.clips.get("walk")!.id).toBe("core:tek_trike/walk");
  expect(draw.anims[base]!.rig.clips.get("walk")!.id).toBe("core:trike/walk");
  const packet = new FramePacket(), gear = new Uint16Array(GEAR_COUNT), state = new AnimState();
  gear[GEAR_WORN] = reg.index.get("core:saddle_trike")!;
  state.grounded = true;
  expect(draw.add(packet, tek, 0, 0, 6, 0, state, 20, null, 0, new Uint8Array(6), 0, gear, 0, 11, false, false)).toBe(true);
  const drawn: string[] = [];
  draw.flush(packet, new InstanceWriter(packet.transient), false, mesh => drawn.push(manifest.meshes[mesh]!.id));
  expect(drawn.sort()).toEqual(["core:saddle_trike/worn", "core:tek_trike"]);
});

artTest("the idle matches the straightened scan and the skull adds only pitch", async () => {
  const { rig, owner } = body;
  const file = new URL("../../assets/source/core/creatures/tek_trike/landmarks.json", import.meta.url);
  const plan = await Bun.file(file).json();
  for (const [gait, stride] of Object.entries<number>(plan.posture.strides)) {
    expect(rig.strides.get(gait)).toBeCloseTo(stride, 4);
  }
  const { tail_2: a, tail_3: b, skull, bill } = plan.landmarks;
  const pitch = (dy: number, dz: number) => Math.atan2(dy, Math.abs(dz)) * 180 / Math.PI;
  sampleClip(rig.clips.get("idle")!, 0, rig.a);
  solve(rig, rig.a, rig.solved);
  const at = 3 * rig.names.indexOf("tail_2"), end = 3 * rig.names.indexOf("tail_3"), p = rig.solved.pos;
  expect(Math.abs(pitch(p[end + 1]! - p[at + 1]!, p[end + 2]! - p[at + 2]!) - pitch(b[1] - a[1], b[2] - a[2]))).toBeLessThan(.5);
  const joint = rig.names.indexOf("skull"), native = owner.header.rigs[0]!.rest;
  const axis = (plan.segments.skull[2] as number[]).map((v, i) => v - native[3 * joint + i]!);
  const head = new Float64Array(3);
  quatRotate(rig.solved.rot, joint * 4, axis[0]!, axis[1]!, axis[2]!, head, 0);
  const horizontal = Math.hypot(bill[0] - skull[0], bill[2] - skull[2]);
  expect(Math.abs(pitch(head[1]!, Math.hypot(head[0]!, head[2]!)) - pitch(bill[1] - skull[1], horizontal))).toBeLessThan(.5);
  const localBias = (clip: string, frame: number) => {
    const i = (frame * rig.bones + rig.names.indexOf("skull")) * 4;
    const original = owner.clips.clips[owner.clips.index.get("core:trike/" + clip)!]!.rot.slice(i, i + 4);
    const conjugate = original.map((value, k) => k === 3 ? value : -value);
    const q = new Float64Array(4);
    quatMul(q, 0, rig.clips.get(clip)!.rot, i, conjugate, 0);
    return q[3]! < 0 ? q.map(v => -v) : q;
  };
  const idle = localBias("idle", 0), walk = localBias("walk", 10);
  expect(Math.abs(idle[0]!)).toBeGreaterThan(.01);
  expect(Math.hypot(idle[1]!, idle[2]!)).toBeLessThan(.0002);
  expect(Math.hypot(...walk.map((v, i) => v - idle[i]!))).toBeLessThan(.001);
});

artTest("a layered attack or reaction adds its turn to the Tek stance once", () => {
  const { rig, owner } = body, reg = coreRegistry();
  const anim = speciesAnim(reg, reg.index.get(rig.id)!, rig);
  const base = new Pose(rig.bones), play = new Pose(rig.bones);
  const frame = 10, wanted = new Float64Array(4);
  creaturePose(anim, new AnimState(), frame, base);
  for (const name of ["attack", "flinch", "torpor_eat"]) {
    const state = new AnimState();
    if (name === "attack") state.action = ACT_SWING;
    else state.layer = name === "flinch" ? LAYER_FLINCH : LAYER_EAT;
    creaturePose(anim, state, frame, play);
    const original = owner.clips.clips[owner.clips.index.get("core:trike/" + name)!]!;
    for (const bone of name === "attack" ? ["neck", "skull", "jaw"] : ["skull", "tail_2"]) {
      const i = rig.names.indexOf(bone) * 4;
      quatMul(wanted, 0, base.rot, i, original.rot, frame * rig.bones * 4 + i);
      const agreement = wanted.reduce((dot, q, k) => dot + q * play.rot[i + k]!, 0);
      expect(Math.abs(agreement)).toBeGreaterThan(.999999);
    }
  }
});

artTest("the planted front foot stays on the floor as the Tek walks forward", () => {
  const { rig, mesh } = body;
  const clip = rig.clips.get("walk")!, toe = rig.names.indexOf("front_toes_l");
  const group = [toe, rig.parent[toe]!, rig.names.indexOf("front_pad_l")];
  const lod = mesh.lods[0]!, matrices = new Float32Array(rig.bones * BONE_FLOATS), moved = new Float64Array(lod.positions.length);
  const contact = (frame: number) => {
    sampleClip(clip, frame, rig.a);
    solve(rig, rig.a, rig.solved);
    writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
    skin(lod, matrices, moved);
    let floor = Infinity;
    for (let v = 0; v < lod.bones!.length; v++) if (group.includes(lod.bones![v]!)) floor = Math.min(floor, moved[3 * v + 1]!);
    expect(floor).toBeGreaterThanOrEqual(0);
    expect(floor).toBeLessThan(.03);
    return [rig.solved.pos[3 * toe]!, rig.solved.pos[3 * toe + 2]! + frame * rig.strides.get("walk")! / clip.frames];
  };
  const a = contact(2), b = contact(11);
  expect(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!)).toBeLessThan(.015);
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
  const cheek = [-.78639, 1.65109, 1.25451];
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

artTest("the centre pane and its two crests follow the scan in the packed bind", async () => {
  const file = new URL("../../assets/source/core/creatures/tek_trike/landmarks.json", import.meta.url);
  const { frillProbes } = await Bun.file(file).json();
  for (const origin of frillProbes.origins) {
    const lod = body.mesh.lods[0]!, d = frillProbes.direction, distance = new Float64Array(1);
    nearestTriangle(lod.positions, lod.indices, origin[0], origin[1], origin[2], d[0], d[1], d[2], distance);
    expect(Math.abs(distance[0]! - frillProbes.scanDistance)).toBeLessThan(.01);
  }
});

artTest("the centre pane has the scan's cell walls at three heights", () => {
  const lod = body.mesh.lods[0]!, p = lod.positions, uv = lod.uvs!;
  const image = readPicture(fileURLToPath(new URL(
    "../../assets/source/core/creatures/tek_trike/tex/body_base.png", import.meta.url)));
  function greenAt([x, y, z]: readonly [number, number, number]): number {
    const face = nearestTriangle(p, lod.indices, x, y, z + .015, 0, 0, -1, new Float64Array(1));
    expect(face).toBeGreaterThanOrEqual(0);
    const a = lod.indices[face]!, b = lod.indices[face + 1]!, c = lod.indices[face + 2]!;
    const abx = p[3 * b]! - p[3 * a]!, aby = p[3 * b + 1]! - p[3 * a + 1]!;
    const acx = p[3 * c]! - p[3 * a]!, acy = p[3 * c + 1]! - p[3 * a + 1]!;
    const dx = x - p[3 * a]!, dy = y - p[3 * a + 1]!, det = abx * acy - aby * acx;
    const wb = (dx * acy - dy * acx) / det, wc = (abx * dy - aby * dx) / det;
    const at = (k: number) => (1 - wb - wc) * uv[2 * a + k]! + wb * uv[2 * b + k]! + wc * uv[2 * c + k]!;
    const col = Math.floor(at(0) * image.width), row = Math.floor(at(1) * image.height);
    return image.data[(row * image.width + col) * image.channels + 1]!;
  }
  // The source JPEG's cyan walls exceed their neighbouring cell interiors by 104–171 green levels.
  const pairs = [
    [[.101079, 3.131827, 1.166955], [.098526, 3.143417, 1.160590]],
    [[.033529, 2.981099, 1.245588], [.020034, 2.988643, 1.240336]],
    [[.068227, 2.771729, 1.369239], [.059317, 2.762303, 1.374153]],
  ] as const;
  for (const [wall, cell] of pairs) expect(greenAt(wall) - greenAt(cell)).toBeGreaterThan(30);
});

artTest("the hip overlap and wrist close against the scan at mid-stride", () => {
  const { rig, mesh } = body, fine = mesh.lods[0]!;
  sampleClip(rig.clips.get("walk")!, 9, rig.a);
  solve(rig, rig.a, rig.solved);
  const matrices = new Float32Array(rig.bones * BONE_FLOATS);
  writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  const points = new Float64Array(fine.positions.length);
  skin(fine, matrices, points);
  // Each ray starts 25 cm from the scanned joint surface.
  const rays = [
    [.554525, 1.303002, -2.398531, -.790082, -.156000, -.592819],
    [.725628, 1.268875, -2.488030, -.969778, -.119209, -.212886],
    [-.746641, .657321, .907863, -.918993, -.213987, -.331151],
  ] as const;
  for (const [x, y, z, dx, dy, dz] of rays) {
    const hit = new Float64Array(1);
    nearestTriangle(points, fine.indices, x, y, z, dx, dy, dz, hit);
    expect(Math.abs(hit[0]! - .25)).toBeLessThan(.03);
  }
});

artTest("the frill's metal rims stay outside the glass at every mip", async () => {
  const dir = fileURLToPath(new URL("../../assets/source/core/creatures/tek_trike/", import.meta.url));
  const [asset] = await findAssets(dir);
  const material = materialsOf(asset!).find(m => m.name === "body")!;
  const mips = mipsOf(material, "mask2", body.mesh.textures![body.mesh.materials![0]!.mask2]!.top);
  // Source rays mark the upper centre notch, the diagonal rim and the silver tab.
  const metal = [[.418819, .330309], [.857765, .873198], [.050716, .925603]] as const;
  for (const [level, rgba] of mips.entries()) {
    const side = 2 ** level;
    for (const [u, v] of metal) {
      const x = Math.floor(u * side - .5), y = Math.floor(v * side - .5);
      for (const row of [y, y + 1]) for (const col of [x, x + 1]) {
        const i = 4 * (((row + side) % side) * side + (col + side) % side);
        expect(rgba[i]).toBe(0);
      }
    }
  }
  const at = (u: number, v: number) => 4 * (Math.floor(v * 512) * 512 + Math.floor(u * 512));
  expect(mips[9]![at(.821498, .857222)]).toBeGreaterThan(128);
  expect(mips[9]![at(.854250, .922717) + 1]).toBeGreaterThan(128);
});

artTest("a single dye owns most painted texels and the lamps hold their colour", async () => {
  const dir = fileURLToPath(new URL("../../assets/source/core/creatures/tek_trike/", import.meta.url));
  const [asset] = await findAssets(dir);
  const material = materialsOf(asset!).find(m => m.name === "body")!;
  const mask = mipsOf(material, "mask", material.spec.tops!.mask!);
  const optics = mipsOf(material, "mask2", material.spec.tops!.mask2!);
  const a = mask[8]!, b = optics[8]!;
  let painted = 0, owned = 0;
  for (let i = 0; i < a.length; i += 4) {
    const dyes = [a[i]!, a[i + 1]!, a[i + 2]!, b[i]!, b[i + 1]!, b[i + 2]!];
    const sum = dyes.reduce((n, weight) => n + weight, 0);
    if (sum > 0) painted++;
    if (sum >= .75 * 255 && Math.max(...dyes) >= .70 * 255) owned++;
  }
  expect(owned / painted).toBeGreaterThanOrEqual(.85);
  // The scan shows a flank strip, two hind-leg rings and the foreleg ring at these UVs.
  const lights = [[.5860205, .0529882], [.2646707, .1014553], [.8765105, .5874008], [.0786253, .3327634]] as const;
  for (const [u, v] of lights) {
    const green = (side: number) => 4 * (Math.floor(v * side) * side + Math.floor(u * side)) + 1;
    expect(optics[9]![green(512)]).toBeGreaterThan(179);
    expect(optics[8]![green(256)]).toBeGreaterThan(102);
  }
});
