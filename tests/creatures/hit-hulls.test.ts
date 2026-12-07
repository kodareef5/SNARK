import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { loadHitSurfaces, rayHulls } from "../../shared/anim/hit-hulls.ts";
import { fitHitSurface } from "../../tools/pack/hit-hulls.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { ZONE_ARM_L, ZONE_FOOT_L, ZONE_HAND_L, ZONE_HEAD, ZONE_LEG_L, ZONE_TAIL, ZONE_TORSO } from "../../shared/anim/human.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { rayZones, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack, type PackHitSurface, type PackRig } from "../../shared/pack/pack.ts";
import type { CreatureAsset, ZoneSpec } from "../../tools/art/spec.ts";
import { withStatedZones, zoneFaults } from "../../tools/pack/creature.ts";

const head: PackHitSurface = { root: 1, zone: 1, bones: [{ bone: 1, pieces: [
  { box: [-1, 1, -1, 1, -1, 1], planes: [Math.SQRT1_2, Math.SQRT1_2, 0, 0] },
  { box: [2, 3, 0, 1, 0, 1], planes: [] },
] }] };
const parent = [-1, 0, 1, 0], zones = Uint8Array.of(2, 1, 1, 1);

test("convex skin contacts keep empty corners open, admit grazing padded sweeps and return the nearest entry", () => {
  const loaded = loadHitSurfaces([head], parent, zones)!;
  expect([...loaded.replace]).toEqual([0, 1, 1, 0]);
  const cast = (o: number[], d: number[], reach = 6, radius = 0) => rayHulls(loaded.bone[1]!, Float64Array.from(o), Float64Array.from(d), reach, radius);
  expect(cast([.25, .25, 3], [0, 0, -1])).toBe(-1);
  expect(cast([.25, .25, 3], [0, 0, -1], 6, .36)).toBeCloseTo(1.64, 6);
  expect(cast([-.25, -.25, 3], [0, 0, -1])).toBe(2);
  expect(cast([-.25, -.25, 3], [0, 0, -1], 1.99)).toBe(-1);
  expect(cast([-.25, -.25, 0], [0, 0, -1])).toBe(0);
  expect(cast([4, .1, .1], [-1, 0, 0])).toBe(1);
});

test("incomplete optional skin contact data leaves every original capsule available", () => {
  const broken = structuredClone(head);
  broken.bones[0]!.pieces[1]!.box[3] = NaN;
  expect(loadHitSurfaces([broken], parent, zones)).toBeUndefined();
  expect(loadHitSurfaces([{ ...head, root: 3 }], parent, zones)).toBeUndefined();
  expect(loadHitSurfaces(undefined, parent, zones)).toBeUndefined();
});


test("a measured skin allowance expands only its carrier and leaves the default fit exact", () => {
  const shape = { zone: "torso" as const, root: "tail", cells: { tail: [2, 2, 2] as const } };
  const skin = { positions: [0, 0, 0, .5, 0, 0, 0, .5, 0], bones: [0, 0, 0], indices: [0, 1, 2], joints: [], weights: [] };
  const fit = (padding?: Record<string, number>) => fitHitSurface({ ...shape, padding }, skin, ["tail"], [-1], [0, 0, 0], [0, 2, 0, 0, 0, 0, 0, 1, .2]);
  const exact = fit();
  expect(fit({ tail: 0 })).toEqual(exact);
  const a = exact.bones[0]!.pieces[0]!, b = fit({ tail: .02 }).bones[0]!.pieces[0]!;
  expect(b.box).toEqual([-.02, .52, -.02, .52, -.02, .02]);
  for (let i = 3; i < a.planes.length; i += 4) expect(b.planes[i]! - a.planes[i]!).toBeCloseTo(.02, 3);
  for (const value of [-.001, .101, NaN, Infinity]) expect(() => fit({ tail: value })).toThrow("padding");
  expect(() => fit({ missing: .02 })).toThrow("padding");
});

artTest("the parasaur brow and bill take head hits and the crest clears the neck", () => {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/creatures/parasaur/parasaur.snpk", import.meta.url)));
  const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  solve(rig, new Pose(rig.bones), rig.solved);
  const side = (height: number, forward: number) => rayZones(rig, rig.solved, 2, height, forward, -1, 0, 0, 4);
  expect(side(3.12, 2.25)).toBe(ZONE_HEAD);
  expect(side(2.54, 2.96)).toBe(ZONE_HEAD);
  expect(side(3.21, 1.50)).toBe(ZONE_HEAD);
  expect(side(2.90, 1.80)).toBe(0);
  expect(side(2.04, 1.46)).toBe(ZONE_TORSO);
});

