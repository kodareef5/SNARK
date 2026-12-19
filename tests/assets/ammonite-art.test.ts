import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { AMMONITE, AMMONITE_REGIONS } from "../../content/creatures/ammonite.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, rayZones, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/ammonite/ammonite.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const body = fromArt(() => unpackMeshes(pack).find(m => m.id === "core:ammonite")!);
const fine = fromArt(() => body.lods[0]!);

function pose(name: string, frame: number) {
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}

function joint(name: string, axis: number) {
  return rig.solved.pos[3 * rig.names.indexOf(name) + axis]!;
}

test("the spiral stays rigid and a hit near its rear rim reaches the shell", () => {
  expect(body.materials).toHaveLength(1);
  expect(fine.indices.length / 3).toBeLessThanOrEqual(9000);
  expect(body.lods.at(-1)!.indices.length / 3).toBeLessThan(100);
  const shell = rig.names.indexOf("shell");
  let rigid = 0;
  for (let v = 0; v < fine.positions.length / 3; v++) {
    if (fine.positions[3 * v + 2]! > .45) continue;
    if (fine.bones![v] === shell && fine.weights![4 * v] === 1) rigid++;
    else throw new Error("Soft tissue extends into the spiral");
  }
  expect(rigid).toBeGreaterThan(2000);
  pose("swim_idle", 0);
  expect(rayZones(rig, rig.solved, -1, .6, -.55, 1, 0, 0, 2)).toBe(ZONE_TORSO);
  expect(rayZones(rig, rig.solved, -1, .6, -.8, 1, 0, 0, 2)).toBe(0);
});

test("the hovering shell rises while the two fans curl out of phase", () => {
  pose("swim_idle", 26);
  const high = joint("shell", 1);
  const left = joint("fan_3_l", 1), right = joint("fan_3_r", 1);
  pose("swim_idle", 53);
  expect(joint("fan_3_l", 1) - left).toBeGreaterThan(.03);
  expect(joint("fan_3_r", 1) - right).toBeLessThan(-.025);
  pose("swim_idle", 106);
  expect(high - joint("shell", 1)).toBeGreaterThan(.08);
  for (const name of ["feel_3_l", "feel_3_r", "crest_3_l", "scoop_3_l"]) {
    expect(body.lods[2]!.bones!.includes(rig.names.indexOf(name))).toBe(true);
  }
});

test("faster jets drive the shell farther and the crown steers the ascent", () => {
  function stroke(name: string) {
    const length = rig.clips.get(name)!.frames;
    pose(name, .2 * length);
    const high = joint("shell", 2);
    pose(name, .8 * length);
    return high - joint("shell", 2);
  }
  expect(stroke("swim_sprint")).toBeGreaterThan(stroke("swim") * 1.3);
  pose("swim_turn", 0);
  expect(joint("fan_3_r", 1) - joint("fan_3_l", 1)).toBeGreaterThan(.15);
  pose("swim_ascend", 0);
  const high = joint("feel_3_l", 1);
  pose("swim_descend", 0);
  expect(high - joint("feel_3_l", 1)).toBeGreaterThan(.2);
});

test("the defensive pulse draws the head in and sweeps the outer arms back", () => {
  pose("attack", 6);
  const head = joint("head", 2), fan = joint("fan_3_l", 2);
  pose("attack", 13);
  expect(head - joint("head", 2)).toBeGreaterThan(.12);
  expect(fan - joint("fan_3_l", 2)).toBeGreaterThan(.2);
});

test("the shell rolls onto its side and the arms clear the seabed", () => {
  pose("death", rig.clips.get("death")!.frames - 1);
  expect(joint("shell", 1)).toBeCloseTo(.25, 1);
  const p = [0, 0, 0];
  let lowest = Infinity;
  for (let v = 0; v < fine.positions.length / 3; v++) {
    let height = 0;
    for (let k = 4 * v; k < 4 * v + 4; k++) {
      const bone = fine.joints![k]!, rest = 3 * bone, at = 3 * v;
      boneToModel(rig.solved, bone, fine.positions[at]! - rig.rest[rest]!,
        fine.positions[at + 1]! - rig.rest[rest + 1]!, fine.positions[at + 2]! - rig.rest[rest + 2]!, p);
      height += fine.weights![k]! * p[1]!;
    }
    lowest = Math.min(lowest, height);
  }
  expect(lowest).toBeGreaterThanOrEqual(0);
  expect(lowest).toBeLessThan(.015);
});

test("the shell and arm tips keep their own colours at distance", () => {
  expect(AMMONITE.find(d => d.type === "species")!.regions).toEqual(AMMONITE_REGIONS);
  const material = body.materials![0]!;
  for (const role of ["mask", "mask2"] as const) {
    expect(body.textures![material[role]]!.role).toBe(role);
  }
  const far = body.lods[body.flat!]!;
  const shell = AMMONITE_REGIONS.findIndex(r => r.name === "Shell");
  const tips = AMMONITE_REGIONS.findIndex(r => r.name === "Arm markings");
  expect(far.colors.some((c, i) => c === REGION_BASE + shell && far.positions[3 * i + 2]! < -.6)).toBe(true);
  expect(far.colors.some((c, i) => c === REGION_BASE + tips && far.positions[3 * i + 2]! > 1)).toBe(true);
  for (const [i, region] of AMMONITE_REGIONS.entries()) {
    expect(far.colors.includes(REGION_BASE + i), region.name).toBe(true);
    expect(new Set(region.colors.map(([c]) => c)).size, region.name).toBeGreaterThan(1);
  }
});
