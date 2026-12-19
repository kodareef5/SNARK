import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import guide from "../../client/core/render/chainsaw.json";
import { chainsaw } from "../../client/core/render/chainsaw.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { B_HAND_R, B_PROP_L, B_PROP_R, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { boneToModel, solve, Solved } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { ACT_NONE, ACT_RELOAD, ACT_SWING, HOLD_TOOL } from "../../shared/sim/weapon.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { TriangleGrid } from "../../tools/pack/error.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const joints = new Float32Array(HUMAN_BONES * 3);
const meshes = fromArt(() => unpackMeshes(parsePack(readFileSync(SOURCE + "/core/items/tek_chainsaw/tek_chainsaw.snpk"))));
const body = fromArt(() => meshes.find(m => m.id === "core:tek_chainsaw")!);
const chain = fromArt(() => meshes.find(m => m.id === "core:tek_chainsaw/chain")!);
const pitch = (guide.nose - guide.hub + Math.PI * guide.radius) * 2 / guide.links;

test("the trigger and support grips land on the handles during a cut", () => {
  const mesh = body.lods[0]!, grid = new TriangleGrid(mesh);
  expect(new Set(mesh.bones)).toEqual(new Set([B_PROP_R]));
  expect(grid.nearest(0, 0, 0)).toBeLessThan(.018);
  expect(grid.nearest(0, .175, .287)).toBeLessThan(.022);
  const st = new AnimState(), solved = new Solved(HUMAN_BONES), rail = new Float64Array(3);
  st.setAction(ACT_SWING, HOLD_TOOL, 254);
  for (const eye of [0, 1.62]) {
    for (const pitch of [0, -.6, .6]) {
      st.setMotion(0, 0, 0, pitch);
      const pose = new Pose(HUMAN_BONES);
      chainsaw.pose(pose, HUMAN.rest, st, 257, eye, 0, pitch, true, 0, 0, undefined, joints);
      solve(HUMAN, pose, solved, HUMAN.rest, null, joints);
      boneToModel(solved, B_PROP_R, 0, .175, .287, rail);
      const l = B_PROP_L * 3;
      expect(Math.hypot(...rail.map((v, a) => v - solved.pos[l + a]!))).toBeLessThan(.008);
    }
  }
});