artTest("shots follow the Carbonemys armor as its feet and head withdraw", () => {
  const file = new URL("../../assets/source/core/creatures/carbonemys/carbonemys.snpk", import.meta.url);
  const pack = parsePack(readFileSync(file)), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  solve(rig, new Pose(rig.bones), rig.solved);
  const side = (y: number, z: number) => rayZones(rig, rig.solved, 5, y, z, -1, 0, 0, 10);
  expect(side(1.55, .99)).toBe(ZONE_TORSO); // Collar at the neck opening.
  expect(side(1.42, 1.37)).toBe(ZONE_TORSO);
  expect(side(1.75, 1.91)).toBe(ZONE_HEAD);
  expect(side(1.57, 2.03)).toBe(ZONE_HEAD);
  expect(side(.45, .90)).toBe(ZONE_ARM_L);
  expect(side(.45, -1.12)).toBe(ZONE_LEG_L);
  expect(side(.10, 1.15)).toBe(ZONE_HAND_L);
  expect(side(.09, -1.05)).toBe(ZONE_FOOT_L);
  expect(side(.91, -1.94)).toBe(ZONE_TAIL);

  for (const [clip, frame, jawY, jawZ, skullY, skullZ] of [
    ["idle", 0, 1.51, 2.04, 1.63, 1.82], ["attack", 7, 1.61, 1.85, 1.74, 1.69],
    ["attack", 12, 1.16, 2.31, 1.33, 2.36],
  ] as const) {
    sampleClip(rig.clips.get(clip)!, frame, rig.a);
    solve(rig, rig.a, rig.solved);
    for (const shape of ["skin", "capsules"] as const) {
      for (const [bone, y, z] of [["jaw", jawY, jawZ], ["skull", skullY, skullZ]] as const) {
        expect(rayZones(rig, rig.solved, 3, y, z, -1, 0, 0, 5, 0, shape)).toBe(ZONE_HEAD);
        expect(rig.names[zoneHit.bone]).toBe(bone);
      }
    }
  }
  const retract = rig.clips.get("retract")!;
  sampleClip(retract, retract.frames - 1, rig.a);
  solve(rig, rig.a, rig.solved);
  expect(side(1.75, 1.91)).toBe(0);
  expect(side(.10, 1.15)).toBe(0);
  expect(side(.45, .90)).toBe(ZONE_TORSO);
  expect(rayZones(rig, rig.solved, 0, .65, 5, 0, 0, -1, 10)).toBe(ZONE_TORSO);
  expect(rayZones(rig, rig.solved, 0, .65, -5, 0, 0, 1, 10)).toBe(ZONE_TORSO);
});

test("a bone carries one hit zone, and a repack takes the capsules an asset states outright", () => {
  const rig: PackRig = { id: "t:fish", skeleton: "fish", names: ["body", "skull"], parent: [-1, 0], rest: [0, 1, 0, 0, 1, 1],
    caps: [0, 2, 0, 0, 0, 0, 0, 1, .3, 1, 1, 0, 0, .4, 0, 0, .6, .08] };
  const of = (zones: ZoneSpec[]) => ({ zones }) as unknown as CreatureAsset;
  const torso: ZoneSpec = { zone: "torso", on: "body", a: [0, 0, 0], b: [0, 0, 1], radius: .3 };
  const head: ZoneSpec = { zone: "head", on: "skull", a: [0, 0, 0], b: [0, 0, .5], radius: .24 };
  // A second zone on a bone would replace the first in the rig, so the build refuses it.
  expect(zoneFaults(of([torso, head]))).toEqual([]);
  expect(zoneFaults(of([torso, head, { ...head, radius: .08 }]))).toEqual(['two hit zones on "skull": a bone carries one']);
  const faults: string[] = [];
  expect(withStatedZones(rig, of([torso, head]), faults).caps).toEqual([0, 2, 0, 0, 0, 0, 0, 1, .3, 1, 1, 0, 0, 0, 0, 0, .5, .24]);
  expect(faults).toEqual([]);
  // A zone fitted to the mesh needs the build, and so does a bone the rig lacks.
  expect(withStatedZones(rig, of([torso, { zone: "head", on: "skull", covers: ["skull"] }]), faults)).toBe(rig);
  withStatedZones(rig, of([torso, { ...head, on: "snout" }]), faults);
  expect(faults).toEqual(['hit zone on "snout" is not a bone of the rig']);
});
