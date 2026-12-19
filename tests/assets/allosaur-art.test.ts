import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ALLOSAUR_RIDER, ALLOSAUR_SEAT_ANCHOR } from "../../content/creatures/allosaur-fit.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { layer } from "../../shared/anim/creature.ts";
import { HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { fitRiderControls, RIDER_TARGET_FLOATS } from "../../shared/anim/rider-controls.ts";
import { gripPose, GRIP_POSE_FLOATS } from "../../shared/anim/rider-grips.ts";
import { soleOffsets } from "../../shared/anim/rider-soles.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { riderTargets } from "../../shared/anim/seat.ts";
import { boneToModel, solve, Solved } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const pack = parsePack(readFileSync(SOURCE + "/core/creatures/allosaur/allosaur.snpk"));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const meshes = unpackMeshes(pack), body = meshes.find(m => m.id === "core:allosaur")!;
const worn = meshes.find(m => m.id === "core:saddle_allosaur/worn")!;
const biteBones = Uint8Array.from(["neck_1", "neck_2", "head", "jaw"], n => rig.names.indexOf(n));

function at(name: string, tick: number, socket: string) {
  const clip = rig.clips.get(name)!;
  if (name === "attack") {
    sampleClip(rig.clips.get("idle")!, 0, rig.a);
    layer(rig.a, clip, tick, biteBones);
  } else sampleClip(clip, tick, rig.a);
  solve(rig, rig.a, rig.solved);
  const s = rig.sockets.get(socket)!, p: [number, number, number] = [0, 0, 0];
  boneToModel(rig.solved, s.bone, s.x, s.y, s.z, p);
  return p;
}

test("a pack hunter and its saddle each use one material and thin out at range", () => {
  expect(worn.rig).toBe(body.rig);
  expect(body.lods[0]!.indices.length / 3).toBeLessThanOrEqual(11700);
  expect(worn.lods[0]!.indices.length / 3).toBeLessThanOrEqual(3900);
  for (const mesh of [body, worn]) {
    expect(mesh.materials).toHaveLength(1);
    expect(mesh.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(94);
  }
});

test("the hand and boot contacts lie on both grips and both treads", () => {
  const grid = new TriangleGrid(worn.lods[0]!);
  const seat = at("idle", 0, "seat"), { hands, grips, soles } = ALLOSAUR_RIDER;
  ALLOSAUR_SEAT_ANCHOR.forEach((v, i) => expect(seat[i]).toBeCloseTo(v, 3));
  const back = new TriangleGrid(body.lods[0]!);
  expect(back.nearest(...seat)).toBeLessThan(.13);
  expect(grid.nearest(...seat)).toBeLessThan(.005);
  for (const side of [0, 1] as const) {
    const [x, y, z] = at("idle", 0, soles.sockets[side]);
    for (const dz of [-.5, 0, .5]) expect(grid.nearest(x, y, z + dz * soles.half[1])).toBeLessThan(.005);
    const [gx, gy, gz] = at("idle", 0, hands[side]);
    for (const sign of [-1, 1]) expect(grid.nearest(gx + sign * grips.radius, gy, gz)).toBeLessThan(.005);
  }
});

test("the rider keeps both grips and stirrups in reach through a lunge", () => {
  const humans = parsePack(readFileSync(SOURCE + "/core/humans/human-bodies/human-bodies.snpk"));
  const seat = { id: "rider", socket: "seat", anchor: ALLOSAUR_SEAT_ANCHOR, rider: ALLOSAUR_RIDER, entry: [1.45, 0, ALLOSAUR_SEAT_ANCHOR[2]] } as const;
  const controls = new Float64Array(RIDER_TARGET_FLOATS), { radius, span } = ALLOSAUR_RIDER.grips;
  at("gash", 13, "seat");
  expect(riderTargets(rig, rig.solved, seat, controls)).toBe(true);
  for (const human of humans.header.rigs) {
    const rest = Float32Array.from(human.rest), grip = human.grips!.find(g => g.mesh.includes("/hide/"))!;
    const boots = human.soles!.find(s => s.mesh.includes("/hide/"))!;
    const hands = new Float64Array(GRIP_POSE_FLOATS), feet = new Float64Array(6);
    expect(gripPose(grip, radius, span[0], span[1], null, hands)).toBe(true);
    expect(soleOffsets(boots.points, rest, null, feet)).toBe(true);
    const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
    mountPose(createMountMotion(), { role: "ride", tick: 0, startTick: 0, durationTicks: 1 }, pose);
    solve(HUMAN, pose, solved, rest);
    expect(fitRiderControls(pose, solved, rest, null, controls, true, undefined, feet, hands)).toBeLessThan(.001);
  }
});

test("a running hunter plants each foot at sprint speed", () => {
  for (const [foot, f] of [["foot_l", 0], ["foot_r", 8]] as const) {
    const start = at("run", f, foot), end = at("run", f + 4, foot);
    expect(end[1]).toBeCloseTo(0, 2);
    expect(start[2] - end[2]).toBeCloseTo(4 * 11.4 / 30, 2);
  }
});

test("the snap closes low and the gash catches then pulls across the target", () => {
  for (const [move, wind, hit] of [["attack", 8, 10], ["gash", 10, 13]] as const) {
    const gap = (f: number) => {
      const a = at(move, f, "bite"), b = at(move, f, "mouth");
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    };
    expect(gap(wind)).toBeGreaterThan(.55);
    expect(gap(hit)).toBeLessThan(.28);
    const [, y, z] = at(move, hit, "bite");
    expect(y).toBeLessThan(1.35);
    expect(z).toBeGreaterThan(3);
  }
  expect(at("gash", 13, "bite")[2]).toBeGreaterThan(3.55);
  expect(at("gash", 16, "bite")[0] - at("gash", 13, "bite")[0]).toBeGreaterThan(.4);
  expect(at("gash", 20, "bite")[0]).toBeGreaterThan(.8);
});

test("the pack call starts low before lifting the muzzle and opening the jaw", () => {
  const high = at("call", 16, "bite")[1];
  expect(high - at("call", 7, "bite")[1]).toBeGreaterThan(1.5);
  expect(high - at("call", 16, "mouth")[1]).toBeGreaterThan(.5);
});
