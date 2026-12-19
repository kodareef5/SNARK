import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ARCHAEOPTERYX, ARCHAEOPTERYX_REGIONS } from "../../content/creatures/archaeopteryx.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const pack = parsePack(readFileSync(SOURCE + "/core/creatures/archaeopteryx/archaeopteryx.snpk"));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const meshes = unpackMeshes(pack);
const body = meshes.find(m => m.id === "core:archaeopteryx")!;

function pose(name: string, frame: number) {
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}

function point(name: string) {
  const p: [number, number, number] = [0, 0, 0], socket = rig.sockets.get(name)!;
  boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, p);
  return p;
}

function tip(side: "l" | "r") {
  const v: [number, number, number] = [0, 0, 0];
  boneToModel(rig.solved, rig.names.indexOf("tips_" + side), side === "l" ? .26 : -.26, 0, -.097, v);
  return v;
}

test("the bird keeps its tail and both wing tips on the distant mesh", () => {
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(7100);
  expect(body.materials).toHaveLength(1);
  const material = body.materials![0]!;
  for (const layer of ["base", "normal", "mro", "mask", "mask2"] as const) {
    expect(body.textures![material[layer]]!.id).toBe(material.id + "/" + layer);
  }
  const far = body.lods.at(-1)!;
  expect(far.indices.length / 3).toBeLessThanOrEqual(64);
  for (const bone of ["tips_l", "tips_r", "tail_4"]) {
    expect(far.bones!.includes(rig.names.indexOf(bone))).toBe(true);
  }
});

test("both feet hold the ground through the dash and sprint", () => {
  for (const [name, speed] of [["walk", 4.8], ["run", 7.92]] as const) {
    const frames = rig.clips.get(name)!.frames;
    expect(30 * rig.strides.get(name)! / frames).toBeCloseTo(speed, 3);
    for (const side of ["l", "r"]) {
      const touch = side === "l" ? 0 : frames / 2;
      pose(name, touch);
      const plant = point("foot_" + side);
      pose(name, touch + 1);
      const next = point("foot_" + side);
      expect(plant[1]).toBeCloseTo(0, 3);
      expect(next[1]).toBeCloseTo(0, 3);
      expect(plant[2] - next[2]).toBeCloseTo(speed / 30, 3);
    }
  }
});

test("the dive flares the folded wings and brakes before touchdown", () => {
  pose("idle", 0);
  expect(tip("l")[0] - tip("r")[0]).toBeLessThan(.25);
  pose("attack", 4);
  expect(point("foot_l")[1]).toBeCloseTo(0, 3);
  expect(tip("l")[1]).toBeGreaterThan(.9);
  pose("attack", 14);
  expect(tip("l")[0] - tip("r")[0]).toBeGreaterThan(1.8);
  pose("attack", 21);
  expect(tip("r")[1]).toBeGreaterThan(1);
  for (const tick of [24, 25]) {
    pose("attack", tick);
    expect(point("foot_r")[1]).toBeCloseTo(0, 3);
    expect(tip("r")[1]).toBeGreaterThan(.05);
  }
  pose("attack", 35);
  expect(tip("l")[0] - tip("r")[0]).toBeLessThan(.25);
});

test("the dive holds its contact between both extended feet, then retracts", () => {
  for (const tick of [14, 16, 19]) {
    pose("attack", tick);
    const [x, y, z] = point("talons");
    expect(Math.abs(x)).toBeLessThan(.01);
    expect(y).toBeCloseTo(.09, 2);
    expect(z).toBeCloseTo(.41, 2);
    for (const side of ["l", "r"]) {
      const foot = point("foot_" + side);
      expect(Math.abs(foot[0])).toBeCloseTo(.077, 2);
      expect(z - foot[2]).toBeCloseTo(.08, 2);
    }
  }
  pose("attack", 24);
  expect(point("talons")[2]).toBeLessThan(.1);
});

test("the pale bars cross both wings and the tail takes a separate colour", () => {
  expect(ARCHAEOPTERYX.find(d => d.type === "species")!.regions).toEqual(ARCHAEOPTERYX_REGIONS);
  const far = body.lods[body.flat!]!;
  const bars = ARCHAEOPTERYX_REGIONS.findIndex(r => r.name === "Wing bars");
  const tail = ARCHAEOPTERYX_REGIONS.findIndex(r => r.name === "Tail");
  for (const side of [-1, 1]) {
    expect(far.colors.some((c, i) => c === REGION_BASE + bars && side * far.positions[3 * i]! > .5)).toBe(true);
  }
  expect(far.colors.some((c, i) => c === REGION_BASE + tail && far.positions[3 * i + 2]! < -1)).toBe(true);
  for (const [i, region] of ARCHAEOPTERYX_REGIONS.entries()) {
    expect(far.colors.includes(REGION_BASE + i), region.name).toBe(true);
    expect(new Set(region.colors.map(([c]) => c)).size, region.name).toBeGreaterThan(1);
  }
});
