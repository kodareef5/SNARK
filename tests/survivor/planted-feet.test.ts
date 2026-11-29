import { expect, test } from "bun:test";
import { Pose } from "../../shared/anim/clip.ts";
import { Gait } from "../../shared/anim/gait.ts";
import { B_FOOT_L, B_FOOT_R, B_HEAD, B_HIPS, B_LOWER_LEG_L, B_LOWER_LEG_R, B_UPPER_CHEST, B_UPPER_LEG_L, B_UPPER_LEG_R, HUMAN, HUMAN_BONES, HUMAN_PLANT } from "../../shared/anim/human.ts";
import { AnimState, humanPose, standsToTurn, trailShift } from "../../shared/anim/pose.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { STANCE_PRONE } from "../../shared/sim/character.ts";
import { PLANT_DROP, PLANT_EASE, PLANT_HOLD, Planted, plantTable } from "../../client/core/render/planted.ts";
import { coreAnim } from "../fixtures/pack.ts";

const LEGS = plantTable(HUMAN, HUMAN_PLANT)!;
const moved = new Float64Array(2);

/** A survivor standing at the origin, drawn as Characters does: its planter turned, posed, its legs fitted. */
class Stander {
  readonly anim = coreAnim();
  readonly st = new AnimState();
  readonly gait = new Gait();
  readonly plant = new Planted();
  readonly pose = new Pose(HUMAN_BONES);
  readonly solved = new Solved(HUMAN_BONES);
  yaw = 0;

  constructor() {
    this.st.grounded = true;
    this.st.mode = 1;
  }

  /** Draws it at `tick` facing `yaw`, pushed back `back` metres as the own body in first person is. */
  draw(tick: number, yaw: number, mode = PLANT_HOLD, back = 0): void {
    this.yaw = yaw;
    this.gait.trail = this.plant.turn(LEGS, yaw, tick, mode) ? this.plant.trail : 0;
    humanPose(this.anim, this.st, tick, this.pose, this.gait);
    solve(HUMAN, this.pose, this.solved);
    const trail = this.gait.trail;
    moved[0] = moved[1] = 0;
    if (trail !== 0) {
      trailShift(this.solved, trail, moved);
      this.pose.root[0]! += moved[0]!;
      this.pose.root[2]! += moved[1]!;
      solve(HUMAN, this.pose, this.solved);
    }
    if (this.plant.fit(LEGS, HUMAN, this.pose, this.solved, back, trail, moved[0]!, moved[1]!)) solve(HUMAN, this.pose, this.solved);
  }

  /** Where `bone` is in the world, its body drawn at (bx, bz). */
  world(bone: number, bx = 0, bz = 0): [number, number, number] {
    const p = this.solved.pos, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const x = p[bone * 3]!, z = p[bone * 3 + 2]!;
    return [bx + c * x + s * z, p[bone * 3 + 1]!, bz + c * z - s * x];
  }
}

/** Its facing in the world, read from `bone`'s model turn and the body's yaw. */
function facing(s: Stander, bone: number): number {
  const r = s.solved.rot, o = bone * 4;
  const x = r[o]!, y = r[o + 1]!, z = r[o + 2]!, w = r[o + 3]!;
  // Where the bone's +Z goes, about the upright.
  const fx = 2 * (x * z + w * y), fz = 1 - 2 * (x * x + y * y);
  return s.yaw + Math.atan2(fx, fz);
}

/** Where `bone` of the plain pose at `tick` is in the world, the body facing `yaw` from (bx, bz): where a planted foot belongs. */
function plain(s: Stander, bone: number, tick: number, yaw: number, bx = 0, bz = 0): number[] {
  const pose = new Pose(HUMAN_BONES), out = new Solved(HUMAN_BONES);
  humanPose(s.anim, s.st, tick, pose);
  solve(HUMAN, pose, out);
  const p = out.pos, c = Math.cos(yaw), sn = Math.sin(yaw), x = p[bone * 3]!, z = p[bone * 3 + 2]!;
  return [bx + c * x + sn * z, p[bone * 3 + 1]!, bz + c * z - sn * x];
}

