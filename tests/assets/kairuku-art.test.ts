import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { KAIRUKU, KAIRUKU_REGIONS } from "../../content/creatures/kairuku.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const species = KAIRUKU.find(d => d.type === "species")!;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/kairuku/kairuku.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);

function pose(name: string, tick: number) {
  sampleClip(rig.clips.get(name)!, tick, rig.a);
  solve(rig, rig.a, rig.solved);
}

function point(part: string, x = 0, y = 0, z = 0) {
  const p: [number, number, number] = [0, 0, 0], socket = rig.sockets.get(part);
  if (socket) boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, p);
  else boneToModel(rig.solved, rig.names.indexOf(part), x, y, z, p);
  return p;
}

test("the far bird keeps both flippers and the flat skin keeps its crest", () => {
  const body = unpackMeshes(pack).find(m => m.id === species.mesh)!;
  expect(body.materials).toHaveLength(1);
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(3400);
  const far = body.lods.at(-1)!;
  expect(far.indices.length / 3).toBeLessThanOrEqual(48);
  for (const bone of ["tip_l", "tip_r", "head"]) {
    expect(far.bones!.includes(rig.names.indexOf(bone))).toBe(true);
  }
  for (const [i, region] of KAIRUKU_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
    expect(new Set(region.colors.map(([c]) => c)).size, region.name).toBe(region.colors.length);
  }
});

test("each webbed foot holds the ground through a waddle and a sprint", () => {
  for (const [name, right, speed] of [["walk", 11, species.walkSpeed], ["run", 7, species.walkSpeed * species.sprintMul]] as const) {
    for (const [part, tick] of [["foot_l", 0], ["foot_r", right]] as const) {
      pose(name, tick);
      const [x, y, z] = point(part);
      pose(name, tick + 4);
      const after = point(part);
      expect(y).toBeCloseTo(0, 3);
      expect(after[1]).toBeCloseTo(0, 3);
      expect(after[0]).toBeCloseTo(x, 3);
      expect(z - after[2]).toBeCloseTo(4 * speed / 30, 3);
      pose(name, tick + (name === "walk" ? 16 : 10));
      expect(point(part)[1]).toBeGreaterThan(.039);
    }
  }
});

test("the swimming bird levels its body and powers forward with both blades", () => {
  pose("idle", 0);
  expect(point("head")[1]).toBeCloseTo(species.eyeHeight, 1);
  expect(point("tip_l")[0]).toBeLessThan(.26);
  pose("swim", 0);
  const high = point("tip_l", .038, -.152, -.018);
  pose("swim", 10);
  expect(high[1] - point("tip_l", .038, -.152, -.018)[1]).toBeGreaterThan(.45);
  expect(point("tip_l")[0] - point("tip_r")[0]).toBeGreaterThan(.94);
  expect(point("foot_l")[2]).toBeLessThan(-.42);
  expect(point("head")[1]).toBeCloseTo(species.swimEyeHeight!, 1);
  const [x, y, z] = point("tip_l", .012, -.042, 0);
  rayZones(rig, rig.solved, x, 2, z, 0, -1, 0, 3);
  expect(rig.names[zoneHit.bone]).toBe("tip_l");
  expect(rayZones(rig, rig.solved, x, y + .18, 2, 0, 0, -1, 3)).toBe(0);
});

test("the beak closes as the peck lands and the hit follows the head", () => {
  function gap() {
    const [x, y, z] = point("bite"), lower = point("jaw", 0, -.08, .194);
    return Math.hypot(x - lower[0], y - lower[1], z - lower[2]);
  }
  pose("idle", 0);
  expect(gap()).toBeLessThan(.026);
  const strike = species.bite!.lands!;
  pose("attack", strike - 3);
  expect(gap()).toBeGreaterThan(.09);
  pose("attack", strike);
  expect(gap()).toBeLessThan(.026);
  const [, y, z] = point("head");
  expect(z).toBeGreaterThan(.24);
  rayZones(rig, rig.solved, 2, y, z, -1, 0, 0, 3);
  expect(rig.names[zoneHit.bone]).toBe("head");
});
