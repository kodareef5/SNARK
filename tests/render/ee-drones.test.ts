// Sir. EE's flight, skeleton, lights and draws in the proving ground.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { DRONES_MOST, DRONE_AHEAD, DRONE_CARDS, DRONE_RANGE, Drones } from "../../client/core/ee-drones.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { BONE_FLOATS, DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DRAW_SKINNED, DRAW_TEXTURED, MAX_DETAILS, TRANSIENT_BUFFER, type FramePacket } from "../../client/core/render/packet.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { COMPANION } from "../../client/core/speech.ts";
import { MACHINED } from "../../content/street-finishes.ts";
import { CUE_DOWN, CUE_EE_LEADS, CUE_EE_OUT, CUE_MATING_SHIFT } from "../../shared/anim/pose.ts";
import { makeHandle } from "../../shared/ids.ts";
import { asTextured } from "../../tools/bench/base.ts";
import { provingView } from "../../tools/snap.ts";

const OWN = 7;

/** One scene for every test: making it is most of this file's time. */
const view = provingView(480, 270);
const mesh = view.scene.assets.table.find("core:sir_ee");
view.scene.assets.tier = tierOf("high");
asTextured(view.scene);

/** The proving ground with the viewer's own body 8 m before the camera, facing north, and nobody else. `step` frames the drones. */
function stage() {
  const { reg, hf, cam, remote, scene } = view;
  remote.count = 0;
  scene.drones = null;
  const person = reg.index.get("core:survivor")!, tall = reg.bodyHeight[person]!;
  cam.yaw = 0;
  cam.pitch = -0.1;
  const session = { ownKind: person, ownHandle: makeHandle(OWN, 1), driving: -1, ee: null as { bits: number } | null, tickClock: 0, speech: new Map(), world: null };
  const body = { firstPerson: false, yaw: 0, kind: person };
  const f = { session, remote, cam, scene, reg, dt: 50, alive: true, bx: cam.x, by: hf.heightAt(cam.x, cam.z + 8), bz: cam.z + 8, eye: 1.6, lookYaw: 0, body };
  const drones = new Drones();
  const step = (frames: number, orbiting = false): void => {
    for (let k = 0; k < frames; k++) drones.step(f as unknown as AppFrame, orbiting);
  };
  /** Another survivor in view, `cue` its cue word. */
  const stand = (id: number, x: number, z: number, yaw: number, cue: number, kind = person): void => {
    const n = remote.count++;
    remote.id[n] = id; remote.gen[n] = 1; remote.kind[n] = kind;
    remote.x[n] = x; remote.y[n] = hf.heightAt(x, z); remote.z[n] = z; remote.yaw[n] = yaw;
    remote.flags[n] = 1; remote.anim[n] = 0; remote.cue[n] = cue; remote.emote[n] = 0; remote.seat[n] = 0; remote.hasLook[n] = 0;
  };
  return { view, f, session, body, drones, step, stand, tall, person };
}

function draws(p: FramePacket): number[] {
  const rows = [];
  for (let i = 0; i < p.drawCount; i++) if (p.drawMesh[i] === mesh && p.drawBuffer[i] === TRANSIENT_BUFFER) rows.push(i);
  return rows;
}

function bone(p: FramePacket, instance: number): number {
  return new Uint16Array(p.transient.buffer, p.transient.byteOffset)[instance * 10 + 6]! * BONE_FLOATS;
}

// The optic and the shell share an instance.
function pods(p: FramePacket, cam: typeof view.cam): number[][] {
  const out = new Map<number, number[]>();
  for (const d of draws(p)) {
    for (let i = p.drawFirst[d]!; i < p.drawFirst[d]! + p.drawInstances[d]!; i++) {
      const b = bone(p, i);
      out.set(i, [p.bones[b + 3]! + cam.x, p.bones[b + 7]! + cam.y, p.bones[b + 11]! + cam.z]);
    }
  }
  return [...out.values()];
}

// Reuse the scene's packet and writers to exercise this pass on its own.
function frameOf(drones: Drones): Frame {
  let frame!: Frame;
  view.scene.drones = { count: drones.count, draw(f) { frame = f; } };
  view.scene.build(view.cam, view.remote);
  view.scene.drones = drones;
  frame.packet.beginFrame();
  frame.put.begin();
  return frame;
}

