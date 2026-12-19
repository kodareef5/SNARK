import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { GALLIMIMUS, GALLIMIMUS_REGIONS } from "../../content/creatures/gallimimus.ts";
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

const species = GALLIMIMUS.find(d => d.type === "species")!;
const saddle = GALLIMIMUS.find(d => d.type === "item" && d.saddle)!;
if (saddle.type !== "item" || !saddle.saddle) throw new Error("Gallimimus needs a saddle");
const seats = saddle.saddle.seats;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/gallimimus/gallimimus.snpk")));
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

test("the flat skin keeps the bars, tail and feet while the saddle thins", () => {
  for (const mesh of [body, gear]) {
    expect(mesh.materials).toHaveLength(1);
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThan(100);
  }
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(8200);
  expect(gear.lods[0]!.indices.length / 3).toBeLessThanOrEqual(5200);
  for (const bone of ["tail_6", "toes_l", "toes_r", "head"]) {
    expect(body.lods.at(-1)!.bones!.includes(rig.names.indexOf(bone)), bone).toBe(true);
  }
  for (const [i, region] of GALLIMIMUS_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
  }
});

test("all three riders sit on the leather and reach their own fittings", () => {
  const grid = new TriangleGrid(gear.lods[0]!), back = new TriangleGrid(body.lods[0]!);
  pose("idle", 0);
  expect(seats.map(s => s.id)).toEqual(["rider", "front", "rear"]);
  expect(seats[0]!.driver).toBe(true);
  expect(seats[2]!.rearFacing).toBe(true);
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

test("both feet push against the ground before the airborne sprint phase", () => {
  for (const [foot, tick] of [["foot_l", 0], ["foot_r", 6]] as const) {
    pose("run", tick);
    const [x, y, z] = point(foot);
    pose("run", tick + 2);
    const [nextX, nextY, nextZ] = point(foot);
    expect(y).toBeCloseTo(0, 2);
    expect(nextY).toBeCloseTo(0, 2);
    expect(nextX).toBeCloseTo(x, 2);
    expect(z - nextZ).toBeCloseTo(2 * species.walkSpeed * species.sprintMul / 30, 2);
    pose("run", tick + 4);
    expect(point("foot_l")[1]).toBeGreaterThan(.23);
    expect(point("foot_r")[1]).toBeGreaterThan(.23);
  }
});

test("a running nip follows the head without shifting any seat", () => {
  const strike = species.combat!.primary.lands;
  pose("run", 3);
  const seatsBefore = seats.map(seat => point(seat.socket!));
  const idle = point("bite");
  pose("run", 3, strike);
  expect(seats.map(seat => point(seat.socket!))).toEqual(seatsBefore);
  expect(idle[1] - point("bite")[1]).toBeGreaterThan(.85);
  const [, y, z] = point("head");
  rayZones(rig, rig.solved, 3, y, z, -1, 0, 0, 6);
  expect(rig.names[zoneHit.bone]).toBe("head");
  expect(rayZones(rig, rig.solved, 3, y + .55, z, -1, 0, 0, 6)).toBe(0);
});

test("a standing bird lowers its bill to nip and closes it on contact", () => {
  const move = species.combat!.primary;
  function gap(tick: number) {
    pose("idle", 1, tick);
    const [x, y, z] = point("mouth"), tip = point("bite");
    return Math.hypot(x - tip[0], y - tip[1], z - tip[2]);
  }
  const open = gap(move.lands - 2);
  expect(open - gap(move.lands)).toBeGreaterThan(.06);
  expect(point("bite")[1] - move.radius).toBeLessThan(1.7);
  expect(point("bite")[2]).toBeGreaterThan(2.6);
});