const gap = (a: number[], b: number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

test("a survivor that has not turned is posed bit for bit as with no planter", () => {
  const s = new Stander(), plain = new Pose(HUMAN_BONES);
  for (let tick = 0; tick < 30; tick++) {
    s.draw(tick, 0.4);
    humanPose(s.anim, s.st, tick, plain);
    expect(Array.from(s.pose.rot)).toEqual(Array.from(plain.rot));
    expect(Array.from(s.pose.root)).toEqual(Array.from(plain.root));
  }
});

test("humanPose with no trail is bit for bit as with no gait, and a trail keeps the chest and head", () => {
  const anim = coreAnim(), st = new AnimState(), g = new Gait(), plain = new Pose(HUMAN_BONES), trailed = new Pose(HUMAN_BONES);
  st.grounded = true; st.mode = 1; st.pitch = 12;
  humanPose(anim, st, 7, plain);
  humanPose(anim, st, 7, trailed, g);
  expect(Array.from(trailed.rot)).toEqual(Array.from(plain.rot));
  g.trail = 0.5;
  humanPose(anim, st, 7, trailed, g);
  const a = new Solved(HUMAN_BONES), b = new Solved(HUMAN_BONES);
  solve(HUMAN, plain, a);
  solve(HUMAN, trailed, b);
  trailShift(b, g.trail, moved);
  trailed.root[0]! += moved[0]!;
  trailed.root[2]! += moved[1]!;
  solve(HUMAN, trailed, b);
  for (const bone of [B_UPPER_CHEST, B_HEAD]) for (let k = 0; k < 4; k++) expect(b.rot[bone * 4 + k]!).toBeCloseTo(a.rot[bone * 4 + k]!, 5);
  // The head stays where it is hit, and the hips have turned back.
  for (const bone of [B_UPPER_CHEST, B_HEAD]) for (let k = 0; k < 3; k++) expect(b.pos[bone * 3 + k]!).toBeCloseTo(a.pos[bone * 3 + k]!, 4);
  expect(Math.abs(b.rot[B_HIPS * 4 + 1]! - a.rot[B_HIPS * 4 + 1]!)).toBeGreaterThan(0.1);
});

test("turning less than a step, its soles hold on the ground and its head faces the look", () => {
  const s = new Stander();
  s.draw(0, 0);
  // A third of a radian over half a second, then still. Its feet stay where its idle puts them facing as it first did.
  for (let f = 1; f <= 30; f++) {
    s.draw(f, Math.min(1, f / 15) * 0.35);
    expect(gap(s.world(B_FOOT_L), plain(s, B_FOOT_L, f, 0))).toBeLessThan(0.002);
    expect(gap(s.world(B_FOOT_R), plain(s, B_FOOT_R, f, 0))).toBeLessThan(0.002);
    expect(Math.abs(wrap(facing(s, B_HEAD) - s.yaw))).toBeLessThan(0.05);
  }
  // Its hips are left between its feet and its look.
  const plainHips = new Stander();
  plainHips.draw(30, 0.35, PLANT_DROP);
  const hips = wrap(facing(s, B_HIPS) - facing(plainHips, B_HIPS));
  expect(hips).toBeLessThan(-0.05);
  expect(hips).toBeGreaterThan(-0.35);
});

test("through a quarter turn it steps one foot at a time, and settles squared up", () => {
  const s = new Stander();
  let both = 0, steps = 0, wasUp = [false, false];
  for (let f = 0; f <= 150; f++) {
    // A quarter turn a second for the first second, then still.
    s.draw(f, (Math.min(f, 30) / 30) * (Math.PI / 2));
    const up = [s.plant.swing[0]! >= 0, s.plant.swing[1]! >= 0];
    if (up[0] && up[1]) both++;
    for (let i = 0; i < 2; i++) if (up[i] && !wasUp[i]) steps++;
    wasUp = up;
    for (const b of [B_UPPER_LEG_L, B_LOWER_LEG_L, B_FOOT_L, B_UPPER_LEG_R, B_LOWER_LEG_R, B_FOOT_R]) for (let k = 0; k < 4; k++) expect(Number.isFinite(s.pose.rot[b * 4 + k]!)).toBe(true);
  }
  expect(both).toBe(0);
  expect(steps).toBeGreaterThanOrEqual(2);
  expect(s.plant.active).toBe(false);
  // Squared up, it stands as it would with no planter.
  const plain = new Pose(HUMAN_BONES);
  humanPose(s.anim, s.st, 150, plain);
  expect(Array.from(s.pose.rot)).toEqual(Array.from(plain.rot));
});

test("half a turn in three frames bends no leg past what it can reach", () => {
  const s = new Stander();
  s.draw(0, 0);
  for (let f = 1; f <= 3; f++) s.draw(f, (f / 3) * Math.PI);
  for (let f = 4; f <= 40; f++) {
    s.draw(f, Math.PI);
    for (const [upper, lower, foot] of [[B_UPPER_LEG_L, B_LOWER_LEG_L, B_FOOT_L], [B_UPPER_LEG_R, B_LOWER_LEG_R, B_FOOT_R]] as const) {
      const p = s.solved.pos, at = (b: number): number[] => [p[b * 3]!, p[b * 3 + 1]!, p[b * 3 + 2]!];
      const thigh = gap(at(upper), at(lower)), shin = gap(at(lower), at(foot)), reach = gap(at(upper), at(foot));
      expect(reach).toBeLessThan(thigh + shin - 0.0003);
      // The knee is ahead of the line from hip to ankle, never behind it.
      const hip = at(upper), ankle = at(foot), knee = at(lower);
      const mid = [(hip[0]! + ankle[0]!) / 2, (hip[1]! + ankle[1]!) / 2, (hip[2]! + ankle[2]!) / 2];
      const hipsFace = facing(s, B_HIPS) - s.yaw;
      expect((knee[0]! - mid[0]!) * Math.sin(hipsFace) + (knee[2]! - mid[2]!) * Math.cos(hipsFace)).toBeGreaterThan(-0.02);
    }
  }
  expect(s.plant.active).toBe(false);
});

test("walking lets its feet go back to its gait, and a body seen afresh starts squared up", () => {
  const s = new Stander();
  for (let f = 0; f <= 10; f++) s.draw(f, f * 0.04);
  expect(s.plant.active).toBe(true);
  s.st.speed = 2;
  for (let f = 11; f <= 30; f++) s.draw(f, 0.4, PLANT_EASE);
  expect(s.plant.active).toBe(false);
  s.st.speed = 0;
  for (let f = 31; f <= 40; f++) s.draw(f, 0.4 + (f - 30) * 0.04);
  expect(s.plant.active).toBe(true);
  // Unseen for a second, it is drawn as its pose has it.
  s.draw(70, 2);
  expect(s.plant.active).toBe(false);
  s.draw(71, 2.1, PLANT_DROP);
  expect(s.plant.active).toBe(false);
});

test("pushed back as the own body is in first person, its soles hold as it turns", () => {
  const s = new Stander(), back = 0.18;
  // The body is drawn back along its facing from the eye at the origin.
  const at = (bone: number): number[] => s.world(bone, -Math.sin(s.yaw) * back, -Math.cos(s.yaw) * back);
  s.draw(0, 0, PLANT_HOLD, back);
  for (let f = 1; f <= 10; f++) {
    s.draw(f, f * 0.03, PLANT_HOLD, back);
    expect(gap(at(B_FOOT_L), plain(s, B_FOOT_L, f, 0, 0, -back))).toBeLessThan(0.002);
  }
});

test("only a survivor on its feet turns with them planted", () => {
  const st = new AnimState();
  st.grounded = true; st.mode = 1;
  expect(standsToTurn(st)).toBe(true);
  st.stance = STANCE_PRONE;
  expect(standsToTurn(st)).toBe(false);
  st.stance = 0; st.grounded = false;
  expect(standsToTurn(st)).toBe(false);
  st.grounded = true; st.react = 5;
  expect(standsToTurn(st)).toBe(false);
});
