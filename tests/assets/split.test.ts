// A pack split into the file fetched at start, the file fetched a level at a time and the file of creature clips, and the meshes made to load them.
import { expect, test } from "bun:test";
import { ROYAL_SCALE } from "../../content/creatures/wyvern.ts";
import { allClips } from "../../shared/pack/clips.ts";
import { authoredClips } from "../../shared/anim/authored.ts";
import { Pose, blendPose, sampleClip } from "../../shared/anim/clip.ts";
import { HUMAN_BONES } from "../../shared/anim/human.ts";
import { HumanAnim } from "../../shared/anim/pose.ts";
import { EMOTE_GROUP } from "../../shared/anim/emotes.ts";
import { ACT_CLIPS, ACT_GROUP } from "../../shared/anim/pose.ts";
import { SPLASH_MESHES } from "../../client/core/render/splash-meshes.ts";
import { SLOT_EDGE_MESH, SLOT_SQUARE_MESH, SLOT_TRIANGLE_MESH, SLOT_VERTEX_MESH } from "../../client/core/render/passes/ghost.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { Assets } from "../../client/core/assets/assets.ts";
import { fireMeshes } from "../../tools/pack/fire.ts";
import { buildPack } from "../../tools/pack/write.ts";
import { parseManifest } from "../../shared/pack/manifest.ts";
import { GRIP_POSE_UNITS, lodIndices, lodVertices, parsePack, rigsWithHits, type PackRig } from "../../shared/pack/pack.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { CREATURE_ASSETS } from "../fixtures/assets.ts";
import { corePackBytes } from "../fixtures/pack.ts";
import { surfaceError } from "../../tools/pack/error.ts";
import { partHash } from "../../tools/pack/manifest.ts";
import { HELD_LEVEL_BYTES, PAGE_BYTES, bootManifest, splitPack } from "../../tools/pack/split.ts";
import { meshKnown, partIn, readPage } from "../../shared/pack/manifest.ts";
import { readGrips, withGrips } from "../../shared/pack/grips.ts";
import { storeParts } from "../../tools/pack/store.ts";
import { inflateRawSync } from "node:zlib";
import { LEVEL_COLOURS, stressMeshes, stressSet } from "../../tools/pack/stress.ts";
import { NAMED_MATERIALS, paging } from "../../tools/build-client.ts";
import { BEAM_MESH, MISSING_MESH, WATER_MESH } from "../../tools/pack/build.ts";
import { FAR_MESH } from "../../client/core/render/far.ts";
import { fillSlot, slotsOf } from "../../shared/content/slots.ts";
import type { Def } from "../../shared/content/defs.ts";
import { coreRegistry } from "../fixtures/world.ts";

import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve } from "../../shared/anim/skeleton.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { orderPack } from "../../tools/pack/order.ts";
import { settlePack } from "../../tools/pack/settle.ts";

/** The core pack split as the build splits it, made once for the tests that read it. */
let paged: (ReturnType<typeof splitPack> & { pack: ReturnType<typeof parsePack> }) | undefined;
function pagedCore(): NonNullable<typeof paged> {
  if (paged) return paged;
  const whole = corePackBytes(), pack = parsePack(whole);
  return (paged = { ...splitPack(whole, "core", paging(coreRegistry(), pack)), pack });
}

