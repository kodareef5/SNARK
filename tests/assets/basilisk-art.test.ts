import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { BASILISK_SEAT_ANCHOR } from "../../content/creatures/basilisk-fit.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { CreatureAnim, creaturePose } from "../../shared/anim/creature.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { DIG_TICKS } from "../../shared/sim/burrow.ts";
import { ACT_COOL, ACT_EQUIP } from "../../shared/sim/weapon.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const pack = parsePack(readFileSync(SOURCE + "/core/creatures/basilisk/basilisk.snpk"));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const meshes = unpackMeshes(pack);
const body = meshes.find(m => m.id === "core:basilisk")!;
const saddle = meshes.find(m => m.id === "core:saddle_basilisk/worn")!;

function pose(name: string, frame: number) {
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}

function point(name: string) {
  const p: [number, number, number] = [0, 0, 0], socket = rig.sockets.get(name)!;
  boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, p);
  return p;
}

function joint(name: string, axis: number) {
  return rig.solved.pos[3 * rig.names.indexOf(name) + axis]!;
}

test("the snake and its mound share a single material and survive at distance", () => {
  expect(saddle.rig).toBe(body.rig);
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(14500);
  expect(saddle.lods[0]!.indices.length / 3).toBeLessThanOrEqual(5100);
  for (const mesh of [body, saddle]) {
    expect(mesh.materials).toHaveLength(1);
    const material = mesh.materials![0]!;
    for (const layer of ["base", "normal", "mro"] as const) {
      expect(mesh.textures![material[layer]]!.id).toBe(material.id + "/" + layer);
    }
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(126);
  }
  const far = body.lods.at(-1)!;
  expect(far.bones!.includes(rig.names.indexOf("earth"))).toBe(true);
  expect(far.bones!.includes(rig.names.indexOf("tail_21"))).toBe(true);
});

test("the seat, both stirrups and both grips meet the rider", () => {
  pose("idle", 0);
  const grid = new TriangleGrid(saddle.lods[0]!);
  const seat = point("seat");
  BASILISK_SEAT_ANCHOR.forEach((value, axis) => expect(seat[axis]).toBeCloseTo(value, 3));
  const back = new TriangleGrid(body.lods[0]!);
  expect(back.nearest(...seat)).toBeLessThan(.13);
  expect(grid.nearest(...seat)).toBeLessThan(.006);
  for (const side of ["l", "r"]) {
    const [x, y, z] = point("sole_" + side), [a, b, c] = point("grip_" + side);
    for (const d of [-1, 1]) {
      expect(grid.nearest(x, y, z + d * .07)).toBeLessThan(.006);
      expect(grid.nearest(a + d * .018, b, c)).toBeLessThan(.005);
    }
  }
});

test("the walk sends each bend rearward while the rider stays centred", () => {
  pose("walk", 0);
  expect(joint("tail_6", 0)).toBeGreaterThan(.5);
  pose("walk", 20);
  expect(joint("tail_6", 0)).toBeLessThan(-.3);
  expect(joint("tail_9", 0)).toBeGreaterThan(.5);
  pose("walk", 48);
  expect(joint("tail_9", 0)).toBeLessThan(-.3);
  expect(Math.abs(point("seat")[0])).toBeLessThan(.16);
  expect(joint("tail_9", 1)).toBeCloseTo(.25, 1);
  expect(Math.abs(point("head")[0])).toBeLessThan(.16);
});

test("the running tip follows the bend with less sway than the trunk", () => {
  pose("run", 6);
  const trunk = joint("tail_9", 0);
  expect(trunk).toBeGreaterThan(.8);
  expect(joint("tail_14", 0)).toBeLessThan(-.8);
  pose("run", 12);
  expect(joint("tail_21", 0)).toBeGreaterThan(.4);
  expect(joint("tail_21", 0)).toBeLessThan(.75 * trunk);
  expect(Math.abs(point("head")[0])).toBeLessThan(.16);
});

test("the jaws open, then close on a low target beyond four metres", () => {
  pose("attack", 10);
  const jaw = rig.names.indexOf("jaw") * 4, open = rig.a.rot[jaw]!;
  pose("attack", 14);
  expect(open - rig.a.rot[jaw]!).toBeGreaterThan(.28);
  const [x, y, z] = point("bite");
  expect(Math.abs(x)).toBeLessThan(.03);
  expect(y).toBeCloseTo(.65, 1);
  expect(z).toBeCloseTo(4.74, 1);
  expect(Math.abs(point("mouth")[1] - y)).toBeLessThan(.05);
});

test("the head dives first and loose stones settle over the buried rider", () => {
  const dirt = rig.names.indexOf("earth");
  pose("idle", 0);
  expect(rig.solved.stretch![dirt]).toBeLessThan(.02);
  pose("burrow", 4);
  expect(point("head")[1]).toBeGreaterThan(3.3);
  pose("burrow", 9);
  expect(point("head")[1]).toBeLessThan(-.9);
  expect(point("seat")[1]).toBeGreaterThan(BASILISK_SEAT_ANCHOR[1] - .14);
  pose("burrow", 18);
  const crest = joint("stones", 1);
  expect(joint("tail_21", 1)).toBeGreaterThan(1.3);
  expect(joint("tail_11", 1)).toBeLessThan(-1);
  pose("burrow", 30);
  expect(crest - joint("stones", 1)).toBeGreaterThan(.29);
  expect(point("seat")[1]).toBeLessThan(-3);
  expect(joint("tail_21", 1)).toBeLessThan(-4);
  expect(rig.capR[dirt]).toBeGreaterThan(.7);
  expect(rig.solved.stretch![dirt]).toBeCloseTo(1, 3);
  const mesh = body.lods[0]!;
  let top = -Infinity;
  mesh.bones!.forEach((bone, i) => {
    if (bone === dirt) top = Math.max(top, mesh.positions[3 * i + 1]!);
  });
  const height = joint("earth", 1) + top - rig.rest[3 * dirt + 1]!;
  expect(height).toBeGreaterThan(.24);
  expect(height).toBeLessThan(.35);
});

test("the Basilisk breaks through head first and unwinds a cancelled dive", () => {
  const anim = new CreatureAnim(rig, 3.6, 3.5, { burrow: true }), state = new AnimState();
  function at(act: number, hold: number, tick: number) {
    state.setAction(act, hold, 0);
    creaturePose(anim, state, tick, rig.a);
    solve(rig, rig.a, rig.solved);
  }
  at(ACT_COOL, 0, 6);
  expect(point("head")[1]).toBeGreaterThan(1);
  expect(point("seat")[1]).toBeLessThan(-1);
  expect(Math.abs(joint("stones", 2) - point("head")[2])).toBeLessThan(.3);
  at(ACT_COOL, 0, 12);
  expect(point("head")[1]).toBeGreaterThan(3.2);
  expect(joint("tail_21", 1)).toBeLessThan(-4);
  at(ACT_EQUIP, 0, 11);
  const dive = rig.solved.pos.slice();
  at(ACT_COOL, 1, DIG_TICKS - 11);
  expect(rig.solved.pos).toEqual(dive);
});
