import { expect, test } from "bun:test";
import { B_HIPS, B_LOWER_LEG_L, B_UPPER_ARM_R, HUMAN, HUMAN_RAGDOLL } from "../../shared/anim/human.ts";
import { Ragdoll } from "../../shared/anim/ragdoll.ts";
import { layHuman } from "../../shared/anim/human-fall.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { PoseBuilder } from "../../shared/anim/pose-builder.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { quatAxis, quatMul, quatRotate } from "../../shared/math/quat.ts";
import { decodeCorpseCheckpoint, packCorpseCheckpoint } from "../../shared/net/corpse.ts";

const reg = compileContent(CORE_CONTENT).registry!;
const STEP = 1 / 30;

function world(slope: number) {
  const dims = { chunksX: 2, chunksZ: 2 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.setSample(i, j, i * TERRAIN_CELL * slope);
  return { hf, structs: new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts) };
}

/** A survivor standing in the T-pose at (x, y, z), shoved at `push` m/s along +Z. */
function fall(w: ReturnType<typeof world>, x: number, z: number, push: number): Ragdoll {
  const pose = new Pose(HUMAN.bones), now = new Solved(HUMAN.bones);
  pose.rest();
  solve(HUMAN, pose, now);
  const d = new Ragdoll(HUMAN, HUMAN_RAGDOLL);
  d.start(now, now, x, w.hf.heightAt(x, z) + 0.02, z, 0.4, 1);
  d.launch(0, 1, push, push * 2, 0, 0);
  return d;
}

test("a survivor shoved over lies still within three seconds, no joint past its limit, nothing under the ground", () => {
  for (const slope of [0, 0.3]) {
    const w = world(slope);
    for (const push of [2, 6]) {
      const d = fall(w, 40, 40, push);
      let slept = -1;
      for (let f = 1; f <= 3 / STEP && slept < 0; f++) if (!d.step(w, STEP)) slept = f * STEP;
      let past = 0, under = 0;
      for (let i = 1; i < d.n; i++) {
        const [swing, twist] = d.bend(i);
        past = Math.max(past, swing - HUMAN_RAGDOLL.swing[i]!, twist - HUMAN_RAGDOLL.twist[i]!);
      }
      for (let i = 0; i < d.n; i++) under = Math.max(under, w.hf.heightAt(d.x[i * 3]!, d.x[i * 3 + 2]!) - d.x[i * 3 + 1]!);
      expect({ slope, push, slept: slept > 0, past: past < 0.05, under: under < 0.05 }).toEqual({ slope, push, slept: true, past: true, under: true });
    }
  }
});

test("the same shove lays the same body twice", () => {
  const w = world(0.1);
  const [a, b] = [fall(w, 40, 40, 4), fall(w, 40, 40, 4)];
  for (let f = 0; f < 60; f++) { a.step(w, STEP); b.step(w, STEP); }
  expect([...a.checkpoint()]).toEqual([...b.checkpoint()]);
});

test("the first checkpoint carries the driver's pose and its fall tick for tick", () => {
  const x = 40, y = 2, z = 41, w = world(0), server = layHuman(x, y, z, 0);
  const authored = new Solved(HUMAN.bones), b = new PoseBuilder();
  b.hips(.1, .71, -.2).turn(B_HIPS, 6, -17).turn(B_UPPER_ARM_R, 15, 20, 60).turn(B_LOWER_LEG_L, 46);
  solve(HUMAN, b.pose, authored);
  const roll = new Float64Array(4), expected = new Float64Array(4), root = new Float64Array(3);
  quatAxis(roll, 0, 0, 0, 1, .2);
  server.assume(authored, roll);
  server.rootPosition(root);
  quatRotate(roll, 0, authored.pos[0]!, authored.pos[1]!, authored.pos[2]!, expected, 0);
  expect(root[0]).toBeCloseTo(x + expected[0]!, 6);
  expect(root[1]).toBeCloseTo(y + expected[1]!, 6);
  expect(root[2]).toBeCloseTo(z + expected[2]!, 6);
  for (let i = 0; i < server.n; i++) {
    quatMul(expected, 0, roll, 0, authored.rot, server.def.bone[i]! * 4);
    for (let j = 0; j < 4; j++) expect(server.q[i * 4 + j]).toBeCloseTo(expected[j]!, 6);
  }
  server.launch(2.8, 0, 0, 0, .35, -2, true);
  let vx = 0, vz = 0, mass = 0;
  for (let i = 0; i < server.n; i++) {
    const m = server.def.mass[i]!;
    vx += server.v[i * 3]! * m; vz += server.v[i * 3 + 2]! * m; mass += m;
  }
  expect(Math.hypot(vx, vz) / mass).toBeCloseTo(2.8, 9);
  const state = server.checkpoint();
  server.rebase(root[0]!, root[1]!, root[2]!);
  const wire = packCorpseCheckpoint({ x: root[0]!, y: root[1]!, z: root[2]!, yaw: 0, size: 1,
    out: false, air: false, awake: true, standing: true, ticks: 0, state });
  const cp = decodeCorpseCheckpoint(wire)!, client = layHuman(cp.x, cp.y, cp.z, cp.yaw);
  server.restore(state, true);
  client.restore(cp.state, cp.awake);
  expect(client.checkpoint()).toEqual(server.checkpoint());
  for (let tick = 0; tick < 3; tick++) {
    server.step(w, STEP); client.step(w, STEP);
    expect(client.checkpoint()).toEqual(server.checkpoint());
  }
});

test("one laid lying starts low and comes to rest close by", () => {
  const w = world(0);
  const d = layHuman(40, w.hf.heightAt(40, 40), 40, 0.4, true);
  const start = [d.x[0]!, d.x[1]!, d.x[2]!];
  let slept = -1;
  for (let f = 1; f <= 2 / STEP && slept < 0; f++) if (!d.step(w, STEP)) slept = f;
  expect(start[1]! - w.hf.heightAt(40, 40)).toBeLessThan(0.3);
  expect(slept).toBeGreaterThan(0);
  expect(Math.hypot(d.x[0]! - start[0]!, d.x[2]! - start[2]!)).toBeLessThan(0.3);
});

test("a reused fall starts with the same limbs and momentum as a fresh fall", () => {
  const w = world(0), old = layHuman(40, .2, 40, 1.2);
  old.launch(3, -1, 1, .2, 1.5, 2);
  old.step(w, STEP);
  const fresh = layHuman(20, 4, 16, .7), reused = layHuman(20, 4, 16, .7, false, old);
  expect(reused).toBe(old);
  expect(reused.checkpoint()).toEqual(fresh.checkpoint());
  reused.step(w, STEP);
  fresh.step(w, STEP);
  expect(reused.checkpoint()).toEqual(fresh.checkpoint());
});