const gap = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

test("no survivor's cue says he is out: nothing is kept, nothing is drawn", () => {
  const { view, drones, step, stand, f, person } = stage();
  // A survivor knocked down, and a creature whose mating has the same bit, are not his.
  stand(21, f.bx + 3, f.bz, 0, CUE_DOWN);
  stand(22, f.bx - 3, f.bz, 0, 2 << CUE_MATING_SHIFT, view.reg.index.get("core:grazer")!);
  expect(2 << CUE_MATING_SHIFT).toBe(CUE_EE_OUT);
  expect(person).not.toBe(view.reg.index.get("core:grazer")!);
  step(30);
  expect([drones.here, drones.count, view.scene.drones]).toEqual([0, 0, null]);
  expect(pods(view.scene.build(view.cam, view.remote), view.cam)).toEqual([]);
});

test("the drone drifts to the shoulder, follows on a spring and casts a shadow", () => {
  const { drones, step, f, session, tall } = stage();
  session.ee = { bits: 1 };
  const at = [0, 0, 0];
  // Called, he drifts in from above and behind over about a second.
  step(2);
  expect(drones.place(OWN, at)).toBe(true);
  expect(at[1]! - f.by).toBeGreaterThan(tall + 1);
  step(36);
  drones.place(OWN, at);
  // Facing north, the body's right is toward -x: half a metre out, a little over the head.
  expect(gap(at, [f.bx - 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
  const p = view.scene.build(view.cam, view.remote);
  expect([drones.here, pods(p, view.cam).length]).toEqual([1, 1]);
  expect(gap(pods(p, view.cam)[0]!, at)).toBeLessThan(1e-3);
  const rows = draws(p);
  expect(rows).toHaveLength(2);
  expect(rows.every(i => (p.drawFlags[i]! & (DRAW_SKINNED | DRAW_TEXTURED)) === (DRAW_SKINNED | DRAW_TEXTURED))).toBe(true);
  expect(rows.some(i => p.drawStreetMaterial[i] === MACHINED)).toBe(true);
  expect(p.casterMesh.subarray(0, p.casterCount)).toContain(mesh);
  // The body walks north: he lags it on his spring, and settles again when it stops.
  for (let k = 0; k < 22; k++) {
    f.bz += 0.1;
    step(1);
  }
  drones.place(OWN, at);
  expect(f.bz + 0.06 - at[2]!).toBeGreaterThan(0.3);
  step(40);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
});

test("Only a visible, drawn drone can open its own survivor's menu", () => {
  const { drones, step, session, stand, f } = stage(), { cam, scene, reg, structs, hf } = view;
  session.ee = { bits: 1 };
  stand(31, f.bx + 2, f.bz, 0, CUE_EE_OUT);
  step(36);
  const frame = frameOf(drones);
  const client = Object.assign(session, { world: { hf, structs } }) as unknown as ClientSession;
  const hits = (id: number, touchHeight = 0): boolean => {
    const d = drones.of(id)!, on: number[] = [];
    expect(cam.project(d.x, d.y, d.z, on)).toBe(true);
    return drones.picked(client, on[0]!, on[1]!, touchHeight);
  };
  expect(hits(OWN)).toBe(false);
  drones.draw(frame);
  expect([hits(OWN), hits(31), drones.picked(client, 0.02, 0.02)]).toEqual([true, false, false]);
  const wall = structs.add(reg.index.get("core:wall")!, cam.x, cam.y, f.bz - 0.3, 0, 0, 1);
  try {
    expect([hits(OWN), hits(OWN, 390)]).toEqual([false, false]);
  } finally {
    structs.remove(wall);
  }
  expect(hits(OWN, 390)).toBe(true);
  session.ownHandle = makeHandle(OWN, 2);
  expect(hits(OWN)).toBe(false);
  session.ownHandle = makeHandle(OWN, 1);
  session.ee.bits = 0;
  step(1);
  scene.build(cam, view.remote);
  expect(hits(OWN)).toBe(false);
});

test("the drone changes sides for an offset camera and clears the eye", () => {
  const { drones, step, f, session, body, tall } = stage();
  session.ee = { bits: 1 };
  const at = [0, 0, 0];
  const cx = view.cam.x;
  view.cam.x = f.bx - 0.55;
  step(40);
  drones.place(OWN, at);
  expect(gap(at, [f.bx + 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
  view.cam.x = cx;
  step(40);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
  // The orbit camera restores his place at the shoulder.
  body.firstPerson = true;
  step(36);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 1, f.by + f.eye - 0.12, f.bz + 2])).toBeLessThan(0.08);
  step(36, true);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
});

test("the drone flies ahead on a trip and leaves when dismissed", () => {
  const { drones, step, f, session, tall } = stage();
  const at = [0, 0, 0];
  session.ee = { bits: 3 };
  step(36);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 0.45, f.by + tall + 0.22, f.bz + DRONE_AHEAD])).toBeLessThan(0.08);
  // Sent away, he drifts out and is gone.
  session.ee = { bits: 0 };
  step(9);
  expect(drones.here).toBe(1);
  step(36);
  expect([drones.here, drones.count, pods(view.scene.build(view.cam, view.remote), view.cam)]).toEqual([0, 0, []]);
});

