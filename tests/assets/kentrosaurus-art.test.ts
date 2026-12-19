import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { KENTROSAURUS, KENTROSAURUS_REGIONS } from "../../content/creatures/kentrosaurus.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { layer } from "../../shared/anim/creature.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const species = KENTROSAURUS.find(d => d.type === "species")!;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/kentrosaurus/kentrosaurus.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const meshes = fromArt(() => unpackMeshes(pack));
const body = fromArt(() => meshes.find(m => m.id === species.mesh)!);


function pose(name: string, tick: number, attack?: string, hit = 0) {
  sampleClip(rig.clips.get(name)!, tick, rig.a);
  if (attack) {
    const tail = species.combat!.primary.bones!;
    layer(rig.a, rig.clips.get(attack)!, hit, Uint8Array.from(tail, name => rig.names.indexOf(name)));
  }
  solve(rig, rig.a, rig.solved);
}

function point(part: string) {
  const p: [number, number, number] = [0, 0, 0], s = rig.sockets.get(part);
  boneToModel(rig.solved, s?.bone ?? rig.names.indexOf(part), s?.x ?? 0, s?.y ?? 0, s?.z ?? 0, p);
  return p;
}

test("the lowest detail keeps tail motion and the flat skin uses all six dyes", () => {
  expect(meshes.map(m => m.id)).toEqual(["core:kentrosaurus"]);
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(13400);
  expect(body.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(184);
  for (const name of ["tail_7", "tail_6", "head"]) {
    expect(body.lods.at(-1)!.bones!.includes(rig.names.indexOf(name)), name).toBe(true);
  }
  for (const [i, region] of KENTROSAURUS_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
  }
});

test("a diagonal pair of feet plants together at a trot", () => {
  for (const foot of ["palm_l", "foot_r"]) {
    pose("trot", 1);
    const [x, y, z] = point(foot);
    pose("trot", 5);
    const [nextX, nextY, nextZ] = point(foot);
    expect(y).toBeCloseTo(0, 2);
    expect(nextY).toBeCloseTo(0, 2);
    expect(nextX).toBeCloseTo(x, 2);
    expect(z - nextZ).toBeCloseTo(4 * 3.3 / 30, 2);
  }
});

test("the sweep crosses the rear quarter without moving the planted feet", () => {
  pose("idle", 0);
  const planted = point("foot_l");
  const move = species.combat!.primary;
  pose("idle", 0, move.clip, 16);
  const [x, y, z] = point("tail_tip");
  expect(z).toBeLessThan(-2.3);
  expect(y).toBeGreaterThan(.42);
  expect(point("foot_l")).toEqual(planted);
  pose("idle", 0, move.alternateClip!, 16);
  expect(x).toBeLessThan(-1.1);
  expect(point("tail_tip")[0]).toBeGreaterThan(1.1);
});

test("the spike catches at waist height then lifts and releases", () => {
  const move = species.combat!.secondary!;
  pose("idle", 0);
  const resting = point("impale");
  pose("idle", 0, move.clip, move.lands);
  const [x, y, z] = point("impale");
  expect(Math.abs(x)).toBeLessThan(.54);
  expect(y).toBeLessThan(1.1);
  expect(z).toBeLessThan(-3.35);
  pose("idle", 0, "impale_hold", 20);
  expect(point("impale")[1]).toBeGreaterThan(y + .54);
  pose("idle", 0, "impale_out", 23);
  expect(point("impale")).toEqual(resting);
});

test("the skull and narrow bill follow the grazing pose", () => {
  pose("idle_graze", 57);
  const [, y, z] = point("head");
  expect(y).toBeLessThan(.61);
  rayZones(rig, rig.solved, 3, y, z, -1, 0, 0, 6);
  expect(rig.names[zoneHit.bone]).toBe("head");
  expect(rayZones(rig, rig.solved, 3, y + .4, z, -1, 0, 0, 6)).toBe(0);
});
