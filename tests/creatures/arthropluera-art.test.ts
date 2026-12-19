import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { ARTHROPLUERA_RIDER, ARTHROPLUERA_SEAT_ANCHOR } from "../../content/creatures/arthropluera-fit.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { advanceCreature, CreatureAnim, poseCreatureOn } from "../../shared/anim/creature.ts";
import { Gait } from "../../shared/anim/gait.ts";
import { AnimState, SPEED_STEP } from "../../shared/anim/pose.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { TriangleGrid, type Nearest } from "../../tools/pack/refit.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const art = fromArt(() => {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/creatures/arthropluera/arthropluera.snpk", import.meta.url)));
  const all = unpackMeshes(pack);
  const mesh = all.find(m => m.id === "core:arthropluera")!;
  const fine = all.find(m => m.id === "core:saddle_arthropluera/worn")!.lods[0]!;
  return { mesh, saddle: fine.positions, rig: buildRig(pack.header.rigs[0]!, pack.clips)!, surface: new TriangleGrid(fine.positions, fine.indices, .12) };
});

function gapAtSocket(name: string, surface = art.surface): number {
  const { rig } = art, socket = rig.sockets.get(name)!;
  const i = 3 * socket.bone;
  const hit: Nearest = { triangle: -1, x: 0, y: 0, z: 0, u: 0, v: 0, w: 0, d2: Infinity };
  const found = surface.nearest(rig.rest[i]! + socket.x, rig.rest[i + 1]! + socket.y,
    rig.rest[i + 2]! + socket.z, .18, hit);
  return found ? Math.sqrt(hit.d2) : Infinity;
}

function atFrame(clipName: string, frame: number, socketName: string): number[] {
  const { rig } = art, socket = rig.sockets.get(socketName)!;
  sampleClip(rig.clips.get(clipName)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
  const position = [0, 0, 0];
  boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, position);
  return position;
}

test("the Arthropluera saddle fits the hands and boots across moving plates", () => {
  const back = art.mesh.lods[0]!;
  const plates = new TriangleGrid(back.positions, back.indices, .12);
  expect(gapAtSocket("seat", plates)).toBeLessThan(.105);
  expect(gapAtSocket("seat")).toBeLessThan(.006);
  for (const hand of ARTHROPLUERA_RIDER.hands) {
    expect(gapAtSocket(hand)).toBeCloseTo(ARTHROPLUERA_RIDER.grips.radius, 3);
  }
  for (const sole of ARTHROPLUERA_RIDER.soles.sockets) expect(gapAtSocket(sole)).toBeLessThan(.006);
  const { rig, saddle } = art, seat = rig.sockets.get("seat")!;
  const rear = saddle.filter((_, i) => i % 3 === 0 && saddle[i + 2]! < .6);
  expect(Math.max(...rear.map(Math.abs))).toBeLessThan(.42);
  ARTHROPLUERA_SEAT_ANCHOR.forEach((x, i) => {
    expect(rig.rest[3 * seat.bone + i]! + [seat.x, seat.y, seat.z][i]!).toBeCloseTo(x, 3);
  });
});

test("the bite lunges on the front legs while the rear claws hold", () => {
  const foot = "toe_foot_12_l", rear = atFrame("attack", 6, foot);
  const pull = atFrame("attack", 6, "bite"), contact = atFrame("attack", 12, "bite");
  expect(pull[1]!).toBeGreaterThan(1.45);
  expect(pull[1]! - contact[1]!).toBeGreaterThan(1.1);
  expect(contact[2]! - pull[2]!).toBeGreaterThan(.92);
  expect(contact[2]!).toBeGreaterThan(3);
  expect(Math.abs(contact[0]!)).toBeLessThan(.07);
  expect(contact[1]!).toBeLessThan(.74);
  expect(atFrame("attack", 12, foot)[2]!).toBeCloseTo(rear[2]!, 2);
});

