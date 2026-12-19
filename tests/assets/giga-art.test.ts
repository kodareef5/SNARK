import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { writeBones } from "../../client/core/render/characters.ts";
import { GIGA, GIGA_REGIONS } from "../../content/creatures/giga.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { layer } from "../../shared/anim/creature.ts";
import { HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { fitRiderControls, RIDER_TARGET_FLOATS } from "../../shared/anim/rider-controls.ts";
import { gripPose, GRIP_POSE_FLOATS } from "../../shared/anim/rider-grips.ts";
import { soleOffsets } from "../../shared/anim/rider-soles.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { riderTargets } from "../../shared/anim/seat.ts";
import { boneToModel, rayZones, solve, Solved, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { skin } from "../../tools/art/measure.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { readPng, sampleImage } from "../../tools/pack/png-read.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const species = GIGA.find(d => d.type === "species")!;
const saddle = GIGA.find(d => d.type === "item" && d.saddle)!;
if (saddle.type !== "item" || !saddle.saddle) throw new Error("Giganotosaurus needs a saddle");
const seats = saddle.saddle.seats;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/giga/giga.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const meshes = fromArt(() => unpackMeshes(pack));
const body = fromArt(() => meshes.find(m => m.id === species.mesh)!);
const gear = fromArt(() => meshes.find(m => m.id === saddle.id + "/worn")!);

function pose(name: string, tick: number, strike?: number) {
  sampleClip(rig.clips.get(name)!, tick, rig.a);
  if (strike !== undefined) {
    const move = species.combat!.primary;
    layer(rig.a, rig.clips.get(move.clip)!, strike, Uint8Array.from(move.bones!, name => rig.names.indexOf(name)));
  }
  solve(rig, rig.a, rig.solved);
}

function point(part: string) {
  const p: [number, number, number] = [0, 0, 0], s = rig.sockets.get(part);
  boneToModel(rig.solved, s?.bone ?? rig.names.indexOf(part), s?.x ?? 0, s?.y ?? 0, s?.z ?? 0, p);
  return p;
}

test("the flat hide retains the crest, tail and feet", () => {
  for (const mesh of [body, gear]) {
    expect(mesh.materials).toHaveLength(1);
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThan(300);
  }
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(16800);
  expect(gear.lods[0]!.indices.length / 3).toBeLessThanOrEqual(5200);
  for (const bone of ["tail_6", "toes_l", "toes_r", "head"]) {
    expect(body.lods.at(-1)!.bones!.includes(rig.names.indexOf(bone)), bone).toBe(true);
  }
  for (const [i, region] of GIGA_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
  }
});

test("each raised cornea carries a dark pupil, amber iris and sky glint", () => {
  const pic = readPng(SOURCE + "/core/creatures/giga/tex/base.png");
  const { positions, uvs, bones } = body.lods[0]!;
  for (const side of [1, -1]) {
    const centre = positions.findIndex((x, i) => i % 3 === 0 &&
      Math.hypot(x - side * .661, positions[i + 1]! - 7.148, positions[i + 2]! - 7.167) < .01) / 3;
    expect(centre).toBeGreaterThanOrEqual(0);
    expect(bones![centre]).toBe(rig.names.indexOf("head"));
    const sample = (x: number, y: number) => {
      const colour: number[] = [];
      sampleImage(pic, uvs![2 * centre]! + x / pic.width, uvs![2 * centre + 1]! + y / pic.height, 2, colour);
      return colour;
    };
    expect(Math.max(...sample(0, 0))).toBeLessThan(25);
    const amber = sample(-20, 8);
    expect(amber[0]! - amber[2]!).toBeGreaterThan(110);
    expect(Math.min(...sample(36, -37))).toBeGreaterThan(212);
  }
});

test("at rest the lower jaw reaches just inside the snout", () => {
  const mesh = body.lods[0]!, posed = new Float64Array(mesh.positions.length);
  const matrices = new Float32Array(rig.bones * 12);
  pose("idle", 0);
  writeBones(matrices, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
  skin(mesh, matrices, posed);
  function tip(bone: string) {
    const id = rig.names.indexOf(bone);
    let end = -Infinity;
    for (const [i, joint] of mesh.bones!.entries()) if (joint === id) end = Math.max(end, posed[3 * i + 2]!);
    return end;
  }
  const inset = tip("head") - tip("jaw");
  expect(inset).toBeGreaterThan(.02);
  expect(inset).toBeLessThan(.18);
});

test("the shoulder saddle rests on the back and carries both grips and treads", () => {
  const grid = new TriangleGrid(gear.lods[0]!), back = new TriangleGrid(body.lods[0]!);
  pose("idle", 0);
  for (const seat of seats) {
    const at = point(seat.socket!);
    seat.anchor.forEach((value, i) => expect(at[i]).toBeCloseTo(value, 3));
    expect(grid.nearest(...at), seat.id).toBeLessThan(.005);
    expect(back.nearest(...at), seat.id).toBeLessThan(.25);
    const rider = seat.rider!;
    for (const side of [0, 1] as const) {
      const sole = point(rider.soles!.sockets[side]);
      expect(grid.nearest(...sole)).toBeLessThan(.005);
      const [x, y, z] = point(rider.hands[side]);
      for (const sign of [-1, 1]) expect(grid.nearest(x + sign * rider.grips!.radius, y, z)).toBeLessThan(.005);
      expect((z - at[2]) * (seat.rearFacing ? -1 : 1)).toBeGreaterThan(.23);
    }
  }
});

test("both human rigs can grip the bars and plant their boots at a sprint", () => {
  const humans = parsePack(readFileSync(SOURCE + "/core/humans/human-bodies/human-bodies.snpk"));
  pose("run", 5);
  for (const seat of seats) {
    const targets = new Float64Array(RIDER_TARGET_FLOATS);
    expect(riderTargets(rig, rig.solved, seat, targets)).toBe(true);
    expect(targets[1]).toBeGreaterThan(.14);
    expect(targets[3]).toBeGreaterThan(.23);
    const { radius, span } = seat.rider!.grips!;
    for (const human of humans.header.rigs) {
      const rest = Float32Array.from(human.rest), grip = human.grips!.find(g => g.mesh.includes("/hide/"))!;
      const boots = human.soles!.find(s => s.mesh.includes("/hide/"))!;
      const hands = new Float64Array(GRIP_POSE_FLOATS), feet = new Float64Array(6);
      expect(gripPose(grip, radius, span[0], span[1], null, hands)).toBe(true);
      expect(soleOffsets(boots.points, rest, null, feet)).toBe(true);
      const rider = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
      mountPose(createMountMotion(), { role: "ride", tick: 0, startTick: 0, durationTicks: 1 }, rider);
      solve(HUMAN, rider, solved, rest);
      const error = fitRiderControls(rider, solved, rest, null, targets, true, undefined, feet, hands);
      expect(error, seat.id).toBeLessThan(.001);
    }
  }
});

test("the long walk and sprint keep each foot planted through weight transfer", () => {
  expect(species.walkSpeed).toBeLessThan(3);
  expect(species.walkSpeed * species.sprintMul).toBeLessThan(9);
  for (const gait of ["walk", "run"]) {
    const cycle = rig.clips.get(gait)!.frames, speed = species.walkSpeed * (gait === "run" ? species.sprintMul : 1);
    expect(rig.strides.get(gait)).toBeCloseTo(cycle * speed / 30, 2);
    for (const [foot, tick] of [["foot_l", 0], ["foot_r", cycle / 2]] as const) {
      pose(gait, tick);
      const [x, y, z] = point(foot);
      const ticks = Math.floor(cycle * .375);
      pose(gait, tick + ticks);
      const [nextX, nextY, nextZ] = point(foot);
      expect(y).toBeCloseTo(0, 2);
      expect(nextY).toBeCloseTo(0, 2);
      expect(nextX).toBeCloseTo(x, 2);
      expect(z - nextZ).toBeCloseTo(ticks * speed / 30, 2);
      pose(gait, tick + Math.round(cycle * (gait === "run" ? .72 : .82)));
      expect(point(foot)[1]).toBeGreaterThan(gait === "run" ? 1 : .6);
    }
  }
});

test("a running bite reaches down without moving the saddle", () => {
  pose("run", 3);
  const seat = point("seat"), idle = point("bite");
  pose("run", 3, species.combat!.primary.lands);
  expect(point("seat")).toEqual(seat);
  expect(idle[1] - point("bite")[1]).toBeGreaterThan(3.2);
  const [, y, z] = point("head");
  rayZones(rig, rig.solved, 3, y, z, -1, 0, 0, 6);
  expect(rig.names[zoneHit.bone]).toBe("head");
  expect(rayZones(rig, rig.solved, 3, y + 2, z, -1, 0, 0, 6)).toBe(0);
});

test("the jaws part for the roar and meet over the target on the hit", () => {
  const move = species.combat!.primary;
  function gap() {
    const [x, y, z] = point("mouth"), tip = point("bite");
    return Math.hypot(x - tip[0], y - tip[1], z - tip[2]);
  }
  expect(rig.clips.get(move.clip)!.frames).toBe(move.ticks + 1);
  pose("idle", 0, move.lands - 6);
  expect(gap()).toBeGreaterThan(2.4);
  expect(point("bite")[0]).toBeGreaterThan(1);
  pose("idle", 0, move.lands);
  expect(gap()).toBeLessThan(.22);
  const [x, y, z] = point("bite");
  expect(Math.hypot(x, y - .3, z - 7.5)).toBeLessThan(move.radius);
  pose("idle", 0, move.through + 3);
  expect(point("bite")[0]).toBeLessThan(-1);
  pose("idle", 0);
  const roar = species.combat!.secondary!;
  layer(rig.a, rig.clips.get(roar.clip)!, roar.lands, Uint8Array.from(roar.bones!, name => rig.names.indexOf(name)));
  solve(rig, rig.a, rig.solved);
  expect(gap()).toBeGreaterThan(1.66);
  expect(point("bite")[1]).toBeGreaterThan(7);
});
