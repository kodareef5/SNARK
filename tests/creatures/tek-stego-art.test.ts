import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { joinClips, sampleClip } from "../../shared/anim/clip.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { buildPack, unpackMeshes } from "../../tools/pack/write.ts";
import { fittedSaddleId, parsePack } from "../../shared/pack/pack.ts";
import { splitPack } from "../../tools/pack/split.ts";
import { Assets } from "../../client/core/assets/assets.ts";
import { Characters } from "../../client/core/render/characters.ts";
import { FramePacket, InstanceWriter } from "../../client/core/render/packet.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { GEAR_COUNT, GEAR_WORN } from "../../shared/sim/entities.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { skin } from "../../tools/art/measure.ts";
import { artTest, fromArt } from "../fixtures/needs-art.ts";
import { tekBody } from "../fixtures/tek-body.ts";
import { coreRegistry } from "../fixtures/world.ts";

const body = fromArt(() => tekBody("stego"));
type Plate = { bone: string; parent: string; donor: number; side: "left" | "right"; z: number; mirror: boolean; template?: string };
const source = (name: string) => readFileSync(new URL(`../../assets/source/core/creatures/tek_stego/${name}`, import.meta.url), "utf8");
const layout: { plates: Plate[] } = JSON.parse(source("layout.json"));
const seat: { bone: string; hip: number[]; lashings: { ties: { z: number }[] } } = JSON.parse(source("seat.json"));

test("the two plate rows mirror each other from the neck to the tail", () => {
  const row = (side: string) => layout.plates.filter(p => p.side === side).sort((a, b) => b.z - a.z);
  const left = row("left"), right = row("right");
  expect(left.length).toBe(right.length);
  for (const [i, plate] of left.entries()) {
    const { bone: _l, side: _s, mirror, template: _t, ...shape } = plate;
    const { bone: _r, side: _o, mirror: mirrored, template: _u, ...twin } = right[i]!;
    expect([mirror, mirrored]).toEqual([false, true]);
    expect(twin).toEqual(shape);
  }
});

test("the plates the throne is lashed to ride the seat's bone", () => {
  for (const tie of seat.lashings.ties) {
    for (const side of ["left", "right"]) {
      const near = layout.plates.filter(p => p.side === side).sort((a, b) => Math.abs(a.z - seat.hip[2]! - tie.z) - Math.abs(b.z - seat.hip[2]! - tie.z))[0]!;
      expect(near.parent).toBe(seat.bone);
    }
  }
});

test("a Tek Stego inherits its Stego saddle and lays its own fertile egg", () => {
  const registry = coreRegistry(), id = registry.index.get("core:tek_stego")!;
  expect(registry.family[id]).toBe(registry.saddleFits[registry.index.get("core:saddle_stego")!]);
  const species = registry.defs[id]!;
  expect(species.type === "species" && species.breeds?.egg).toBe("core:egg_tek_stego");
  const egg = registry.defs[registry.index.get("core:egg_tek_stego")!]!;
  expect(egg.type === "prop" && egg.fertile).toBe("core:tek_stego_egg_fertile");
});

artTest("the measured Stego rig owns its clips and keeps all blades through the LODs", () => {
  const { mesh, rig, owner, pack } = body;
  const native = owner.header.rigs[0]!, tek = pack.header.rigs[0]!;
  expect(mesh.rig).toBe(tek.id);
  expect(mesh.sharedRig).toBeUndefined();
  // Every Stego joint stays, on the same parent; the plates are the layout's, each on its own carrier.
  const parentOf = (names: readonly string[], parent: ArrayLike<number>, name: string) => names[parent[names.indexOf(name)]!];
  for (const name of native.names!.filter(n => !/^(edge_)?plate_/.test(n))) {
    expect(parentOf(tek.names!, tek.parent!, name)).toBe(parentOf(native.names!, native.parent!, name));
  }
  for (const plate of layout.plates) expect(parentOf(tek.names!, tek.parent!, plate.bone)).toBe(plate.parent);
  expect(tek.names!.filter(n => n.startsWith("plate_"))).toHaveLength(layout.plates.length);
  expect(tek.rest).not.toEqual(native.rest);
  expect([...rig.clips.keys()].sort()).toEqual(owner.header.clips.map(c => c.id.split("/")[1]!).sort());
  const blades = rig.names.flatMap((name, i) => /^(plate_|spike_)/.test(name) ? [i] : []);
  for (const lod of mesh.lods) {
    const drawn = new Set(lod.bones!);
    for (const bone of blades) expect(drawn.has(bone)).toBe(true);
  }
  const material = mesh.materials![0]!;
  expect(mesh.materials).toHaveLength(1);
  expect([material.glassRegion, material.glowRegion, material.emissive]).toEqual([3, 4, 1.3]);
});