test("other survivors' drones follow their bearing and their lead cue", () => {
  const { view, drones, step, stand, f, tall } = stage();
  // Facing east, toward +x: its right is toward +z.
  stand(31, f.bx - 4, f.bz + 2, Math.PI / 2, CUE_EE_OUT);
  step(36);
  const at = [0, 0, 0], r = view.remote;
  expect(drones.place(31, at)).toBe(true);
  expect(gap(at, [r.x[0]! + 0.06, r.y[0]! + tall + 0.14, r.z[0]! + 0.5])).toBeLessThan(0.08);
  expect(gap(pods(view.scene.build(view.cam, r), view.cam)[0]!, at)).toBeLessThan(1e-3);
  r.cue[0] = (CUE_EE_OUT | CUE_EE_LEADS) >>> 0;
  step(36);
  drones.place(31, at);
  expect(gap(at, [r.x[0]! + DRONE_AHEAD, r.y[0]! + tall + 0.22, r.z[0]! + 0.45])).toBeLessThan(0.08);
  // Out of view, his drone goes with him at once.
  r.count = 0;
  step(1);
  expect(drones.here).toBe(0);
});

test("the nearest drones stay within budget and leave no objects behind", () => {
  const { view, drones, step, stand, f, session } = stage();
  session.ee = { bits: 1 };
  // Eleven others in a row going away from the camera, and one past the range.
  for (let k = 0; k < 11; k++) stand(40 + k, f.bx + 2, f.bz + k * 4, 0, CUE_EE_OUT);
  stand(60, f.bx + 2, view.cam.z + DRONE_RANGE + 6, 0, CUE_EE_OUT);
  step(40);
  expect([drones.here, drones.count]).toEqual([DRONES_MOST, DRONES_MOST * DRONE_CARDS]);
  // The own one, and the seven nearest others.
  expect([OWN, 40, 41, 42, 43, 44, 45, 46, 47, 60].map((id) => drones.of(id) !== null)).toEqual([true, true, true, true, true, true, true, true, false, false]);
  const p = view.scene.build(view.cam, view.remote);
  expect(pods(p, view.cam)).toHaveLength(DRONES_MOST);
  const rows = draws(p);
  expect(rows.some(d => p.drawInstances[d]! > 1)).toBe(true);
  const groups = new Map<number, number>();
  for (const d of rows) {
    const level = p.drawLod[d]!, first = p.drawFirst[d]!;
    if (groups.has(level)) expect(groups.get(level)).toBe(first);
    groups.set(level, first);
  }
  expect(groups.size).toBeGreaterThan(1);
  const frame = frameOf(drones);
  const run = (): void => {
    for (let k = 0; k < 24; k++) {
      step(1);
      p.detailCount = p.transientCount = p.boneCount = p.drawCount = p.casterCount = 0;
      frame.put.begin();
      drones.draw(frame);
    }
  };
  run();
  Bun.gc(true);
  const before = heapStats().objectCount;
  run();
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(10);
  expect(p.transientCount).toBe(DRONES_MOST);
  expect(p.boneCount).toBe(DRONES_MOST * 5);
  expect(p.detailCount).toBeGreaterThan(0);
  expect(p.detailCount).toBeLessThan(DRONES_MOST * DRONE_CARDS);
});

