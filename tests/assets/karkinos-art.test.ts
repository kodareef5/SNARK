import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { KARKINOS_ARMS, KARKINOS, KARKINOS_REGIONS } from "../../content/creatures/karkinos.ts";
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

const species = KARKINOS.find(d => d.type === "species")!;
const saddle = KARKINOS.find(d => d.type === "item" && d.saddle)!;
if (saddle.type !== "item" || !saddle.saddle) throw new Error("Karkinos needs a saddle");
const seats = saddle.saddle.seats;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/karkinos/karkinos.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const meshes = fromArt(() => unpackMeshes(pack));
const body = fromArt(() => meshes.find(m => m.id === species.mesh)!);
const gear = fromArt(() => meshes.find(m => m.id === saddle.id + "/worn")!);

function pose(name: string, tick: number, left?: string, right?: string, frame = 0) {
  sampleClip(rig.clips.get(name)!, tick, rig.a);
  function apply(clip: string, bones: string[]) {
    layer(rig.a, rig.clips.get(clip)!, frame, Uint8Array.from(bones, name => rig.names.indexOf(name)));
  }
  if (left) apply(left, KARKINOS_ARMS.l);
  if (right) apply(right, KARKINOS_ARMS.r);
  solve(rig, rig.a, rig.solved);
}

function point(part: string) {
  const p: [number, number, number] = [0, 0, 0], s = rig.sockets.get(part);
  boneToModel(rig.solved, s?.bone ?? rig.names.indexOf(part), s?.x ?? 0, s?.y ?? 0, s?.z ?? 0, p);
  return p;
}

test("the distant shell keeps its walking legs and pincers", () => {
  for (const mesh of [body, gear]) {
    expect(mesh.materials).toHaveLength(1);
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThan(380);
  }
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(17700);
  expect(gear.lods[0]!.indices.length / 3).toBeLessThanOrEqual(4100);
  for (const bone of ["finger_l", "finger_r", "toe_1_l", "toe_0_r", "toe_2_l", "toe_3_r"]) {
    expect(body.lods.at(-1)!.bones!.includes(rig.names.indexOf(bone)), bone).toBe(true);
  }
  for (const [i, region] of KARKINOS_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
  }
});

test("the saddle follows the shell and carries both grips and treads", () => {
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


test("the shell crosses its supporting legs while the free legs lift", () => {
  expect(rig.ground?.legs).toHaveLength(8);
  for (const [foot, tick] of [["foot_0_l", 0], ["foot_3_l", 8], ["foot_2_r", 8], ["foot_1_r", 0]] as const) {
    pose("run", tick);
    const [x, y, z] = point(foot);
    pose("run", tick + 5);
    const [nextX, nextY, nextZ] = point(foot);
    expect(y).toBeCloseTo(0, 2);
    expect(nextY).toBeCloseTo(0, 2);
    expect(nextX).toBeCloseTo(x, 2);
    expect(z - nextZ).toBeCloseTo(5 * species.walkSpeed * species.tamedSprintMul! / 30, 2);
    pose("run", tick + 11);
    expect(point(foot)[1]).toBeGreaterThan(.39);
  }
});

test("the carapace takes a shell hit and the gap beneath it stays clear", () => {
  pose("idle", 0);
  rayZones(rig, rig.solved, 0, 6, 0, 0, -1, 0, 7);
  expect(rig.names[zoneHit.bone]).toBe("shell");
  expect(rayZones(rig, rig.solved, 0, 1, -3, 0, 0, 1, 6)).toBe(0);
  pose("torpor_idle", 10);
  expect(point("shell")[1]).toBeLessThan(1.5);
});

test("either pincer can strike while the other carries its own catch", () => {
  const { primary, secondary } = species.combat!;
  pose("idle", 0);
  const seat = point("seat");
  pose("idle", 0, "hold_l", undefined, 12);
  const carry = point(primary.impale!.socket);
  pose("idle", 0, "hold_l", secondary!.clip, secondary!.lands);
  expect(point(primary.impale!.socket)).toEqual(carry);
  expect(point(secondary!.socket)[1]).toBeLessThan(secondary!.radius);
  expect(carry[1]).toBeGreaterThan(2);
  expect(point("seat")).toEqual(seat);
  pose("idle", 0, primary.clip, "hold_r", primary.lands);
  expect(point(primary.socket)[1]).toBeLessThan(primary.radius);
  expect(point(secondary!.impale!.socket)[0]).toBeCloseTo(-carry[0], 2);
});

test("a grab lifts the catch into the hold and a throw opens the pincer", () => {
  pose("idle", 0, "grab_l", undefined, 12);
  const reach = point("carry_l");
  expect(reach[1]).toBeLessThan(1.2);
  pose("idle", 0, "grab_l", undefined, 23);
  const held = point("carry_l"), closed = point("tip_l");
  expect(held[1] - reach[1]).toBeGreaterThan(1);
  pose("idle", 0, "hold_l");
  expect(point("carry_l")).toEqual(held);
  pose("idle", 0, "throw_l");
  expect(point("tip_l")).toEqual(closed);
  pose("idle", 0, "throw_l", undefined, 12);
  expect(point("carry_l")[1]).toBeGreaterThan(4);
  expect(point("carry_l")[1] - point("tip_l")[1]).toBeGreaterThan(.27);
});
