import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { HYAENODON, HYAENODON_REGIONS } from "../../content/creatures/hyaenodon.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const species = HYAENODON.find(d => d.type === "species")!;
const saddle = HYAENODON.find(d => d.type === "item")!;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/hyaenodon/hyaenodon.snpk")));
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

test("Hyaenodon keeps its proportions and all six markings in the flat coat", () => {
  const close = body.lods[0]!;
  expect(close.indices.length / 3).toBeLessThanOrEqual(8400);
  expect(body.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(140);
  const extent = (axis: number) => {
    const values = close.positions.filter((_, i) => i % 3 === axis);
    return Math.max(...values) - Math.min(...values);
  };
  expect(extent(1) / extent(2)).toBeCloseTo(.37, 1);
  expect(extent(0) / extent(2)).toBeCloseTo(.22, 1);
  for (const [i, region] of HYAENODON_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
    expect(new Set(region.colors.map(([c]) => c)).size, region.name).toBe(region.colors.length);
  }
});

test("the walk, trot and gallop hold each paw through stance", () => {
  for (const gait of ["walk", "trot", "run"]) {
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
      expect(Math.abs(y) + Math.abs(after[1])).toBeLessThan(.011);
      expect(Math.abs(after[0] - x)).toBeLessThan(.011);
      expect(z - after[2]).toBeCloseTo(stride * (last - first) / frames, 2);
      pose(gait, Math.round((end + 1 + plant) * frames / 2) % frames);
      expect(point(sole)[1]).toBeGreaterThan(.049);
    }
  }
});

test("the muzzle follows a scent and the jaws close on a bite", () => {
  const bite = species.combat!.primary!;
  pose("idle_graze", 46);
  expect(point(bite.socket)[1]).toBeGreaterThan(0);
  expect(point(bite.socket)[1]).toBeLessThan(.11);
  function gap() {
    const [x, y, z] = point("mouth"), upper = point("head", 0, -.075, .317);
    return Math.hypot(x - upper[0], y - upper[1], z - upper[2]);
  }
  pose(bite.clip, bite.lands - 2);
  expect(gap()).toBeGreaterThan(.115);
  pose(bite.clip, bite.lands + 1);
  expect(gap()).toBeLessThan(.01);
  const [, y, z] = point("head");
  rayZones(rig, rig.solved, 2, y, z, -1, 0, 0, 3);
  expect(rig.names[zoneHit.bone]).toBe("head");
});

test("the meat pack wraps the belly and both flanks without adding a seat", () => {
  const leather = new TriangleGrid(meshes.find(m => m.id === saddle.id + "/worn")!.lods[0]!);
  expect(saddle.saddle!.seats).toHaveLength(0);
  expect(leather.nearest(0, .31, .078)).toBeLessThan(.04);
  for (const side of [-1, 1]) {
    expect(leather.nearest(side * .32, .49, 0)).toBeLessThan(.03);
  }
});