test("Sir. EE keeps up in first person and banks into a turn", () => {
  const { session, f, body, step, drones } = stage();
  session.ee = { bits: 1 };
  const { cam } = f, start = cam.z, x = cam.x;
  body.firstPerson = true;
  f.bz = cam.z;
  try {
    step(50);
    for (let i = 0; i < 20; i++) {
      f.bz = cam.z += 1.5;
      step(1);
    }
    const drone = drones.of(OWN)!;
    expect(drone.z - cam.z).toBeGreaterThan(1.3);
    const p = view.scene.build(cam, view.remote);
    expect(pods(p, cam)).toHaveLength(1);
    expect(p.drawLod[draws(p)[0]!]).toBe(0);
    for (let i = 0; i < 6; i++) {
      f.bx = cam.x += 0.3;
      step(1);
    }
    view.scene.build(cam, view.remote);
    const root = bone(p, p.drawFirst[draws(p)[0]!]!);
    expect(Math.abs(p.bones[root + 4]!)).toBeGreaterThan(0.03);
  } finally {
    cam.z = start;
    cam.x = x;
  }
});

test("the wings sweep at their hinges and the eye turns to speak", () => {
  const { drones, step, session } = stage();
  session.ee = { bits: 1 };
  step(40);
  const frame = frameOf(drones), p = frame.packet, b = p.bones;
  const draw = (): void => {
    p.beginFrame();
    frame.put.begin();
    drones.draw(frame);
  };
  const point = (at: number, x: number, y: number, z: number): number[] =>
    [at, at + 4, at + 8].map(k => b[k]! * x + b[k + 1]! * y + b[k + 2]! * z + b[k + 3]!);
  const lens = 3 * BONE_FLOATS, iris = 4 * BONE_FLOATS;
  const span = (i: number): number => Math.hypot(b[i]!, b[i + 4]!, b[i + 8]!);
  draw();
  expect(b[10]!).toBeLessThan(-0.9);
  expect(b[6]!).toBeLessThan(0);
  expect(span(iris + 1)).toBeGreaterThan(0.8);
  expect(p.detailCount).toBe(DRONE_CARDS);
  for (let j = 0; j < p.detailCount; j++) expect((p.detailWords[j * DETAIL_FLOATS + DETAIL.misc]! >>> 8) & 255).toBe(DETAIL_GLOW);
  const jet = p.details[1]!;
  // This owner's first blink lands at 4.6 seconds.
  step(52);
  draw();
  expect(span(iris + 1)).toBeLessThan(0.12);
  expect(span(iris)).toBeGreaterThan(0.85);
  expect(gap(point(iris, 0, 0.002, 0.168), point(lens, 0, 0.002, 0.168))).toBeLessThan(1e-5);
  session.ee.bits = 3;
  step(25);
  draw();
  expect(b[10]!).toBeGreaterThan(0.9);
  expect(p.detailCount).toBe(2);
  expect(p.details[1]).not.toBe(jet);
  for (const side of [-1, 1]) {
    const wing = BONE_FLOATS * (side < 0 ? 1 : 2);
    expect(gap(point(0, 0.138 * side, 0.005, -0.03), point(wing, 0.138 * side, 0.005, -0.03))).toBeLessThan(1e-5);
    expect(b[wing + 8]! * side).toBeLessThan(-0.15);
  }
  session.speech.set(OWN + COMPANION, { at: 0, seconds: 2, gen: 1 });
  step(14);
  draw();
  expect(b[10]!).toBeLessThan(-0.9);
  expect(gap(point(lens, 0, 0.002, 0.117), point(0, 0, 0.002, 0.117))).toBeLessThan(1e-5);
  expect(drones.of(OWN)!.speaks).toBeGreaterThan(0.9);
  expect(p.detailCount).toBe(3);
});

