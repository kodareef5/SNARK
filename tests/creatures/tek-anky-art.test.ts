import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { TEK_ANKY } from "../../content/creatures/tek_anky.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { TriangleGrid, type Nearest } from "../../tools/pack/refit.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const art = fromArt(() => {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/creatures/tek_anky/tek_anky.snpk", import.meta.url)));
  const mesh = unpackMeshes(pack).find(m => m.id === "core:tek_anky")!;
  const fine = mesh.lods[0]!;
  return { mesh, rig: buildRig(pack.header.rigs[0]!, pack.clips)!, surface: new TriangleGrid(fine.positions, fine.indices, .12) };
});

function gapAtSocket(name: string): number {
  const { rig, surface } = art, socket = rig.sockets.get(name)!;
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

test("the Anky hull reaches the shoulders and clears the space above the seat", () => {
  const { rig } = art, b = rig.names.indexOf("hull");
  const radius = rig.capR[b]!;
  const top = rig.rest[3 * b + 1]! + Math.max(rig.capA[3 * b + 1]!, rig.capB[3 * b + 1]!) + radius;
  expect(top).toBeGreaterThan(1.89);
  expect(top).toBeLessThan(2.15);
  const z = rig.rest[3 * b + 2]!;
  expect(z + Math.min(rig.capA[3 * b + 2]!, rig.capB[3 * b + 2]!) - radius).toBeLessThan(-1.5);
  expect(z + Math.max(rig.capA[3 * b + 2]!, rig.capB[3 * b + 2]!) + radius).toBeGreaterThan(1.35);
});

test("the Anky rider meets the seat, footboards and round handgrips", () => {
  expect(gapAtSocket("seat")).toBeLessThan(.008);
  for (const side of ["l", "r"]) {
    expect(gapAtSocket("sole_" + side)).toBeLessThan(.008);
    const radius = gapAtSocket("grip_" + side);
    expect(radius).toBeGreaterThan(.024);
    expect(radius).toBeLessThan(.035);
  }
});

test("the striking face swings through the Anky's declared attack bearing", () => {
  const def = TEK_ANKY.find(d => d.type === "species")!;
  if (def.type !== "species") throw Error("Missing Anky");
  const hit = def.combat!.primary!, aim = def.combat!.ai!.primary!;
  expect(gapAtSocket(hit.socket!)).toBeLessThan(.012);
  const [x, , z] = atFrame(hit.clip!, hit.lands!, hit.socket!);
  expect(Math.abs(Math.atan2(-x!, z!) * 180 / Math.PI - aim.bearing)).toBeLessThan(aim.arc);
  expect(Math.abs(Math.hypot(x!, z!) - aim.distance)).toBeLessThan(hit.radius!);
  expect(atFrame(hit.clip!, 9, hit.socket!)[0]!).toBeGreaterThan(0);
});

test("the Anky plants its front tread and keeps its club at distance", () => {
  const name = "front_l_foot", heel = atFrame("walk", 2, name), mid = atFrame("walk", 12, name);
  expect(Math.abs(heel[1]!)).toBeLessThan(.009);
  expect(Math.abs(mid[1]!)).toBeLessThan(.009);
  expect(mid[2]! - heel[2]!).toBeCloseTo(-.92 * 10 / 27, 2);
  const far = art.mesh.lods.at(-1)!;
  const club = art.rig.names.indexOf("tail_5"), toes = art.rig.names.indexOf(name);
  const marks = [...far.bones!.keys()].filter(v => far.bones![v] === club);
  expect(Math.min(...marks.map(v => far.positions[3 * v + 2]!))).toBeLessThan(-4.1);
  expect(Math.max(...marks.map(v => far.positions[3 * v]!))).toBeGreaterThan(.7);
  expect(far.bones).toContain(toes);
});
