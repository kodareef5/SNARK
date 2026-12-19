import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ANKYLO_SEAT_ANCHOR } from "../../content/creatures/ankylo-fit.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { SEAT_FLOATS, seatFrame } from "../../shared/anim/seat.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const pack = parsePack(readFileSync(SOURCE + "/core/creatures/ankylo/ankylo.snpk"));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const meshes = unpackMeshes(pack);
const body = meshes.find(m => m.id === "core:ankylo")!;
const saddle = meshes.find(m => m.id === "core:saddle_ankylo/worn")!;

function pose(name: string, frame: number) {
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}

function point(name: string) {
  const p: [number, number, number] = [0, 0, 0], socket = rig.sockets.get(name)!;
  boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, p);
  return p;
}

test("the shell and saddle each use one material and a small distant mesh", () => {
  expect(saddle.rig).toBe(body.rig);
  expect(body.lods[0]!.indices.length / 3).toBeLessThan(13400);
  expect(saddle.lods[0]!.indices.length / 3).toBeLessThanOrEqual(5400);
  for (const mesh of [body, saddle]) {
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThan(100);
    expect(mesh.materials).toHaveLength(1);
    const material = mesh.materials![0]!;
    for (const layer of ["base", "normal", "mro"] as const) {
      expect(mesh.textures![material[layer]]!.id).toBe(material.id + "/" + layer);
    }
  }
});

test("the twin girths clear the spikes and the rider meets both stirrups", () => {
  pose("idle", 0);
  const grid = new TriangleGrid(saddle.lods[0]!);
  const seat = point("seat");
  ANKYLO_SEAT_ANCHOR.forEach((value, axis) => expect(seat[axis]).toBeCloseTo(value, 3));
  const back = new TriangleGrid(body.lods[0]!);
  expect(back.nearest(...seat)).toBeLessThan(.13);
  expect(grid.nearest(...seat)).toBeLessThan(.006);
  for (const side of ["l", "r"]) {
    const [x, y, z] = point("sole_" + side), [a, b, c] = point("grip_" + side);
    for (const d of [-1, 1]) {
      expect(grid.nearest(x, y, z + d * .07)).toBeLessThan(.006);
      expect(grid.nearest(a + d * .018, b, c)).toBeLessThan(.005);
    }
    const sign = Math.sign(x);
    for (const channel of [-.158, .226]) {
      expect(grid.nearest(sign * (channel < 0 ? 1.08 : 1.02), 1.1, channel)).toBeLessThan(.05);
    }
    expect(grid.nearest(sign * 1.17, 1.09, 0)).toBeGreaterThan(.10);
  }
});

test("the saddle turns with the hips and keeps all rider contacts in place", () => {
  const frame = new Float64Array(SEAT_FLOATS);
  const contacts = ["grip_l", "grip_r", "knee_l", "knee_r", "rest_l", "rest_r", "sole_l", "sole_r"];
  function sample(tick: number) {
    pose("club", tick);
    seatFrame(rig.solved, rig.sockets.get("seat")!, 0, 0, 0, 0, frame);
    return contacts.flatMap(name => {
      const p = point(name);
      return [0, 1, 2].map(axis => p.reduce((s, v, i) => s + (v - frame[i]!) * frame[3 + axis + 3 * i]!, 0));
    });
  }
  const rest = sample(0);
  for (const tick of [8, 18, 23, 27, 35, 44]) {
    const local = sample(tick);
    expect(Math.max(...local.map((v, i) => Math.abs(v - rest[i]!)))).toBeLessThan(.001);
    if (tick === 23) expect(frame[11]).toBeCloseTo(-1, 3);
    if (tick === 44) expect(frame[11]).toBeCloseTo(1, 3);
  }
});

test("the club winds back then sweeps low through a rock directly ahead", () => {
  const club = (tick: number) => {
    pose("club", tick);
    return point("club_contact");
  };
  expect(club(8)[0]).toBeGreaterThan(1.8);
  expect(club(18)[0]).toBeLessThan(-3.5);
  const [x, y, z] = club(23);
  expect(Math.abs(x)).toBeLessThan(.04);
  expect(y).toBeGreaterThan(.45);
  expect(y).toBeLessThan(.85);
  expect(z).toBeCloseTo(3.76, 1);
  expect(club(27)[0]).toBeGreaterThan(3.5);
  expect(club(44)[2]).toBeLessThan(-3.7);
});

test("the beak closes and reaches down as the secondary bite lands", () => {
  pose("attack", 9);
  const jaw = rig.names.indexOf("jaw") * 4, open = rig.a.rot[jaw]!;
  pose("attack", 12);
  expect(open - rig.a.rot[jaw]!).toBeGreaterThan(.35);
  const [, y, z] = point("mouth");
  expect(y).toBeLessThan(.9);
  expect(z).toBeGreaterThan(2.5);
});

test("the front foot plants through the stride and braces between spin steps", () => {
  const foot = (name: string, tick: number) => {
    pose(name, tick);
    return point("fore_foot_l");
  };
  const walk = foot("walk", 0), next = foot("walk", 10);
  expect(next[1]).toBeCloseTo(0, 2);
  expect(walk[2] - next[2]).toBeCloseTo(rig.strides.get("walk")! * 10 / rig.clips.get("walk")!.frames, 2);
  const first = foot("club", 20), last = foot("club", 21);
  expect(Math.hypot(...last.map((v, i) => v - first[i]!))).toBeLessThan(.015);
  expect(foot("club", 23)[1]).toBeGreaterThan(.1);
});