test("the first person blade stays below aim and clear of the guide hand", () => {
  const st = new AnimState(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const tip = new Float64Array(3), hand = new Float64Array(3);
  st.setAction(ACT_SWING, HOLD_TOOL, 0);
  for (const tick of [0, 3]) {
    pose.rest();
    chainsaw.pose(pose, HUMAN.rest, st, tick, 1.62, 0, 0, true, 0, 0, undefined, joints);
    solve(HUMAN, pose, solved, HUMAN.rest, null, joints);
    boneToModel(solved, B_PROP_R, 0, 0, guide.nose, tip);
    boneToModel(solved, B_PROP_L, 0, 0, 0, hand);
    const down = (1.62 - tip[1]!) / tip[2]!;
    expect(down).toBeGreaterThan(.08);
    expect(down).toBeLessThan(.25);
    expect((1.62 - hand[1]!) / hand[2]! - down).toBeGreaterThan(.18);
  }
});

test("both runs of the chain show in the first person sight picture", () => {
  const st = new AnimState(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  function screen(y: number, z: number) {
    const point = new Float64Array(3);
    boneToModel(solved, B_PROP_R, 0, y, z, point);
    return { x: point[0]! / point[2]!, y: (point[1]! - 1.62) / point[2]! };
  }
  for (const act of [ACT_NONE, ACT_RELOAD, ACT_SWING]) {
    pose.rest();
    st.setAction(act, HOLD_TOOL, 0);
    chainsaw.pose(pose, HUMAN.rest, st, 3, 1.62, 0, 0, true, 0, 0, undefined, joints);
    solve(HUMAN, pose, solved, HUMAN.rest, null, joints);
    const a = screen(0, guide.hub), b = screen(0, guide.nose);
    const dx = b.x - a.x, dy = b.y - a.y;
    const top = screen(guide.radius, .65), bottom = screen(-guide.radius, .65);
    const across = Math.abs(dx * (top.y - bottom.y) - dy * (top.x - bottom.x));
    expect(across / Math.hypot(dx, dy)).toBeGreaterThan(.032);
  }
});

test("every cutter travels as a rigid link on both sides of the guide", () => {
  const mesh = chain.lods[0]!, joints = mesh.bones!;
  expect(new Set(joints).size).toBe(chainsaw.links);
  let splits = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const j = joints[mesh.indices[t]!]!;
    if (j !== joints[mesh.indices[t + 1]!] || j !== joints[mesh.indices[t + 2]!]) splits++;
  }
  expect(splits).toBe(0);
  expect(chain.lods.at(-1)!.indices.length).toBeLessThan(mesh.indices.length / 4);
});

function cut(age: number, powered = true) {
  const st = new AnimState(), m = new Float32Array((chainsaw.links + 1) * BONE_FLOATS);
  st.setAction(ACT_SWING, HOLD_TOOL, 254);
  m[0] = m[5] = m[10] = 1;
  chainsaw.drive(m, 1, 0, new Float32Array(HUMAN.rest.length), st, 254 + age, powered);
  return m.subarray(BONE_FLOATS);
}

test("a powered chain feeds over the nose and returns below the bar", () => {
  const m = cut(3), lower = guide.links / 2 * BONE_FLOATS;
  expect(m[11]).toBeCloseTo(4.5 * pitch, 6);
  expect(m[lower + 11]!).toBeCloseTo(-4.5 * pitch, 6);
  const i = Math.floor((guide.nose - guide.hub) / pitch);
  const z = guide.hub + i * pitch, y = guide.height + guide.radius, o = i * BONE_FLOATS;
  const up = m[o + 5]! * y + m[o + 6]! * z + m[o + 7]! - guide.height;
  const ahead = m[o + 9]! * y + m[o + 10]! * z + m[o + 11]! - guide.nose;
  expect(ahead).toBeGreaterThan(0);
  expect(Math.hypot(up, ahead)).toBeCloseTo(guide.radius, 6);
  expect(cut(3, false)).toEqual(cut(0));
});

test("one hand carries the stopped saw and the idle grip comes up to cut", () => {
  const st = new AnimState(), solved = new Solved(HUMAN_BONES), rail = new Float64Array(3);
  function at(act: number) {
    const pose = new Pose(HUMAN_BONES);
    st.setAction(act, HOLD_TOOL, 0);
    chainsaw.pose(pose, HUMAN.rest, st, 3, 0, 0, 0, true, .25, 3, undefined, joints);
    solve(HUMAN, pose, solved, HUMAN.rest, null, joints);
    boneToModel(solved, B_PROP_R, 0, .175, .287, rail);
    const gap = Math.hypot(...rail.map((v, i) => v - solved.pos[B_PROP_L * 3 + i]!));
    return { gap, up: solved.pos[B_PROP_R * 3 + 1]!, z: solved.pos[B_PROP_R * 3 + 2]! };
  }
  const off = at(ACT_NONE), idle = at(ACT_RELOAD), cut = at(ACT_SWING);
  expect(off.gap).toBeGreaterThan(.25);
  expect(idle.gap).toBeLessThan(.01);
  expect(idle.up).toBeGreaterThan(off.up + .09);
  expect(cut.z).toBeGreaterThan(idle.z + .08);
});

test("the stopped saw hangs by its top bar and swings opposite the right leg", () => {
  const st = new AnimState(), solved = new Solved(HUMAN_BONES);
  const rail = new Float64Array(3), palm = new Float64Array(3), tip = new Float64Array(3);
  const h = B_HAND_R * 3, p = B_PROP_R * 3, r = HUMAN.rest;
  st.setAction(ACT_NONE, HOLD_TOOL, 0);
  function at(eye: number, phase: number, pitch: number, crouch = 0) {
    const pose = new Pose(HUMAN_BONES);
    pose.root[1] = -crouch;
    st.setMotion(0, 0, 0, pitch);
    chainsaw.pose(pose, r, st, 3, eye, 0, pitch, true, phase, 4, undefined, joints);
    solve(HUMAN, pose, solved, r, null, joints);
    boneToModel(solved, B_PROP_R, 0, .175, .287, rail);
    boneToModel(solved, B_HAND_R, r[p]! - r[h]!, r[p + 1]! - r[h + 1]!, r[p + 2]! - r[h + 2]!, palm);
    expect(Math.hypot(...rail.map((v, i) => v - palm[i]!))).toBeLessThan(.001);
    const rise = rail[1]! - solved.pos[p + 1]!, depth = rail[2]! - solved.pos[p + 2]!;
    expect(eye ? rise * Math.cos(pitch) - depth * Math.sin(pitch) : rise).toBeGreaterThan(.045);
    expect(rail[1]!).toBeLessThan(solved.pos[h + 1]!);
    boneToModel(solved, B_PROP_R, 0, 0, guide.nose, tip);
    if (eye) expect(tip[0]!).toBeLessThan(-.2);
    else expect(tip[1]!).toBeGreaterThan(guide.radius);
    return rail[2]!;
  }
  const back = at(0, .25, .6), forward = at(0, .75, -.6);
  expect(forward - back).toBeGreaterThan(.16);
  at(1.62, .25, .35);
  at(1.62, .75, -.5);
  at(0, .25, 0, .58);
  at(0, .75, 0, 1.05);
});

test("the guide hand takes the bar before the trigger hand lets go", () => {
  const st = new AnimState(), solved = new Solved(HUMAN_BONES), motion = new Float64Array(3);
  const rail = new Float64Array(3), prop = B_PROP_R * 3, left = B_PROP_L * 3;
  function at(tick: number, act: number) {
    const pose = new Pose(HUMAN_BONES);
    st.setAction(act, HOLD_TOOL, 0);
    chainsaw.pose(pose, HUMAN.rest, st, tick, 0, 0, 0, true, 0, 0, motion, joints);
    solve(HUMAN, pose, solved, HUMAN.rest, null, joints);
    boneToModel(solved, B_PROP_R, .055, .175, .287, rail);
    return Math.hypot(...rail.map((v, i) => v - solved.pos[left + i]!));
  }
  expect(at(10, ACT_NONE)).toBeGreaterThan(.3);
  expect(at(13.5, ACT_RELOAD)).toBeLessThan(.008);
  expect(Math.hypot(...joints.slice(prop, prop + 3))).toBeGreaterThan(.32);
  at(17, ACT_RELOAD);
  expect(Math.hypot(...joints.slice(prop, prop + 3))).toBeLessThan(.001);
});
