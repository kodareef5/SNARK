import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { TEK_ANKY_RIDER, TEK_ANKY_SEAT_ANCHOR } from "../../content/creatures/tek_anky-fit.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { putCanopy, readShell, shellPoint, type ShellInstance } from "../../client/core/render/field-shell.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { fieldMeshes } from "../../tools/pack/field.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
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

test("the Tek Anky covers both shoulders and clears the rider", () => {
  const { rig } = art, b = rig.names.indexOf("chest");
  const radius = rig.capR[b]!;
  const top = rig.rest[3 * b + 1]! + Math.max(rig.capA[3 * b + 1]!, rig.capB[3 * b + 1]!) + radius;
  expect(top).toBeGreaterThan(2.55);
  expect(top).toBeLessThan(TEK_ANKY_SEAT_ANCHOR[1]);
  const z = rig.rest[3 * b + 2]!;
  expect(z + Math.min(rig.capA[3 * b + 2]!, rig.capB[3 * b + 2]!) - radius).toBeLessThan(-1.5);
  expect(z + Math.max(rig.capA[3 * b + 2]!, rig.capB[3 * b + 2]!) + radius).toBeGreaterThan(2.2);
});

test("the Tek Anky rider meets the throne, pedals and upright controls", () => {
  expect(gapAtSocket("seat")).toBeLessThan(.008);
  const seat = atFrame("cannon", 0, "seat");
  TEK_ANKY_SEAT_ANCHOR.forEach((value, i) => expect(seat[i]!).toBeCloseTo(value, 3));
  for (const sole of TEK_ANKY_RIDER.soles.sockets) expect(gapAtSocket(sole)).toBeLessThan(.008);
  for (const hand of TEK_ANKY_RIDER.hands) {
    expect(gapAtSocket(hand)).toBeCloseTo(TEK_ANKY_RIDER.grips.radius, 3);
  }
  for (const knee of TEK_ANKY_RIDER.knees) expect(gapAtSocket(knee)).toBeGreaterThan(.09);
});

test("the blue sill meets the whole cockpit rim and stays on it through recoil", () => {
  const { rig, surface } = art;
  const glass = fieldMeshes().find(m => m.id === "core:tek_canopy")!.lods[0]!;
  const at = rig.names.indexOf("chest") * BONE_FLOATS;
  const bones = new Float32Array(rig.bones * BONE_FLOATS);
  const bytes = new Uint8Array(INSTANCE_BYTES);
  atFrame("cannon", 31, "seat");
  writeBones(bones, 0, rig.solved, rig.rest, null, 3, 2, 7, 1.32);
  putCanopy(bytes, 0, bones, at);
  const shell = readShell(bytes, 0, {} as ShellInstance);
  const point = new Float64Array(6);
  const hit: Nearest = { triangle: -1, x: 0, y: 0, z: 0, u: 0, v: 0, w: 0, d2: Infinity };
  const p = glass.positions;
  let width = 0, front = 0, back = 0;
  for (let v = 0; v < glass.colors.length; v++) {
    if (glass.colors[v] !== 8) continue;
    const i = v*3, x = p[i]!, y = p[i+1]!, z = p[i+2]!;
    width = Math.max(width, Math.abs(x));
    front = Math.max(front, z);
    back = Math.min(back, z);
    for (const t of [0, .5]) {
      const mid = (j: number) => p[i+j]!*(1-t) + p[i+3+j]!*t;
      expect(surface.nearest(mid(0), mid(1)+.04, mid(2), .055, hit)).toBe(true);
    }
    shellPoint(point, x, y, z, shell, 8);
    for (let row = 0; row < 3; row++) {
      const r = at + row*4;
      const hull = bones[r]!*x + bones[r+1]!*y + bones[r+2]!*z + bones[r+3]!;
      expect(Math.abs(point[row]! - hull)).toBeLessThan(.001);
    }
  }
  expect(width).toBeGreaterThan(.60);
  expect(front).toBeGreaterThan(.90);
  expect(back).toBeLessThan(-.55);
});

test("both tubes brace, fire together and recoil independently of the chest", () => {
  for (const [i, name] of ["muzzle", "muzzle_r"].entries()) {
    expect(gapAtSocket(name)).toBeLessThan(.008);
    const start = atFrame("cannon", 0, name), fire = atFrame("cannon", 28, name);
    expect(fire[0]!).toBeCloseTo(i ? -1.105 : 1.105, 3);
    expect(fire[1]!).toBeLessThan(start[1]! - .10);
    expect(fire[2]!).toBeCloseTo(start[2]!, 3);
    const pull = fire[2]! - atFrame("cannon", 31, name)[2]!;
    const chassis = atFrame("cannon", 28, "seat")[2]! - atFrame("cannon", 31, "seat")[2]!;
    expect(pull - chassis).toBeGreaterThan(.19);
    expect(atFrame("cannon", 69, name)[2]!).toBeCloseTo(start[2]!, 3);
  }
});

test("the Tek Anky swings its club low through the centre of the strike", () => {
  const end = "club_contact";
  expect(gapAtSocket(end)).toBeLessThan(.01);
  const [x, y, z] = atFrame("club", 30, end);
  expect(Math.abs(x!)).toBeLessThan(.03);
  expect(y!).toBeGreaterThan(.67);
  expect(y!).toBeLessThan(1.1);
  expect(z!).toBeGreaterThan(6.6);
  expect(atFrame("club", 20, end)[0]!).toBeLessThan(-2);
  expect(atFrame("club", 40, end)[0]!).toBeGreaterThan(2);
});

test("the Tek Anky plants its front foot and keeps its club and guns at distance", () => {
  const name = "fore_foot_l", heel = atFrame("walk", 2, name), mid = atFrame("walk", 12, name);
  expect(Math.abs(heel[1]!)).toBeLessThan(.009);
  expect(Math.abs(mid[1]!)).toBeLessThan(.009);
  expect(mid[2]! - heel[2]!).toBeCloseTo(-1.68 * 10 / 60, 2);
  const far = art.mesh.lods.at(-1)!;
  const club = art.rig.names.indexOf("tail_6");
  const marks = [...far.bones!.keys()].filter(v => far.bones![v] === club);
  expect(Math.min(...marks.map(v => far.positions[3 * v + 2]!))).toBeLessThan(-6.95);
  expect(Math.max(...marks.map(v => far.positions[3 * v]!))).toBeGreaterThan(.56);
  for (const joint of ["fore_paw_l", "hind_paw_r", "gun_l", "gun_r"]) {
    expect(far.bones).toContain(art.rig.names.indexOf(joint));
  }
});
