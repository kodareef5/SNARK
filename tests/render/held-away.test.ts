// A soul ball is out of its thrower's hand from its release to its catch (shared/anim/ball-cast.ts castAway) where a
// show flies it: the body does not draw its held ball then, and draws it before and after, in first person and from
// outside. With no show to fly it, the ball stays in the hand.

import { expect, test } from "bun:test";
import { Camera } from "../../client/core/render/camera.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { ballNote } from "../../client/core/render/characters.ts";
import { Scene, type OwnBody } from "../../client/core/render/scene.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { SoulShow } from "../../client/core/soul-show.ts";
import { B_FINGERS_R, B_HAND_R, B_PROP_R, HUMAN } from "../../shared/anim/human.ts";
import { defaultLook, LOOK_SEX } from "../../shared/anim/look.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { BALL_CATCH, BALL_RELEASE, BALL_TICKS } from "../../shared/sim/balls.ts";
import { GEAR_COUNT, GEAR_HELD } from "../../shared/sim/entities.ts";
import { ACT_NONE, ACT_SWING, HOLD_THROW } from "../../shared/sim/weapon.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const reg = coreRegistry();
const pack = corePack();
const BALL = reg.index.get("core:soul_ball")!;
const BALL_MESH = pack.header.meshes.findIndex((m) => m.id === "core:soul_ball");
const START = 100;

/** A survivor holding a soul ball `tick` ticks into its act, as the viewer's own body (`own`) or another's; `flown` is whether a show flies its ball. */
function drawn(tick: number, own: boolean, firstPerson = false, act = ACT_SWING, flown = true, item = BALL, look: Uint8Array | null = null) {
  const w = flatWorld(4);
  const scene = new Scene({ dims: w.dims, hf: w.hf, structs: w.structs }, reg, pack);
  if (flown) scene.characters.ballFlown = (id) => id === (own ? 8 : 9);
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw] = [100, 1.62, firstPerson ? 100 : 96, 0];
  const st = new AnimState();
  st.setMotion(0, 0, 0, 0);
  st.setAction(act, HOLD_THROW, START);
  const gear = new Uint16Array(GEAR_COUNT);
  gear[GEAR_HELD] = item;
  const remote = new RemoteSample();
  remote.tick = START + tick;
  if (own) {
    const body: OwnBody = { id: 8, kind: reg.index.get("core:survivor")!, x: 100, y: 0, z: 100, yaw: 0, tick: START + tick, firstPerson, state: st, gear, look, colors: new Uint8Array(6) };
    scene.own = body;
  } else {
    remote.count = 1;
    [remote.id[0], remote.kind[0], remote.flags[0], remote.x[0], remote.z[0], remote.yaw[0]] = [9, reg.index.get("core:survivor")!, 1, 100, 100, 0];
    remote.anim[0] = st.pack();
    remote.gear[GEAR_HELD] = item;
  }
  const p = scene.build(cam, remote);
  let balls = 0;
  for (let d = 0; d < p.drawCount; d++) if (p.drawMesh[d] === BALL_MESH) balls += p.drawInstances[d]!;
  return { balls, scene, p, cam, remote };
}

test("the held ball is not drawn from its release to its catch, and is drawn outside", () => {
  expect(BALL_MESH).toBeGreaterThanOrEqual(0);
  for (const [own, firstPerson] of [[false, false], [true, false], [true, true]] as const) {
    const seen = [0, 3, BALL_RELEASE - 1, BALL_RELEASE, 20, BALL_CATCH - 1, BALL_CATCH, BALL_TICKS - 1].map((t) => drawn(t, own, firstPerson).balls > 0);
    expect([own, firstPerson, ...seen]).toEqual([own, firstPerson, true, true, true, false, false, false, true, true]);
  }
});