artTest("mounting the two Stegos draws the same saddle fitted to each body", () => {
  const { pack, owner } = body;
  const meshes = [owner, pack].flatMap(p => unpackMeshes(p).map(mesh => ({
    ...mesh, flat: undefined, materials: undefined, textures: undefined, lods: [mesh.lods.at(-1)!],
  })));
  const file = buildPack(meshes, pack.palette, joinClips([owner.clips, pack.clips]).clips, [...owner.header.rigs, ...pack.header.rigs]);
  const { files, manifest } = splitPack(file, "stegos"), boot = parsePack(files[0]!.bytes);
  const registry = coreRegistry(), assets = new Assets(registry, boot, manifest);
  const characters = new Characters(registry, boot, assets), worn = "core:saddle_stego/worn";
  for (const [mount, saddle] of [["core:stego", worn], ["core:tek_stego", fittedSaddleId(worn, "core:tek_stego")]] as const) {
    const packet = new FramePacket(), gear = new Uint16Array(GEAR_COUNT), state = new AnimState();
    gear[GEAR_WORN] = registry.index.get("core:saddle_stego")!;
    state.grounded = true;
    characters.begin();
    const drew = characters.add(packet, registry.index.get(mount)!, 0, 0, 6, 0, state, 20, null, 0, new Uint8Array(6), 0, gear, 0, 11, false, false);
    expect(drew).toBe(true);
    const drawn: string[] = [];
    characters.flush(packet, new InstanceWriter(packet.transient), false, mesh => drawn.push(manifest.meshes[mesh]!.id));
    expect(drawn.sort()).toEqual([saddle, mount].sort());
  }
});

artTest("the plated tail carries its visible point onto the impale socket", () => {
  const { mesh, rig } = body, lod = mesh.lods[0]!, socket = rig.sockets.get("impale")!;
  const clip = rig.clips.get("impale_in")!;
  sampleClip(clip, clip.frames * .78, rig.a);
  solve(rig, rig.a, rig.solved);
  const matrices = new Float32Array(rig.bones * 12), points = new Float64Array(lod.positions.length);
  writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  skin(lod, matrices, points);
  const goal = new Float64Array(3);
  boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, goal);
  const spike = rig.names.indexOf("spike_rear_l");
  let distance = Infinity;
  for (let i = 0; i < lod.bones!.length; i++) {
    if (lod.bones![i] === spike) distance = Math.min(distance, Math.hypot(...goal.map((x, k) => x - points[i * 3 + k]!)));
  }
  expect(distance).toBeLessThan(.012);
});

artTest("copied Stego plates address the same atlas texels as their donor", () => {
  const { mesh, rig } = body;
  const lod = mesh.lods[0]!;
  function footprint(name: string): Set<string> {
    const joint = rig.names.indexOf(name);
    const painted = new Set<string>();
    for (let i = 0; i < lod.bones!.length; i++) {
      if (lod.bones![i] === joint) painted.add(lod.uvs![2 * i] + "," + lod.uvs![2 * i + 1]);
    }
    return painted;
  }
  const copies = new Map<number, typeof layout.plates>();
  for (const plate of layout.plates) copies.set(plate.donor, [...copies.get(plate.donor) ?? [], plate]);
  expect(copies.size).toBeLessThan(layout.plates.length);
  for (const [first, ...rest] of copies.values()) {
    const donor = footprint(first!.bone);
    expect(donor.size).toBeGreaterThan(10);
    for (const copy of rest) expect(footprint(copy.bone)).toEqual(donor);
  }
});
