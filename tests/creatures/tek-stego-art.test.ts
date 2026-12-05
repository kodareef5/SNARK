import { expect, test } from "bun:test";
import { sampleClip } from "../../shared/anim/clip.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { bindHash } from "../../tools/pack/write.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { skin } from "../../tools/art/measure.ts";
import { artTest, fromArt } from "../fixtures/needs-art.ts";
import { jointBounds, tekBody } from "../fixtures/tek-body.ts";
import { coreRegistry } from "../fixtures/world.ts";

const body = fromArt(() => tekBody("stego"));

test("a Tek Stego inherits its Stego saddle and lays its own fertile egg", () => {
  const registry = coreRegistry(), id = registry.index.get("core:tek_stego")!;
  expect(registry.family[id]).toBe(registry.saddleFits[registry.index.get("core:saddle_stego")!]);
  const species = registry.defs[id]!;
  expect(species.type === "species" && species.breeds?.egg).toBe("core:egg_tek_stego");
  const egg = registry.defs[registry.index.get("core:egg_tek_stego")!]!;
  expect(egg.type === "prop" && egg.fertile).toBe("core:tek_stego_egg_fertile");
});

artTest("cast hind legs carry the chassis and the broad shoes touch the ground", () => {
  const { mesh, rig, owner } = body;
  expect(mesh.sharedRig).toEqual({ id: "core:stego", bind: bindHash(owner.header.rigs[0]!) });
  const lod = mesh.lods[0]!;
  const ankle = jointBounds(lod, rig.names.indexOf("hind_foot_l"));
  expect(ankle.min[1]).toBeCloseTo(0, 2);
  expect(ankle.max[0]! - ankle.min[0]!).toBeGreaterThan(.5);
  const thigh = jointBounds(lod, rig.names.indexOf("hind_upper_l"));
  expect(thigh.max[0]! - thigh.min[0]!).toBeGreaterThan(.7);
  const far = new Set(mesh.lods.at(-1)!.bones!);
  for (const name of ["plate_06", "plate_10", "spike_front_r", "spike_rear_l"]) {
    expect(far.has(rig.names.indexOf(name))).toBe(true);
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
