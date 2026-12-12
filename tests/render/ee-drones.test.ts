// Sir. EE's drones as a page draws them (client/core/ee-drones.ts): one for each survivor whose cue says he is out, its
// place from that body, the nearest eight, and its cards in the frame's details.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { DRONES_MOST, DRONE_AHEAD, DRONE_CARDS, DRONE_RANGE, Drones } from "../../client/core/ee-drones.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_LAMP, DETAIL_TIRE, DRAW_DETAILS, MAX_DETAILS, type FramePacket } from "../../client/core/render/packet.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import { COMPANION } from "../../client/core/speech.ts";
import { CUE_DOWN, CUE_EE_LEADS, CUE_EE_OUT, CUE_MATING_SHIFT } from "../../shared/anim/pose.ts";
import { makeHandle } from "../../shared/ids.ts";
import { provingView } from "../../tools/snap.ts";

const OWN = 7;

/** One scene for every test: making it is most of this file's time. */
const view = provingView(480, 270);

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
  const f = { session, remote, cam, scene, reg, dt: 16, alive: true, bx: cam.x, by: hf.heightAt(cam.x, cam.z + 8), bz: cam.z + 8, eye: 1.6, lookYaw: 0, body };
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

/** Where each pod is in the world, from a frame's details: its dark card, which is over 0.2 m across (a lens's pupil is the same kind, and small). */
function pods(p: FramePacket, cam: { x: number; y: number; z: number }): number[][] {
  const out: number[][] = [];
  for (let n = 0; n < p.detailCount; n++) {
    const o = n * DETAIL_FLOATS, a = o + DETAIL.along;
    if (((p.detailWords[o + DETAIL.misc]! >>> 8) & 255) === DETAIL_TIRE && Math.hypot(p.details[a]!, p.details[a + 1]!, p.details[a + 2]!) > 0.1) out.push([p.details[o]! + cam.x, p.details[o + 1]! + cam.y, p.details[o + 2]! + cam.z]);
  }
  return out;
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

test("the drone follows the owner's shoulder and flies ahead on a trip", () => {
  const { drones, step, f, session, body, tall } = stage();
  session.ee = { bits: 1 };
  const at = [0, 0, 0];
  // Called, he drifts in from above and behind over about a second.
  step(6);
  expect(drones.place(OWN, at)).toBe(true);
  expect(at[1]! - f.by).toBeGreaterThan(tall + 1);
  step(240);
  drones.place(OWN, at);
  // Facing north, the body's right is toward -x: half a metre out, a little over the head.
  expect(gap(at, [f.bx - 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
  const p = view.scene.build(view.cam, view.remote);
  expect([drones.here, pods(p, view.cam).length]).toEqual([1, 1]);
  expect(gap(pods(p, view.cam)[0]!, at)).toBeLessThan(1e-3);
  // His cards are one run of the frame's details, at the most DRONE_CARDS a drone.
  let drawn = 0;
  for (let d = 0; d < p.drawCount; d++) if ((p.drawFlags[d]! & DRAW_DETAILS) !== 0 && p.drawInstances[d]! <= DRONE_CARDS && p.drawInstances[d]! > 4) drawn++;
  expect(drawn).toBeGreaterThan(0);
  // The body walks north: he lags it on his spring, and settles again when it stops.
  for (let k = 0; k < 60; k++) {
    f.bz += 0.1;
    step(1);
  }
  drones.place(OWN, at);
  expect(f.bz + 0.06 - at[2]!).toBeGreaterThan(0.3);
  step(120);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
  // The camera looks over the body's right shoulder, as a view from behind does: he keeps to the left one, out of its middle.
  const cx = view.cam.x;
  view.cam.x = f.bx - 0.55;
  step(120);
  drones.place(OWN, at);
  expect(gap(at, [f.bx + 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
  view.cam.x = cx;
  step(120);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
  // Seen from the eye he keeps before it, 2 m on, off to the right and a little under it. With the orbit's camera on the view, as while he
  // leads, the view is not from the eye whatever the player chose, and he is beside the body.
  body.firstPerson = true;
  step(180);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 1, f.by + f.eye - 0.12, f.bz + 2])).toBeLessThan(0.08);
  step(180, true);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 0.5, f.by + tall + 0.14, f.bz + 0.06])).toBeLessThan(0.08);
  body.firstPerson = false;
  // Leading, he is ahead of the body the way it faces.
  session.ee = { bits: 3 };
  step(180);
  drones.place(OWN, at);
  expect(gap(at, [f.bx - 0.45, f.by + tall + 0.22, f.bz + DRONE_AHEAD])).toBeLessThan(0.08);
  // Sent away, he drifts out and is gone.
  session.ee = { bits: 0 };
  step(30);
  expect(drones.here).toBe(1);
  step(60);
  expect([drones.here, drones.count, pods(view.scene.build(view.cam, view.remote), view.cam)]).toEqual([0, 0, []]);
});

test("other survivors' drones follow their bearing and their lead cue", () => {
  const { view, drones, step, stand, f, tall } = stage();
  // Facing east, toward +x: its right is toward +z.
  stand(31, f.bx - 4, f.bz + 2, Math.PI / 2, CUE_EE_OUT);
  step(240);
  const at = [0, 0, 0], r = view.remote;
  expect(drones.place(31, at)).toBe(true);
  expect(gap(at, [r.x[0]! + 0.06, r.y[0]! + tall + 0.14, r.z[0]! + 0.5])).toBeLessThan(0.08);
  expect(gap(pods(view.scene.build(view.cam, r), view.cam)[0]!, at)).toBeLessThan(1e-3);
  r.cue[0] = (CUE_EE_OUT | CUE_EE_LEADS) >>> 0;
  step(180);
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
  step(120);
  expect([drones.here, drones.count]).toEqual([DRONES_MOST, DRONES_MOST * DRONE_CARDS]);
  // The own one, and the seven nearest others.
  expect([OWN, 40, 41, 42, 43, 44, 45, 46, 47, 60].map((id) => drones.of(id) !== null)).toEqual([true, true, true, true, true, true, true, true, false, false]);
  const p = view.scene.build(view.cam, view.remote);
  expect(pods(p, view.cam)).toHaveLength(DRONES_MOST);
  // Their turn and their cards alone, written as the scene has them written: a hundred frames leave nothing behind.
  let cards = 0;
  const frame = { packet: p, cam: view.cam, viewHeight: 900, put: { drawDetails: (_first: number, count: number) => void (cards += count) } } as unknown as Frame;
  const run = (): void => {
    for (let k = 0; k < 100; k++) {
      step(1);
      p.detailCount = 0;
      drones.draw(frame);
    }
  };
  run();
  Bun.gc(true);
  const before = heapStats().objectCount;
  run();
  Bun.gc(true);
  expect(heapStats().objectCount - before).toBeLessThan(10);
  expect(cards).toBeGreaterThan(200 * DRONES_MOST);
  expect(cards).toBeLessThan(200 * DRONES_MOST * DRONE_CARDS);
});

test("Sir. EE watches the player, faces the route and turns back to speak", () => {
  const { view, drones, step, f, session } = stage();
  const { cam, scene } = view;
  session.ee = { bits: 1 };
  f.dt = 50;
  step(24);
  const drone = drones.of(OWN)!;
  const p = scene.build(cam, view.remote);
  const frame = { packet: p, cam, viewHeight: 1080, put: { drawDetails() {} } } as unknown as Frame;
  const lamps = (): number => {
    p.detailCount = 0;
    drones.draw(frame);
    let n = 0;
    for (let i = 0; i < p.detailCount; i++) {
      const misc = p.detailWords[i * DETAIL_FLOATS + DETAIL.misc]!;
      if (((misc >> 8) & 255) === DETAIL_LAMP) n++;
    }
    return n;
  };
  expect(Math.cos(drone.yaw)).toBeLessThan(-0.9);
  const idle = lamps();
  session.ee.bits = 3;
  step(12);
  expect(Math.cos(drone.yaw)).toBeGreaterThan(0.9);
  expect(lamps()).toBeGreaterThan(idle);
  session.speech.set(OWN + COMPANION, { at: 0, seconds: 2, gen: 1 });
  step(12);
  expect(Math.cos(drone.yaw)).toBeLessThan(-0.9);
  expect(lamps()).toBe(idle);
  expect(drone.speaks).toBeGreaterThan(0.9);
});

test("the drone loses fine lights at distance and no cards go behind the camera", () => {
  const { view, drones, step, f, session } = stage();
  session.ee = { bits: 1 };
  f.dt = 50;
  step(24);
  const { cam } = view;
  const p = view.scene.build(cam, view.remote);
  const frame = { packet: p, cam, viewHeight: 1080, put: { drawDetails() {} } } as unknown as Frame;
  const z = cam.z;
  const draw = (distance: number): number => {
    cam.z = z - distance;
    p.detailCount = 0;
    drones.draw(frame);
    return p.detailCount;
  };
  try {
    const near = draw(0), far = draw(42);
    expect(near).toBeLessThanOrEqual(DRONE_CARDS);
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(near);
    for (let i = 0; i < far; i++) expect((p.detailWords[i * DETAIL_FLOATS + DETAIL.misc]! >> 8) & 255).not.toBe(DETAIL_GLOW);
    expect(draw(-20)).toBe(0);
    expect(draw(0)).toBe(near);
    p.detailCount = MAX_DETAILS - 1;
    drones.draw(frame);
    expect(p.detailCount).toBe(MAX_DETAILS - 1);
  } finally {
    cam.z = z;
    p.detailCount = 0;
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
