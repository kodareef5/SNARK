import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { IGUANODON, IGUANODON_REGIONS } from "../../content/creatures/iguanodon.ts";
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
import { readPng, sampleImage } from "../../tools/pack/png-read.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const species = IGUANODON.find(d => d.type === "species")!;
const saddle = IGUANODON.find(d => d.type === "item" && d.saddle)!;
if (saddle.type !== "item" || !saddle.saddle) throw new Error("Iguanodon needs a saddle");
const seats = saddle.saddle.seats;
const pack = fromArt(() => parsePack(readFileSync(SOURCE + "/core/creatures/iguanodon/iguanodon.snpk")));
const rig = fromArt(() => buildRig(pack.header.rigs[0]!, pack.clips)!);
const meshes = fromArt(() => unpackMeshes(pack));
const body = fromArt(() => meshes.find(m => m.id === species.mesh)!);
const gear = fromArt(() => meshes.find(m => m.id === saddle.id + "/worn")!);

function pose(name: string, tick: number, strike?: number, jab = false) {
  sampleClip(rig.clips.get(name)!, tick, rig.a);
  if (strike !== undefined) {
    const move = jab ? species.combat!.secondary! : species.combat!.primary;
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
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThan(126);
  }
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(10700);
  expect(gear.lods[0]!.indices.length / 3).toBeLessThanOrEqual(2680);
  for (const bone of ["tail_6", "toes_l", "toes_r", "head"]) {
    expect(body.lods.at(-1)!.bones!.includes(rig.names.indexOf(bone)), bone).toBe(true);
  }
  for (const [i, region] of IGUANODON_REGIONS.entries()) {
    expect(body.lods[body.flat!]!.colors.includes(REGION_BASE + i), region.name).toBe(true);
  }
});

test("both eyes keep their amber fibres and wet highlights under all six dyes", () => {
  const { positions, bones, uvs } = body.lods[0]!;
  const texture = (part: string) => readPng(SOURCE + "/core/creatures/iguanodon/tex/iguanodon_" + part + ".png");
  const base = texture("base"), roughness = texture("packed"), masks = [texture("mask"), texture("mask2")];
  for (const side of [1, -1]) {
    const i = positions.findIndex((x, i) => i % 3 === 0 &&
      Math.hypot(x - side * .176, positions[i + 1]! - 2.374, positions[i + 2]! - 1.9575) < .004);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(bones![i / 3]).toBe(rig.names.indexOf("head"));
    const sample = (image: typeof base, x = 0, y = 0, reach = 2) => {
      const rgb: number[] = [];
      sampleImage(image, uvs![2 * i / 3]! + x / base.width, uvs![2 * i / 3 + 1]! + y / base.height, reach, rgb);
      return rgb;
    };
    for (const mask of masks) expect(sample(mask, 0, 0, 28)).toEqual([0, 0, 0]);
    expect(sample(roughness)[1]).toBeLessThan(65);
    expect(Math.max(...sample(base))).toBeLessThan(25);
    const iris = sample(base, 8, 51, 5);
    expect(iris[0]! - iris[2]!).toBeGreaterThan(100);
    expect(Math.min(...sample(base, 25, -23))).toBeGreaterThan(210);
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

test("the upright stride and the four-legged stride share hind foot timing", () => {
  for (const name of ["run", "quad_run"]) {
    pose(name, 1);
    const [x, y, z] = point("foot_l");
    const hand = point("palm_r");
    pose(name, 3);
    const [nextX, nextY, nextZ] = point("foot_l");
    const step = 2 * species.walkSpeed * species.sprintMul / 30;
    expect(y).toBeCloseTo(0, 2);
    expect(nextY).toBeCloseTo(0, 2);
    expect(nextX).toBeCloseTo(x, 2);
    expect(z - nextZ).toBeCloseTo(step, 2);
    if (name === "quad_run") {
      expect(hand[1]).toBeCloseTo(0, 2);
      expect(hand[2] - point("palm_r")[2]).toBeCloseTo(step, 2);
    } else expect(hand[1]).toBeGreaterThan(.45);
  }
});

test("the left thumb thrusts forward while the other draws back", () => {
  pose("idle", 0);
  const before = point("thumb");
  const right = point("palm_r");
  pose("idle", 0, species.combat!.secondary!.lands, true);
  expect(point("thumb")[2] - before[2]).toBeGreaterThan(.31);
  expect(point("palm_r")[2]).toBeLessThan(right[2]);
});

test("a running nip follows the head without shifting the saddle", () => {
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

test("a standing Iguanodon lowers its bill to nip and closes it on contact", () => {
  const move = species.combat!.primary;
  function gap(tick: number) {
    pose("idle", 1, tick);
    const [x, y, z] = point("mouth"), tip = point("bite");
    return Math.hypot(x - tip[0], y - tip[1], z - tip[2]);
  }
  const open = gap(move.lands - 2);
  expect(open - gap(move.lands)).toBeGreaterThan(.06);
  expect(point("bite")[1] - move.radius).toBeLessThan(1.7);
  expect(point("bite")[2]).toBeGreaterThan(1.8);
});