test("the held ball stays in the hand through its act where no show flies it", () => {
  // The shows' code comes after the first frame, and at most four are drawn: a throw is then the hands and the ball.
  for (const [own, firstPerson] of [[false, false], [true, false], [true, true]] as const) {
    const seen = [BALL_RELEASE - 1, BALL_RELEASE, 20, BALL_CATCH - 1, BALL_CATCH].map((t) => drawn(t, own, firstPerson, ACT_SWING, false).balls > 0);
    expect([own, firstPerson, ...seen]).toEqual([own, firstPerson, true, true, true, true, true]);
  }
  // A show of another body's ball does not take this one's out of its hand.
  const { scene, balls } = drawn(20, false, false, ACT_SWING, false);
  expect(balls).toBeGreaterThan(0);
  expect(scene.characters.ballFlown).toBeNull();
});

test("a body holding a ball notes its act, its palm and its look for the show", () => {
  const { scene } = drawn(20, false);
  const note = ballNote();
  expect(scene.characters.ballNote(9, note)).toBe(true);
  expect([note.ball, note.item, note.tick, note.start]).toEqual([true, BALL, 20, START]);
  // Its palm is in front of it at about a hand's height, and it looks along +z.
  expect(Math.hypot(note.palm[0]! - 100, note.palm[2]! - 100)).toBeLessThan(1);
  expect(note.palm[1]!).toBeGreaterThan(0.6);
  expect(note.palm[1]!).toBeLessThan(2.2);
  expect(note.look[2]!).toBeCloseTo(1, 6);
  // Out of its act it is noted with no tick.
  expect(drawn(BALL_TICKS + 20, false, false, ACT_NONE).scene.characters.ballNote(9, note) && note.tick).toBe(-1);
});

test("the shell touches the palm and its drawn centre is the flight endpoint", () => {
  for (const [sex, item, tick] of [[0, BALL, 0], [1, reg.index.get("core:soul_ball_full")!, BALL_CATCH]] as const) {
    const look = defaultLook();
    look[LOOK_SEX] = sex;
    const { scene, p } = drawn(tick, true, true, ACT_SWING, false, item, look);
    const mesh = pack.header.meshes.findIndex(m => m.id === reg.defs[item]!.id);
    const d = p.drawMesh.subarray(0, p.drawCount).indexOf(mesh);
    expect(d).toBeGreaterThanOrEqual(0);
    const shell = pack.header.meshes[mesh]!;
    const at = new DataView(p.transient.buffer, p.transient.byteOffset + p.drawFirst[d]! * INSTANCE_BYTES);
    const center = shell.center.map((c, a) => c + at.getFloat32(a * 4, true));
    const rest = pack.header.rigs.find(r => r.id === (sex ? "human_f" : "human_m"))?.rest ?? HUMAN.rest;
    // The top of the shell meets the skin below the knuckles, between them and the wrist.
    const gap = rest[B_FINGERS_R * 3 + 1]! - (center[1]! + shell.half[1]);
    expect(gap).toBeGreaterThan(0.01);
    expect(gap).toBeLessThan(0.03);
    expect(center[0]).toBeGreaterThan(rest[B_FINGERS_R * 3]!);
    expect(center[0]).toBeLessThan(rest[B_HAND_R * 3]!);
    const note = ballNote();
    expect(scene.characters.ballNote(8, note)).toBe(true);
    const bone = (at.getUint16(12, true) + B_PROP_R) * BONE_FLOATS;
    const eye = [p.camX, p.camY, p.camZ];
    for (let axis = 0; axis < 3; axis++) {
      const row = bone + axis * 4;
      const posed = center.reduce((sum, v, a) => sum + v * p.bones[row + a]!, p.bones[row + 3]!);
      expect(note.palm[axis]).toBeCloseTo(eye[axis]! + posed, 5);
    }
  }
});

test("the flying ball starts at the release pose of the moving hand", () => {
  const { scene, cam, remote } = drawn(BALL_RELEASE - 1, true, true);
  scene.soulShow = new SoulShow(reg);
  scene.build(cam, remote);
  const show = scene.soulShow.showOf(8)!;
  const before = show.palm.slice();
  scene.own!.tick = START + BALL_RELEASE;
  scene.build(cam, remote);
  expect(show.shown).toBe(true);
  expect(show.palm).not.toEqual(before);
  for (let a = 0; a < 3; a++) expect(show.at[a]).toBeCloseTo(show.palm[a]!, 5);
});
