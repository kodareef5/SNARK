import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { EQUUS, EQUUS_REGIONS } from "../../content/creatures/equus.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const species = EQUUS.find(d => d.type === "species")!;
const saddle = EQUUS.find(d => d.type === "item")!;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/equus/equus.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const meshes = fromArt(() => unpackMeshes(pack));
const body = fromArt(() => meshes.find(m => m.id === species.mesh)!);

function pose(name: string, tick: number) {
  sampleClip(rig.clips.get(name)!, tick, rig.a);
  solve(rig, rig.a, rig.solved);
}

function point(part: string, x = 0, y = 0, z = 0) {
  const p: [number, number, number] = [0, 0, 0], socket = rig.sockets.get(part);
  if (socket && !x && !y && !z) boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, p);
  else boneToModel(rig.solved, rig.names.indexOf(part), x, y, z, p);
  return p;
}

test("Equus keeps its proportions and all six markings in the flat coat", () => {
  const close = body.lods[0]!;
  expect(close.indices.length / 3).toBeLessThanOrEqual(12000);
  expect(body.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(140);
  const extent = (axis: number) => {
    const values = close.positions.filter((_, i) => i % 3 === axis);
    return Math.max(...values) - Math.min(...values);
  };
  expect(extent(1) / extent(2)).toBeCloseTo(.67, 1);
  expect(extent(0) / extent(2)).toBeCloseTo(.27, 1);
  for (const [i, region] of EQUUS_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
    expect(new Set(region.colors.map(([c]) => c)).size, region.name).toBe(region.colors.length);
  }
});

test("the walk, trot, canter and gallop hold each hoof through stance", () => {
  for (const gait of ["walk", "trot", "canter", "run"]) {
    const frames = rig.clips.get(gait)!.frames, stride = rig.strides.get(gait)!;
    const steps = rig.footfalls.get(gait)!;
    expect(steps).toHaveLength(4);
    for (const { bone, plant, lift } of steps) {
      const sole = rig.names[bone]!.replace("_foot_", "_sole_");
      const end = lift < plant ? lift + 1 : lift;
      const first = Math.ceil(plant * frames), last = Math.floor(end * frames);
      pose(gait, first % frames);
      const [x, y, z] = point(sole);
      pose(gait, last % frames);
      const after = point(sole);
      expect(Math.abs(y) + Math.abs(after[1])).toBeLessThan(.004);
      expect(Math.abs(after[0] - x)).toBeLessThan(.004);
      expect(z - after[2]).toBeCloseTo(stride * (last - first) / frames, 2);
      pose(gait, Math.round((end + 1 + plant) * frames / 2) % frames);
      expect(point(sole)[1]).toBeGreaterThan(.12);
    }
  }
});

test("the muzzle reaches grass and closes on a bite as the head moves", () => {
  const bite = species.combat!.primary!;
  pose("idle_graze", 65);
  expect(point(bite.socket)[1]).toBeGreaterThan(0);
  expect(point(bite.socket)[1]).toBeLessThan(.11);
  function gap() {
    const [x, y, z] = point("mouth"), upper = point("head", 0, -.293, .578);
    return Math.hypot(x - upper[0], y - upper[1], z - upper[2]);
  }
  pose(bite.clip, bite.lands - 2);
  expect(gap()).toBeGreaterThan(.11);
  pose(bite.clip, bite.lands + 2);
  expect(gap()).toBeLessThan(.01);
  const [, y, z] = point("head");
  rayZones(rig, rig.solved, 2, y, z, -1, 0, 0, 3);
  expect(rig.names[zoneHit.bone]).toBe("head");
});

test("the buck braces on forefeet and the taming rear braces on hind feet", () => {
  const kick = species.combat!.secondary!;
  pose(kick.clip, 14);
  const [x, y, z] = point(kick.socket);
  expect(z).toBeLessThan(-2.25);
  expect(y).toBeGreaterThan(1.1);
  for (const side of ["l", "r"]) {
    const hoof = point("hind_sole_" + side);
    expect(Math.hypot(hoof[0] - x, hoof[1] - y, hoof[2] - z)).toBeLessThan(kick.radius);
    expect(point("fore_sole_" + side)[1]).toBeCloseTo(0, 2);
  }
  pose("startled", 17);
  for (const side of ["l", "r"]) {
    expect(point("fore_sole_" + side)[1]).toBeGreaterThan(1.2);
    expect(point("hind_sole_" + side)[1]).toBeCloseTo(0, 2);
  }
});

test("the two seats follow the back and both stirrups support the rider", () => {
  const leather = new TriangleGrid(meshes.find(m => m.id === saddle.id + "/worn")!.lods[0]!);
  const hide = new TriangleGrid(body.lods[0]!);
  const seat = saddle.saddle!.seats[0]!, controls = seat.rider!;
  pose("idle", 0);
  const bare = point(species.seats![0]!.socket!), on = point(seat.socket!);
  expect(hide.nearest(...bare)).toBeLessThan(.06);
  expect(hide.nearest(...on)).toBeLessThan(.16);
  expect(leather.nearest(...on)).toBeLessThan(.006);
  for (const hand of controls.hands) {
    expect(leather.nearest(...point(hand))).toBeCloseTo(controls.grips!.radius, 2);
  }
  for (const sole of controls.soles!.sockets) {
    const [x, y, z] = point(sole);
    for (const sign of [-1, 1]) {
      expect(leather.nearest(x, y, z + sign * controls.soles!.half[1])).toBeLessThan(.003);
    }
  }
});
