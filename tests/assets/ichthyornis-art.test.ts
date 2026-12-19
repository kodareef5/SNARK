import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { ICHTHYORNIS, ICHTHYORNIS_REGIONS } from "../../content/creatures/ichthyornis.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const species = ICHTHYORNIS.find(d => d.type === "species")!;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/ichthyornis/ichthyornis.snpk")));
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

test("Ichthyornis keeps its proportions and all six markings in the flat coat", () => {
  const close = body.lods[0]!;
  expect(close.indices.length / 3).toBeLessThanOrEqual(6600);
  expect(body.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(140);
  const extent = (axis: number) => {
    const values = close.positions.filter((_, i) => i % 3 === axis);
    return Math.max(...values) - Math.min(...values);
  };
  expect(extent(1) / extent(0)).toBeCloseTo(.245, 2);
  expect(extent(2) / extent(0)).toBeCloseTo(.38, 2);
  for (const [i, region] of ICHTHYORNIS_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
    expect(new Set(region.colors.map(([c]) => c)).size, region.name).toBe(region.colors.length);
  }
});

test("the walk and run hold each webbed foot through stance", () => {
  for (const gait of ["walk", "run"]) {
    const frames = rig.clips.get(gait)!.frames, stride = rig.strides.get(gait)!;
    const steps = rig.footfalls.get(gait)!;
    expect(steps).toHaveLength(2);
    for (const { bone, plant, lift } of steps) {
      const sole = rig.names[bone]!.replace("toes_", "foot_");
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
      expect(point(sole)[1]).toBeGreaterThan(.031);
    }
  }
});

test("the bill snaps shut on contact and the crown shields the eye", () => {
  function gap() {
    const [x, y, z] = point("mouth"), upper = point("bite");
    return Math.hypot(x - upper[0], y - upper[1], z - upper[2]);
  }
  const frame = species.bite!.lands!;
  pose("attack", frame - 2);
  expect(gap()).toBeGreaterThan(.1);
  pose("attack", frame);
  expect(gap()).toBeLessThan(.004);
  const [, y, z] = point("head");
  rayZones(rig, rig.solved, 2, y, z, -1, 0, 0, 3);
  expect(rig.names[zoneHit.bone]).toBe("head");
});

test("Ichthyornis folds its wings to perch and leads a dive with its bill", () => {
  const span = () => Math.abs(point("tips_l")[0] - point("tips_r")[0]);
  pose("held", 5);
  expect(span()).toBeLessThan(.46);
  pose("glide", 8);
  expect(span()).toBeGreaterThan(1.5);
  pose("fly", 0);
  const high = point("tips_l")[1];
  pose("fly", 6);
  expect(high - point("tips_l")[1]).toBeGreaterThan(.62);
  pose("dive", 4);
  expect(point("bite")[1]).toBeLessThan(point("chest")[1] - .064);
});
