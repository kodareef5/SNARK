import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { KAPROSUCHUS, KAPROSUCHUS_REGIONS } from "../../content/creatures/kaprosuchus.ts";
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
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const species = KAPROSUCHUS.find(d => d.type === "species")!;
const saddle = KAPROSUCHUS.find(d => d.type === "item" && d.saddle)!;
if (saddle.type !== "item" || !saddle.saddle) throw new Error("Iguanodon needs a saddle");
const seats = saddle.saddle.seats;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/kaprosuchus/kaprosuchus.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const meshes = fromArt(() => unpackMeshes(pack));
const body = fromArt(() => meshes.find(m => m.id === species.mesh)!);
const gear = fromArt(() => meshes.find(m => m.id === saddle.id + "/worn")!);

function pose(name: string, tick: number, strike?: number, grab = false) {
  sampleClip(rig.clips.get(name)!, tick, rig.a);
  if (strike !== undefined) {
    const move = grab ? species.combat!.secondary! : species.combat!.primary!;
    layer(rig.a, rig.clips.get(move.clip)!, strike, Uint8Array.from(move.bones!, name => rig.names.indexOf(name)));
  }
  solve(rig, rig.a, rig.solved);
}

function point(part: string) {
  const p: [number, number, number] = [0, 0, 0], s = rig.sockets.get(part);
  boneToModel(rig.solved, s?.bone ?? rig.names.indexOf(part), s?.x ?? 0, s?.y ?? 0, s?.z ?? 0, p);
  return p;
}

test("the low detail model keeps the tail, jaw and all six colours", () => {
  for (const mesh of [body, gear]) {
    expect(mesh.materials).toHaveLength(1);
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThan(146);
  }
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(12200);
  expect(gear.lods[0]!.indices.length / 3).toBeLessThanOrEqual(2680);
  for (const bone of ["tail_6", "jaw", "toes_l", "toes_r", "head"]) {
    expect(body.lods.at(-1)!.bones!.includes(rig.names.indexOf(bone)), bone).toBe(true);
  }
  for (const [i, region] of KAPROSUCHUS_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
  }
});

test("the rider sits low on the leather and reaches the fittings", () => {
  const grid = new TriangleGrid(gear.lods[0]!), back = new TriangleGrid(body.lods[0]!);
  pose("idle", 0);
  expect(seats.map(s => s.id)).toEqual(["rider"]);
  expect(seats[0]!.driver).toBe(true);
  for (const seat of seats) {
    const at = point(seat.socket!);
    seat.anchor.forEach((value, i) => expect(at[i]).toBeCloseTo(value, 3));
    expect(grid.nearest(...at), seat.id).toBeLessThan(.005);
    expect(back.nearest(...at), seat.id).toBeLessThan(.1);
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

test("a diagonal pair of feet plants together at a trot", () => {
  for (const foot of ["palm_l", "foot_r"]) {
    pose("trot", 1);
    const [x, y, z] = point(foot);
    pose("trot", 5);
    const [nextX, nextY, nextZ] = point(foot);
    expect(y).toBeCloseTo(0, 2);
    expect(nextY).toBeCloseTo(0, 2);
    expect(nextX).toBeCloseTo(x, 2);
    expect(z - nextZ).toBeCloseTo(4 * 4.05 / 30, 2);
  }
});

test("the swimming wave drives the tail while the head stays above water", () => {
  pose("swim", 0);
  const left = point("tail_6")[0];
  expect(point("head")[1]).toBeGreaterThan(species.swimDepth!);
  pose("swim", 15);
  expect(point("head")[1]).toBeGreaterThan(species.swimDepth!);
  expect(Math.abs(point("tail_6")[0] - left)).toBeGreaterThan(.58);
});

test("the grab opens wide in flight and shuts on contact", () => {
  const move = species.combat!.secondary!;
  function gap(tick: number) {
    pose("jump", tick - move.leap!, tick, true);
    const [x, y, z] = point("mouth"), tip = point("bite");
    return Math.hypot(x - tip[0], y - tip[1], z - tip[2]);
  }
  expect(gap(move.lands - 3)).toBeGreaterThan(.4);
  expect(gap(move.lands)).toBeLessThan(.08);
  const [x, y, z] = point(move.impale!.socket);
  const tip = point("bite");
  expect(Math.hypot(x - tip[0], y - tip[1], z - tip[2])).toBeLessThan(.24);
});

test("the swimming bite follows the head and leaves the seat steady", () => {
  pose("swim", 3);
  const seat = point("seat");
  const idle = point("bite");
  pose("swim", 3, species.combat!.primary!.lands);
  expect(point("seat")).toEqual(seat);
  expect(idle[1] - point("bite")[1]).toBeGreaterThan(.16);
  const [, y, z] = point("head");
  rayZones(rig, rig.solved, 3, y, z, -1, 0, 0, 6);
  expect(rig.names[zoneHit.bone]).toBe("head");
  expect(rayZones(rig, rig.solved, 3, y + .55, z, -1, 0, 0, 6)).toBe(0);
});