test("streamed joint motion poses sockets, skin and hit capsules at the same scale", () => {
  const frames = 120, bones = 3;
  const offsets = new Float32Array(frames * 3);
  offsets[3] = 1;
  const scales = new Float32Array(frames).fill(1);
  scales[1] = .5;
  const clip = { id: "test:rig/tuck", frames, bones, loop: false, root: new Float32Array(frames * 3),
    rot: Float32Array.from({ length: frames * bones * 4 }, (_, i) => +(i % 4 === 3)),
    joints: [{ bone: 1, offsets, scales }] };
  const spec: PackRig = { id: "test:rig", skeleton: "rig", names: ["shell", "leg", "toe"], parent: [-1, 0, 1],
    rest: [0, 0, 0, 0, 1, 0, 0, 2, 0], caps: [1, 2, 0, 0, 0, 0, 1, 0, .2] };
  const alias = { ...clip, id: "test:rig/guard" };
  const file = buildPack([], defaultPalette(), [clip, alias], [spec]);
  const ordered = orderPack(file);
  const previous = buildPack([], defaultPalette(), [{ ...clip, joints: undefined }], [spec]);
  const settled = settlePack(ordered, previous).file;
  const { files, manifest } = splitPack(settled, "joint-test");
  const headers = parsePack(settled).header.clips;
  expect(headers[0]!.rotOffset).toBe(headers[1]!.rotOffset);
  expect(headers[0]!.rootOffset).toBe(headers[1]!.rootOffset);
  const group = manifest.clips![0]!;
  expect(group.rig).toBe(spec.id);
  expect(group.clips[1]!.sameAs).toBe(0);
  const invalid = structuredClone(manifest);
  invalid.clips![0]!.clips[1]!.frames++;
  expect(() => parseManifest(JSON.stringify(invalid))).toThrow("invalid clip alias");

  const boot = parsePack(files[0]!.bytes);
  const streamed = allClips(parseManifest(JSON.stringify(manifest)), boot, f => files[f]!.bytes, inflateRawSync);
  expect(streamed.hash).toBe(parsePack(ordered).clips.hash);
  expect(streamed.hash).not.toBe(parsePack(previous).clips.hash);
  const rig = buildRig(spec, streamed)!;
  const tuck = rig.clips.get("tuck")!;
  expect(rig.clips.get("guard")!.joints).toBe(tuck.joints);
  expect(rig.clips.get("guard")!.rot).toBe(tuck.rot);
  sampleClip(tuck, 1, rig.a);
  solve(rig, rig.a, rig.solved);
  const toe = [0, 0, 0];
  boneToModel(rig.solved, 2, 0, 1, 0, toe);
  expect(toe).toEqual([1, 2, 0]);
  const rows = new Float32Array(bones * 12);
  writeBones(rows, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  expect(rows[24]).toBe(.5);
  expect(rows[29]! * 3 + rows[31]!).toBe(toe[1]);
  expect(rayZones(rig, rig.solved, 1.11, 1.25, 1, 0, 0, -1, 2)).toBe(0);
  expect(rayZones(rig, rig.solved, 1.09, 1.25, 1, 0, 0, -1, 2)).toBe(2);
  sampleClip(tuck, .5, rig.b);
  blendPose(rig.a, rig.a, rig.c, .5);
  expect(rig.a.joint).toEqual(rig.b.joint);
  sampleClip({ ...clip, joints: undefined }, 0, rig.a);
  solve(rig, rig.a, rig.solved);
  boneToModel(rig.solved, 2, 0, 1, 0, toe);
  expect(toe).toEqual([0, 3, 0]);
});

test("rocket flames and blast lobes can draw before the first streamed page", () => {
  const whole = buildPack(fireMeshes(), defaultPalette());
  const reg = coreRegistry();
  const { files, manifest } = splitPack(whole, "core", paging(reg, parsePack(whole)));
  const boot = parsePack(files[manifest.boot]!.bytes);
  const assets = new Assets(reg, boot, parseManifest(JSON.stringify(bootManifest(manifest))));
  for (const name of ["core:fire_cone", "core:fire_lobe"]) {
    const id = assets.table.find(name);
    expect(assets.known(id)).toBe(true);
    assets.want(id, 0, 10);
    expect(assets.level(id, 0)).toBeGreaterThanOrEqual(0);
  }
});

test("grips are a part of the clip file, in fixed point where it holds them and whole otherwise", async () => {
  const min = -0x80000000 / GRIP_POSE_UNITS, max = 0x7fffffff / GRIP_POSE_UNITS;
  const inside = [min, -0.006123456789, 1.999999999997, max, 0, 0, 0, 0, 0, 0, 0, 0, max, 0, 0, min];
  const outside = [min - 1e-9, max + 1e-9, 1e20];
  const rig: PackRig = {
    id: "rig", skeleton: "human", rest: [],
    grips: [inside, outside].map((poses, i) => ({ mesh: `grip${i}`, start: 0.014, step: 0.001, span: [-0.07, 0.07], poses })),
  };
  const whole = buildPack([], defaultPalette(), [], [rig]);
  expect(parsePack(whole).header.rigs).toEqual([rig]);
  const { files, manifest } = splitPack(whole, "grips");
  const boot = parsePack(files[0]!.bytes);
  expect(boot.header.rigs).toEqual([{ id: "rig", skeleton: "human", rest: [] }]);
  const g = manifest.grips!, part = files[g.file]!.bytes.subarray(g.at, g.at + g.part.bytes);
  expect([manifest.files[g.file]!.role, partHash(part)]).toEqual(["clip", g.part.hash]);
  const planes = part.subarray(part.length - inside.length * 4);
  expect([planes[0], planes[3], planes[12], planes[15]]).toEqual([255, 254, 1, 2]);
  expect(withGrips(boot.header.rigs, part)[0]!.grips).toEqual([
    { ...rig.grips![0]!, poses: [min, -0.006123457, 2, ...inside.slice(3)] },
    rig.grips![1]!,
  ]);
  expect(() => readGrips(part.subarray(0, part.length - 1))).toThrow("grips: grip grip0 points outside the part");
  expect(() => withGrips([], part)).toThrow("unknown rig");
  // Stored as the build stores the clip file, it comes back through the manifest as the server reads it.
  const stored = await storeParts(files, manifest, { workers: 1, cache: null });
  const read = parseManifest(JSON.stringify(bootManifest(manifest)));
  expect(partIn(stored.files[read.grips!.file]!.bytes, read.grips!.at, read.grips!.part, (b) => new Uint8Array(inflateRawSync(b)))).toEqual(part);
});

artTest("a split pack holds every level once, byte for byte, with the coarsest of each mesh in the boot file", () => {
  const whole = corePackBytes();
  const pack = parsePack(whole);
  const { files, manifest } = splitPack(whole, "core");
  expect(files.map((f) => [f.name, f.role])).toEqual([["core.boot.snpk", "boot"], ["core.mesh.snpk", "mesh"], ["core.clip.snpt", "clip"], ["core.details.bin", "details"]]);
  expect(parseManifest(JSON.stringify(manifest))).toEqual(manifest);
  const [boot, rest] = files.slice(0, 2).map((f) => parsePack(f.bytes));
  // The boot file is a pack with the palette, every rig, and some level of every mesh.
  const rigs = (from: typeof pack) => from.header.rigs.map((rig) => ({ ...rig, grips: undefined }));
  expect([boot!.header.meshes.length, rigs(boot!), [...boot!.palette]]).toEqual([pack.header.meshes.length, rigs(pack), [...pack.palette]]);
  expect(rest!.header.clips.length + rest!.header.rigs.length).toBe(0);
  let streamed = 0;
  manifest.meshes.forEach((m, i) => {
    const from = pack.header.meshes[i]!;
    expect([m.id, m.levels.length]).toEqual([from.id, from.lods.length]);
    m.levels.forEach((level, l) => {
      const bytes = level.parts[0]!.bytes;
      const got = files[level.file]!.bytes.subarray(level.at, level.at + bytes);
      // The run is the level's indices and then its vertices, as the whole pack had them.
      expect(partHash(got)).toBe(level.parts[0]!.hash);
      expect(got.subarray(0, from.lods[l]!.indexCount * level.index)).toEqual(lodIndices(pack, from.lods[l]!));
      expect(got.subarray(bytes - level.verts * 8)).toEqual(lodVertices(pack, from.lods[l]!));
      const last = l === m.levels.length - 1;
      expect(level.file).toBe(last || bytes <= HELD_LEVEL_BYTES ? 0 : 1);
      if (level.file === 1) streamed++;
    });
  });
  expect(streamed).toBeGreaterThan(40);
  // The split files together are little more than the whole pack.
  expect(files.reduce((sum, f) => sum + f.bytes.length, 0)).toBeLessThan(whole.length * 1.06);
  expect(files[0]!.bytes.length).toBeLessThan(whole.length * 0.6);
});

artTest("paged, the boot file holds only the meshes it is told to, and every other mesh's row and smallest levels are in its page", () => {
  const whole = corePackBytes();
  const pack = parsePack(whole);
  const boot = new Set(["core:missing", "core:far", "core:human_m/torso"]);
  const group = (id: string): number => (id.includes("ruin") ? 0 : 1);
  const { files, manifest, blobs } = splitPack(whole, "core", { boot: (id) => boot.has(id), place: (id) => [group(id), 0] });
  expect(files.map((f) => f.role)).toEqual(["boot", "mesh", "clip", "page", "details"]);
  expect(parsePack(files[0]!.bytes).header.meshes.map((m) => m.id).sort()).toEqual([...boot].sort());
  // What a client reads first names every mesh, and holds the rows of the boot file's alone, and of a material it finds
  // by name though paged meshes alone are drawn with it.
  const shared = manifest.materials!.findIndex((_, k) => manifest.meshes.some((m) => m.page !== undefined && m.levels.some((l) => l.sections?.includes(k))));
  const wire = JSON.stringify(bootManifest(manifest, (id) => id === manifest.materials![shared]!.id));
  const read = parseManifest(wire);
  expect(read.meshes.map((m) => m.id)).toEqual(pack.header.meshes.map((m) => m.id));
  expect(read.meshes.filter(meshKnown).map((m) => m.id).sort()).toEqual([...boot].sort());
  expect([read.materials![shared]!.id, read.materials!.filter((x) => x.id === "").length > 10]).toEqual([manifest.materials![shared]!.id, true]);
  expect(wire.length).toBeLessThan(JSON.stringify(manifest).length / 4);
  // A page is of one group and no more than its bytes allow, but for a mesh larger than a page alone.
  for (const [p, blob] of blobs.entries()) {
    const groups = new Set(manifest.meshes.filter((m) => m.page === p).map((m) => group(m.id)));
    expect([groups.size, blob.length <= PAGE_BYTES || manifest.meshes.filter((m) => m.page === p).length === 1]).toEqual([1, true]);
  }
  // Each page gives back the rows the whole manifest has, and holds the first parts of the levels it says.
  const pages = files[3]!.bytes;
  for (const [p, e] of manifest.pages!.entries()) {
    const bytes = pages.subarray(e.at, e.at + e.part.bytes);
    expect(partHash(bytes)).toBe(e.part.hash);
    const got = readPage(read, p, bytes);
    expect(got.blob).toEqual(blobs[p]!);
    for (const i of got.meshes) {
      expect(read.meshes[i]).toEqual(manifest.meshes[i]!);
      manifest.meshes[i]!.levels.forEach((level, l) => {
        const held = l === manifest.meshes[i]!.levels.length - 1 || level.parts[0]!.bytes <= HELD_LEVEL_BYTES;
        expect(level.file).toBe(held ? 3 : 1);
        if (held) expect(partHash(got.blob.subarray(level.at, level.at + level.parts[0]!.bytes))).toBe(level.parts[0]!.hash);
      });
    }
  }
  expect(read.meshes.every(meshKnown)).toBe(true);
  expect(read.materials).toEqual(manifest.materials!);
});

artTest("what a page waits for before its first frame holds nothing of a vehicle's or a creature's own art: no level, row, material, texture or clip of it", () => {
  const reg = coreRegistry();
  const { pack, files, manifest } = pagedCore();
  const boot = parsePack(files[manifest.boot]!.bytes);
  const first = parseManifest(JSON.stringify(bootManifest(manifest, (id) => NAMED_MATERIALS.has(id))));
  // The stand-ins any definition may fall back to, which the client finds by name.
  const standIns = new Set([MISSING_MESH, WATER_MESH, BEAM_MESH, FAR_MESH]);
  const held = new Set(boot.header.meshes.map((m) => m.id));
  const heldMaterials = new Set(manifest.meshes.flatMap((m) => (held.has(m.id) ? m.levels.flatMap((l) => (l.sections ?? []).filter((_, k) => k % 3 === 0)) : [])));
  const own = (d: Def): boolean => (d.type === "species" && (d.class === "vehicle" || d.class === "creature")) || (d.type === "item" && d.class === "vehicle");
  const defs = reg.defs.filter((d): d is Def => d !== null);
  const found: string[] = [];
  let meshes = 0;
  for (const u of slotsOf(defs)) {
    const d = reg.defs[reg.index.get(u.owner)!]!;
    if (!own(d)) continue;
    const id = fillSlot(u, (asset, x) => asset === "mesh" && pack.meshIndex.has(x)).id;
    if (u.asset !== "mesh" || id === "" || standIns.has(id)) continue;
    meshes++;
    const i = pack.meshIndex.get(id)!;
    if (held.has(id)) found.push(`${d.id} ${u.slot}: ${id} has levels in the boot file`);
    if (meshKnown(first.meshes[i]!)) found.push(`${d.id} ${u.slot}: ${id} has its row in what is read first`);
    for (const l of manifest.meshes[i]!.levels) {
      for (let k = 0; k < (l.sections?.length ?? 0); k += 3) {
        const mat = l.sections![k]!;
        if (first.materials![mat]!.id !== "" && !heldMaterials.has(mat) && !NAMED_MATERIALS.has(first.materials![mat]!.id)) found.push(`${d.id} ${u.slot}: ${id} is drawn with ${first.materials![mat]!.id}, whose row is read first`);
      }
    }
  }
  for (const d of defs) if (own(d) && "skeleton" in d && d.skeleton) for (const c of boot.header.clips) if (c.id.startsWith(`${d.skeleton}/`)) found.push(`${d.id}: its clip ${c.id} is in the boot file`);
  // Every texture read first is one a held mesh's or a named material names.
  const shown = new Set(first.materials!.filter((m) => m.id !== "").flatMap((m) => [m.base, m.normal, m.mro, m.mask, m.mask2, m.layer ?? -1]));
  first.textures!.forEach((t, k) => t.id !== "" && !shown.has(k) && found.push(`texture ${t.id} is read first and no material read first names it`));
  // The vessels' wrecks are their sunk forms, which the pack does not have yet (content/vehicles/harbour-wrecks.ts).
  expect(meshes).toBeGreaterThan(30);
  expect(found).toEqual([]);
});

artTest("the boot pack holds survivor locomotion and each creature streams its clips", () => {
  const whole = corePackBytes();
  const pack = parsePack(whole);
  const { files, manifest } = splitPack(whole, "core");
  const boot = parsePack(files[0]!.bytes);
  expect([...new Set(boot.header.clips.map((c) => c.id.slice(0, c.id.indexOf("/"))))]).toEqual(["human"]);
  expect(manifest.clips!.filter((e) => !e.rig.startsWith("human/")).map((e) => [e.rig, e.file, e.clips.map((c) => c.id).sort()])).toEqual(
    CREATURE_ASSETS.filter(({ spec }) => spec.clips.length > 0).flatMap(({ id, spec }) => {
      const base = { id, clips: spec.clips };
      if (id !== "core:wyvern") return [base];
      // Each wild rank has a scaled rig with its own subset of the base clips.
      const clips = spec.clips.filter(({ name }) => !/^(grab|carry|release|torpor_|idle_scratch)/.test(name));
      return [base, ...Object.keys(ROYAL_SCALE).map((rank) => ({ id: `${id}_${rank}`, clips }))];
    }).sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, clips }) => [id, 2, clips.map((c) => `${id}/${c.name}`).sort()]),
  );
  const skates = manifest.clips!.find(group => group.rig === "human/skate");
  expect(skates?.clips.map(c => c.id).sort()).toEqual(["human/skate/carve_left", "human/skate/carve_right", "human/skate/coast"]);
  for (const e of manifest.clips!) expect(partHash(files[2]!.bytes.subarray(e.at, e.at + e.part.bytes))).toBe(e.part.hash);
  // Every clip comes back as it was, and so does the hash of them all, which the manifest gives the client to send.
  const all = allClips(manifest, boot, (f) => files[f]!.bytes, () => new Uint8Array(0));
  expect([all.clips.length, all.hash, manifest.clipHash]).toEqual([pack.clips.clips.length, pack.clips.hash, pack.clips.hash]);
  for (const c of pack.clips.clips) expect(all.clips[all.index.get(c.id)!]).toEqual(c);
});

