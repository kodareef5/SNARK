import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { BASILOSAURUS_SEAT_ANCHOR } from "../../content/creatures/basilosaurus-fit.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { SEAT_FLOATS, seatFrame } from "../../shared/anim/seat.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const pack = parsePack(readFileSync(SOURCE + "/core/creatures/basilosaurus/basilosaurus.snpk"));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const meshes = unpackMeshes(pack);
const body = meshes.find(m => m.id === "core:basilosaurus")!;
const saddle = meshes.find(m => m.id === "core:saddle_basilosaurus/worn")!;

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

test("the whale carries one atlas and keeps both flukes at distance", () => {
  expect(saddle.rig).toBe(body.rig);
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(9200);
  expect(saddle.lods[0]!.indices.length / 3).toBeLessThanOrEqual(5520);
  for (const mesh of [body, saddle]) {
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThan(100);
    expect(mesh.materials).toHaveLength(1);
    const material = mesh.materials![0]!;
    for (const layer of ["base", "normal", "mro"] as const) {
      expect(mesh.textures![material[layer]]!.id).toBe(material.id + "/" + layer);
    }
  }
  const far = body.lods.at(-1)!;
  for (const bone of ["fluke_l", "fluke_r", "tip_l", "tip_r"]) {
    expect(far.bones!.includes(rig.names.indexOf(bone))).toBe(true);
  }
});

test("the seat, grips and stirrups stay on the saddle through a bank", () => {
  const grid = new TriangleGrid(saddle.lods[0]!);
  const frame = new Float64Array(SEAT_FLOATS);
  pose("idle", 0);
  const seat = point("seat");
  BASILOSAURUS_SEAT_ANCHOR.forEach((value, axis) => expect(seat[axis]).toBeCloseTo(value, 3));
  const back = new TriangleGrid(body.lods[0]!);
  expect(back.nearest(...seat)).toBeLessThan(.13);
  expect(grid.nearest(...seat)).toBeLessThan(.006);
  pose("swim_turn", 20);
  seatFrame(rig.solved, rig.sockets.get("seat")!, 0, 0, 0, 0, frame, 0);
  function rest(name: string) {
    const p = point(name);
    return seat.map((s, axis) => s + p.reduce((v, x, i) => v + (x - frame[i]!) * frame[3 + axis + 3 * i]!, 0));
  }
  for (const side of ["l", "r"]) {
    const [x, y, z] = rest("sole_" + side), [a, b, c] = rest("grip_" + side);
    for (const d of [-1, 1]) {
      expect(grid.nearest(x!, y!, z! + d * .07)).toBeLessThan(.006);
      expect(grid.nearest(a! + d * .018, b!, c!)).toBeLessThan(.005);
    }
  }
});

test("the stroke bends vertically behind a steady seat and grows in a sprint", () => {
  pose("swim", 0);
  const top = joint("flukes", 1);
  expect(joint("spine_8", 1)).toBeLessThan(1.2);
  pose("swim", 37);
  expect(joint("spine_8", 1)).toBeGreaterThan(1.5);
  const cruise = top - joint("flukes", 1);
  expect(cruise).toBeGreaterThan(1.6);
  pose("swim_surge", 0);
  const surge = joint("flukes", 1);
  pose("swim_surge", 19);
  expect(surge - joint("flukes", 1)).toBeGreaterThan(cruise + .75);
  expect(Math.abs(joint("flukes", 0))).toBeLessThan(.2);
  expect(point("seat")[1]).toBeCloseTo(BASILOSAURUS_SEAT_ANCHOR[1], 2);
});

test("flippers steer through a bank, a dive and a climb", () => {
  pose("swim_turn", 0);
  expect(joint("flukes", 0)).toBeLessThan(-1);
  expect(point("head")[0]).toBeGreaterThan(.35);
  pose("swim_ascend", 0);
  const raised = joint("tip_l", 1);
  pose("swim_descend", 0);
  expect(raised - joint("tip_l", 1)).toBeGreaterThan(.32);
});

test("the jaw opens before the charge and closes on the bite contact", () => {
  pose("attack", 6);
  const draw = point("bite")[2];
  pose("attack", 9);
  const gap = point("head")[1] - point("mouth")[1];
  for (const frame of [12, 13, 15]) {
    pose("attack", frame);
    const [x, y, z] = point("bite");
    expect(Math.abs(x)).toBeLessThan(.1);
    expect(y).toBeGreaterThan(1.29);
    expect(y).toBeLessThan(1.53);
    expect(z - draw).toBeGreaterThan(.5);
    expect(z).toBeCloseTo(6.4, 1);
    expect(point("head")[1] - point("mouth")[1]).toBeLessThan(gap / 2);
  }
});