test("the spit rises above the armoured back and kicks the head back", () => {
  const start = atFrame("spit", 0, "mouth"), shot = atFrame("spit", 13, "mouth");
  expect(shot[1]! - start[1]!).toBeGreaterThan(.25);
  expect(shot[1]!).toBeGreaterThan(1);
  expect(shot[2]! - atFrame("spit", 16, "mouth")[2]!).toBeGreaterThan(.11);
});

test("the claw wave travels at walking speed and survives at distance", () => {
  const toe = "toe_foot_5_l", start = atFrame("walk", 0, toe), planted = atFrame("walk", 4, toe);
  expect(Math.abs(planted[1]!)).toBeLessThan(.003);
  expect(start[2]! - planted[2]!).toBeCloseTo(1.95 * 4 / 30, 2);
  expect(atFrame("walk", 9, toe)[1]!).toBeGreaterThan(.07);
  expect(atFrame("walk", 9, "toe_foot_5_r")[1]!).toBeLessThan(.003);
  const far = art.mesh.lods.at(-2)!;
  for (const bone of ["foot_4_l", "foot_12_r", "tip_l", "tail"]) {
    expect(far.bones).toContain(art.rig.names.indexOf(bone));
  }
});

test("the front claw holds the ground as the walking body passes over it", () => {
  const { mesh, rig } = art, skin = mesh.lods[0]!;
  const anim = new CreatureAnim(rig, 2.925, 2.8, null, true);
  const state = new AnimState(), gait = new Gait(), speed = 1.95;
  state.speed = Math.round(speed / SPEED_STEP);
  const foot = rig.names.indexOf("foot_0_l"), p = skin.positions;
  let toe = -1;
  for (let i = 0; i < skin.bones!.length; i++) {
    if (skin.bones![i] === foot && (toe < 0 || p[3*i+1]! < p[3*toe+1]!)) toe = i;
  }
  expect(skin.weights![4*toe]).toBe(1);
  const [x, y, z] = p.slice(3*toe, 3*toe+3).map((v, k) => v - rig.rest[3*foot+k]!);
  const planted: number[] = [];
  for (let tick = 0; tick < 12; tick++) {
    const distance = speed * tick / 30;
    advanceCreature(anim, gait, state, tick, 0, distance, 0, 1);
    poseCreatureOn(anim, state, tick, null, 0, 0, distance, 0, 1, gait);
    const claw = [0, 0, 0];
    boneToModel(rig.solved, foot, x!, y!, z!, claw);
    if (Math.abs(claw[1]!) < .003) planted.push(claw[2]! + distance);
  }
  expect(planted.length).toBeGreaterThanOrEqual(6);
  expect(Math.max(...planted) - Math.min(...planted)).toBeLessThan(.004);
});

test("the antennae flex along their length as they sweep past the head", () => {
  const { rig, mesh } = art;
  sampleClip(rig.clips.get("idle")!, 0, rig.a);
  sampleClip(rig.clips.get("idle")!, 38, rig.b);
  for (const joint of ["pedicel_l", "flagellum_l", "tip_l"]) {
    const bone = rig.names.indexOf(joint);
    expect(mesh.lods[0]!.bones).toContain(bone);
    const change = rig.a.rot.slice(4*bone, 4*bone+4).map((v, i) => v - rig.b.rot[4*bone+i]!);
    expect(Math.hypot(...change)).toBeGreaterThan(.06);
  }
});

test("the swimming tail sweeps both ways as the raised head levels out", () => {
  const { rig } = art;
  const tail = rig.names.indexOf("tail");
  const mouth = atFrame("swim", 0, "mouth");
  const left = rig.solved.pos[3 * tail]!;
  atFrame("swim", 15, "mouth");
  expect(left - rig.solved.pos[3 * tail]!).toBeGreaterThan(.27);
  expect(atFrame("idle", 0, "mouth")[1]! - mouth[1]!).toBeGreaterThan(.32);
});