artTest("the boot file leaves acts, grips, splashes, slot guides and all but the default hair to come later", () => {
  const { pack, files, manifest } = pagedCore();
  const boot = parsePack(files[manifest.boot]!.bytes);
  // The acts are one group of the clip file, and the survivor's other clips stay.
  const acts = manifest.clips!.find((e) => e.rig === ACT_GROUP)!;
  expect(acts.clips.map((c) => c.id).sort()).toEqual(pack.header.clips.map((c) => c.id).filter((id) => ACT_CLIPS.has(id)).sort());
  expect(boot.header.clips.filter((c) => ACT_CLIPS.has(c.id))).toEqual([]);
  expect(boot.clips.index.has("human/walk") && boot.clips.index.has("human/gun_aimed")).toBe(true);
  // The grips come back from their part as the whole pack has them, to a billionth.
  expect(boot.header.rigs.some((r) => r.grips)).toBe(false);
  const g = manifest.grips!;
  const back = withGrips(boot.header.rigs, files[g.file]!.bytes.subarray(g.at, g.at + g.part.bytes));
  const poses = (rigs: readonly PackRig[]): number[] => rigs.flatMap((r) => (r.grips ?? []).flatMap((grip) => grip.poses));
  expect(poses(back).length).toBe(poses(pack.header.rigs).length);
  expect(Math.max(...poses(back).map((v, k) => Math.abs(v - poses(pack.header.rigs)[k]!)))).toBeLessThanOrEqual(5.001e-10);
  // Splashes and slot guides each fill pages of their own; of hair the boot file holds the default style alone.
  const held = new Set(boot.header.meshes.map((m) => m.id));
  const pageOf = (id: string): number | undefined => manifest.meshes[pack.meshIndex.get(id)!]!.page;
  for (const set of [[...SPLASH_MESHES], [SLOT_EDGE_MESH, SLOT_SQUARE_MESH, SLOT_VERTEX_MESH, SLOT_TRIANGLE_MESH]]) {
    const pages = new Set(set.map(pageOf));
    expect([set.some((id) => held.has(id)), pages.has(undefined)]).toEqual([false, false]);
    expect(manifest.meshes.filter((m) => pages.has(m.page)).every((m) => set.includes(m.id))).toBe(true);
  }
  expect([...held].filter((id) => /\/(hair|beard)\//.test(id)).sort()).toEqual(["core:human_f/hair/buzzed", "core:human_m/hair/buzzed"]);
  expect(pageOf("core:human_f/hair/long")).toBeDefined();
});

test("boot hit planes keep exact authored values and reject truncated coefficients", () => {
  const pieces = [[.1234, -.2345, .3456, -3.2768], [0, 1, 0, 3.2767], [0, 1, 0, 4], [1 / 7, 0, 1, 0]]
    .map(planes => ({ box: [-1, 1, -1, 1, -1, 1], planes }));
  const rig = { id: "test:body", skeleton: "test", rest: [0, 0, 0], hitSurfaces: [{ root: 0, zone: 1, bones: [{ bone: 0, pieces }] }] };
  const full = buildPack([], defaultPalette(), [], [rig]);
  const boot = splitPack(full, "test").files[0]!.bytes, before = boot.slice();
  const jsonSize = new DataView(boot.buffer, boot.byteOffset, boot.byteLength).getUint32(8, true);
  const wire = JSON.parse(new TextDecoder().decode(boot.subarray(12, 12 + jsonSize)));
  expect(wire.rigs[0].hitSurfaces[0].bones[0].pieces.map((p: { planes: number[] }) => p.planes)).toEqual([[4], [4], pieces[2]!.planes, pieces[3]!.planes]);
  expect(parsePack(full).header.rigs).toEqual([rig]);
  expect(parsePack(boot).header.rigs).toEqual([rig]);
  expect(parsePack(boot).header.hitPlaneOffset).toBeUndefined();
  expect(boot).toEqual(before);
  expect(() => parsePack(boot.subarray(0, boot.length - 1))).toThrow("invalid hit plane count");
});

test("the server rejoins fitted contacts and the player keeps the rig capsules", () => {
  const rig = { id: "test:stego", skeleton: "test", rest: [0, 0, 0], caps: [0, 1, 0],
    hitSurfaces: [{ root: 0, zone: 1, bones: [{ bone: 0, pieces: [{ box: [0, 0, 0, 1, 1, 1], planes: [1 / 7, 0, 1, 4] }] }] }] };
  const other = { id: "test:body", skeleton: "test", rest: [0, 0, 0] };
  const full = buildPack([], defaultPalette(), [], [other, rig]);
  const { manifest, files, rigHits } = splitPack(full, "test", { separateHits: true });
  const drawing = parsePack(files[0]!.bytes).header.rigs, text = new TextDecoder().decode(rigHits);
  expect(drawing[1]!.caps).toEqual(rig.caps);
  expect(drawing[1]!.hitSurfaces).toBeUndefined();
  expect(parseManifest(JSON.stringify(bootManifest(manifest))).rigHits).toBe(`rig-hits.${partHash(rigHits!)}.json`);
  expect(rigsWithHits(drawing, text)).toEqual(parsePack(full).header.rigs);
  expect(() => rigsWithHits([other], text)).toThrow("unknown rig");
  expect(splitPack(buildPack([], defaultPalette(), [], [other]), "empty", { separateHits: true }).manifest.rigHits).toBeUndefined();
});

test("the survivors' emotes come after the first frame: none in the boot file, one group in the clip file, all of them there", () => {
  const whole = buildPack([], defaultPalette(), authoredClips());
  const pack = parsePack(whole);
  const { files, manifest } = splitPack(whole, "emotes");
  const boot = parsePack(files[0]!.bytes);
  expect(boot.header.clips.filter((c) => c.id.startsWith(`${EMOTE_GROUP}/`))).toEqual([]);
  expect(boot.header.clips.length).toBeGreaterThan(0);
  const group = manifest.clips!.find((e) => e.rig === EMOTE_GROUP)!;
  expect(group.clips.map((c) => c.id).sort()).toEqual(pack.header.clips.filter((c) => c.id.startsWith(`${EMOTE_GROUP}/`)).map((c) => c.id).sort());
  // The server's clips, and their hash, are as before.
  const all = allClips(manifest, boot, (f) => files[f]!.bytes, () => new Uint8Array(0));
  expect([all.clips.length, all.hash]).toEqual([pack.clips.clips.length, pack.clips.hash]);
});

test("a survivor's acts stream as one group, and a body swings and carries once it lands", () => {
  const whole = buildPack([], defaultPalette(), authoredClips());
  const pack = parsePack(whole);
  const { files, manifest } = splitPack(whole, "acts");
  const boot = parsePack(files[0]!.bytes);
  const acts = manifest.clips!.find((e) => e.rig === ACT_GROUP)!;
  expect(acts.clips.length).toBeGreaterThan(10);
  expect(boot.header.clips.filter((c) => ACT_CLIPS.has(c.id))).toEqual([]);
  // Until the group lands a chop and a carried tool are left out, and a gun is held as ever.
  const anim = new HumanAnim(boot.clips);
  expect([anim.chopA, anim.toolCarry, anim.glide, anim.gunAimed?.id]).toEqual([null, null, null, "human/gun_aimed"]);
  const all = allClips(manifest, boot, (f) => files[f]!.bytes, () => new Uint8Array(0));
  expect([all.clips.length, all.hash]).toEqual([pack.clips.clips.length, pack.clips.hash]);
  anim.addActs(all);
  expect([anim.chopA?.id, anim.toolCarry?.id, anim.glide?.id]).toEqual(["human/chop_a", "human/tool_carry", "human/glide"]);
  expect(anim.chopA).toEqual(new HumanAnim(pack.clips).chopA);
});

test("a skateboard streams its small pose bank on demand", () => {
  const pose = new Pose(HUMAN_BONES);
  const clips = ["coast", "carve_left", "carve_right"].map(id => ({
    id: "human/skate/" + id, frames: 1, bones: HUMAN_BONES, loop: false, rot: pose.rot, root: pose.root,
  }));
  const whole = buildPack([], defaultPalette(), clips);
  const { files, manifest } = splitPack(whole, "skate");
  const boot = parsePack(files[0]!.bytes);
  expect(boot.header.clips).toHaveLength(0);
  expect(manifest.clips?.find(g => g.rig === "human/skate")?.clips.map(c => c.id).sort()).toEqual(clips.map(c => c.id).sort());
  const anim = new HumanAnim(boot.clips);
  expect(anim.skateCoast).toBeNull();
  anim.addSkate(allClips(manifest, boot, f => files[f]!.bytes, () => new Uint8Array(0)));
  expect([anim.skateCoast, anim.skateCarveLeft, anim.skateCarveRight].map(c => c?.id)).toEqual(clips.map(c => c.id));
});

test("the stress meshes: rocks of four times fewer triangles a level, each level its own colour, and a plate past 16 bits", () => {
  const meshes = stressMeshes({ rocks: 3, detail: 5, plate: 512 });
  expect(meshes.map((m) => m.id)).toEqual(["stress:rock_00", "stress:rock_01", "stress:rock_02", "stress:bad_hash", "stress:bad_range", "stress:bad_short", "stress:plate"]);
  const rock = meshes[0]!;
  expect(rock.lods.map((l) => l.indices.length / 3)).toEqual([20480, 5120, 1280, 320, 80]);
  expect(rock.lods.map((l) => l.colors[0])).toEqual([...LEVEL_COLOURS]);
  for (let l = 2; l < 5; l++) expect(rock.lods[l]!.error!).toBeGreaterThan(rock.lods[l - 1]!.error! * 2);
  // What a level says of itself is what measuring finds, to within a half.
  const small = stressMeshes({ rocks: 1, detail: 3, plate: 0 })[0]!;
  for (const l of [1, 2]) {
    const measured = surfaceError(small.lods[0]!, small.lods[l]!);
    expect(small.lods[l]!.error! / measured).toBeGreaterThan(0.75);
    expect(small.lods[l]!.error! / measured).toBeLessThan(2);
  }
  const plate = meshes[6]!;
  expect(plate.lods.map((l) => l.positions.length / 3)).toEqual([263169, 66049, 16641, 4225, 1089]);
  expect(plate.lods.map((l) => l.error ?? 0).every((e, i, all) => i === 0 || e > all[i - 1]!)).toBe(true);
  // The same seed makes the same meshes.
  expect(stressMeshes({ rocks: 3, detail: 5, plate: 0 })[1]!.lods[4]!.positions).toEqual(meshes[1]!.lods[4]!.positions);
});

test("the stress set lists three parts that cannot be had, and the manifest still reads", () => {
  const { files, manifest } = stressSet({ rocks: 2, detail: 3, plate: 64 });
  expect(parseManifest(JSON.stringify(manifest))).toEqual(manifest);
  const finest = (id: string) => manifest.meshes.find((m) => m.id === id)!.levels[0]!;
  const real = files[1]!.bytes.length;
  expect(manifest.files[1]!.bytes).toBeGreaterThan(real);
  const [hash, range, short] = [finest("stress:bad_hash"), finest("stress:bad_range"), finest("stress:bad_short")];
  expect(partHash(files[1]!.bytes.subarray(hash.at, hash.at + hash.parts[0]!.bytes))).not.toBe(hash.parts[0]!.hash);
  expect(range.at).toBeGreaterThanOrEqual(real);
  expect([short.at < real, short.at + short.parts[0]!.bytes > real]).toEqual([true, true]);
  // Every other level is where the manifest says, with the hash it says.
  for (const m of manifest.meshes) {
    m.levels.forEach((level, l) => {
      if (l === 0 && m.id.startsWith("stress:bad_")) return;
      expect(partHash(files[level.file]!.bytes.subarray(level.at, level.at + level.parts[0]!.bytes))).toBe(level.parts[0]!.hash);
    });
  }
});