test("drones shed lights and then textures with distance and hide behind us", () => {
  const { drones, step, session } = stage();
  session.ee = { bits: 1 };
  step(40);
  const frame = frameOf(drones), { cam, packet: p } = frame;
  const z = cam.z;
  const draw = (distance: number): void => {
    cam.z = z - distance;
    p.beginFrame();
    frame.put.begin();
    drones.draw(frame);
  };
  try {
    draw(-3.25);
    expect(p.drawLod[0]).toBe(0);
    expect(p.detailCount).toBe(DRONE_CARDS);
    draw(-2.9);
    expect(p.drawLod[0]).toBe(0);
    draw(0);
    expect(p.drawLod[0]).toBe(1);
    draw(-2.9);
    expect(p.drawLod[0]).toBe(1);
    draw(10);
    expect(p.drawLod[0]).toBe(2);
    expect(p.drawFlags[0]! & DRAW_TEXTURED).toBe(0);
    draw(42);
    expect(p.drawLod[0]).toBe(3);
    expect(p.detailCount).toBe(0);
    const root = p.bones.slice(0, BONE_FLOATS);
    for (let j = 1; j < 5; j++) expect(p.bones.slice(j * BONE_FLOATS, (j + 1) * BONE_FLOATS)).toEqual(root);
    draw(-20);
    expect([p.drawCount, p.transientCount, p.boneCount, p.detailCount]).toEqual([0, 0, 0, 0]);
  } finally {
    cam.z = z;
  }
});

test("the low-poly tier starts at the first flat body", () => {
  const { drones, step, session } = stage();
  session.ee = { bits: 1 };
  step(36);
  const frame = frameOf(drones), { tier, assets, packet: p } = frame;
  try {
    frame.tier = assets.tier = tierOf("lowpoly");
    drones.draw(frame);
    expect(draws(p)).toHaveLength(1);
    expect(p.drawLod[0]).toBe(assets.table.flat[mesh]!);
    expect(p.drawFlags[0]! & DRAW_TEXTURED).toBe(0);
  } finally {
    frame.tier = assets.tier = tier;
  }
});

test("a full detail pool leaves the mesh intact and a tight budget skips it", () => {
  const { drones, step, session } = stage();
  session.ee = { bits: 1 };
  step(40);
  const frame = frameOf(drones), { tier, packet: p } = frame;
  p.detailCount = MAX_DETAILS - 1;
  drones.draw(frame);
  expect(p.detailCount).toBe(MAX_DETAILS - 1);
  expect(p.transientCount).toBe(1);
  p.beginFrame();
  frame.put.begin();
  frame.tier = { ...tier, bones: 4 };
  drones.draw(frame);
  expect([p.drawCount, p.transientCount, p.boneCount, p.detailCount]).toEqual([0, 0, 0, 0]);
  frame.tier = { ...tier, budget: { ...tier.budget, draws: 1 } };
  drones.draw(frame);
  expect([p.drawCount, p.transientCount, p.boneCount, p.detailCount]).toEqual([0, 0, 0, 0]);
  frame.tier = tier;
  p.transientCount = p.transientIds.length;
  drones.draw(frame);
  expect([p.drawCount, p.boneCount, p.detailCount]).toEqual([0, 0, 0]);
  p.transientCount = 0;
  const { assets } = frame, heldLevel = assets.heldLevel;
  try {
    assets.heldLevel = () => -1;
    drones.draw(frame);
    expect([p.drawCount, p.transientCount, p.boneCount, p.detailCount]).toEqual([0, 0, 0, 0]);
  } finally {
    assets.heldLevel = heldLevel;
  }
});

test("a new survivor in the same slot starts with one fresh drone", () => {
  const { drones, session, step } = stage();
  session.ee = { bits: 3 };
  step(10);
  const first = drones.of(OWN)!.shown;
  session.ownHandle = makeHandle(OWN, 2);
  step(1);
  expect(drones.here).toBe(1);
  expect(drones.of(OWN)!.gen).toBe(2);
  expect(drones.of(OWN)!.shown).toBeLessThan(first);
});
