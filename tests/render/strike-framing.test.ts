import { expect } from "bun:test";
import { NEAR_BODY } from "../../client/core/render/camera.ts";
import { BONE_FLOATS, DRAW_NEAR, type FramePacket } from "../../client/core/render/packet.ts";
import type { OwnBody } from "../../client/core/render/scene.ts";
import { B_HAND_L, B_HAND_R, B_LOWER_ARM_R, B_PROP_L, B_PROP_R } from "../../shared/anim/human.ts";
import { GRIP_FIRST, GRIP_ROWS, THUMB_TIP } from "../../shared/anim/grip.ts";
import { defaultLook, LOOK_SEX, REGIONS, setRegion } from "../../shared/anim/look.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { INSTANCE_BYTES, lodSkin, lodVertices, VERTEX_BYTES } from "../../shared/pack/pack.ts";
import { STANCE_CROUCH, STANCE_STAND } from "../../shared/sim/character.ts";
import { GEAR_COUNT, GEAR_HELD } from "../../shared/sim/entities.ts";
import { ACT_NONE, ACT_SWING, HOLD_HANDS, HOLD_PICK, HOLD_TOOL, SWING_TICKS } from "../../shared/sim/weapon.ts";
import { decodeSkin } from "../../tools/pack/surface.ts";
import { provingView } from "../../tools/snap.ts";
import { test } from "../fixtures/needs-art.ts";

function ownBones(p: FramePacket): Float32Array {
  let draw = p.drawCount - 1;
  while (draw >= 0 && !(p.drawFlags[draw]! & DRAW_NEAR)) draw--;
  expect(draw).toBeGreaterThanOrEqual(0);
  const bytes = new DataView(p.transient.buffer, p.transient.byteOffset);
  const first = bytes.getUint16(p.drawFirst[draw]! * INSTANCE_BYTES + 12, true);
  return p.bones.subarray(first * BONE_FLOATS);
}

function skin(m: Float32Array, bone: number, x: number, y: number, z: number): number[] {
  const b = bone * BONE_FLOATS;
  return [0, 4, 8].map((r) => m[b + r]! * x + m[b + r + 1]! * y + m[b + r + 2]! * z + m[b + r + 3]!);
}

function point(m: Float32Array, rig: readonly number[], bone: number, x = 0, z = 0): number[] {
  return skin(m, bone, rig[bone * 3]! + x, rig[bone * 3 + 1]!, rig[bone * 3 + 2]! + z);
}

function scene() {
  const view = provingView(192, 108);
  const { reg, cam } = view;
  const own: OwnBody = { kind: reg.index.get("core:survivor")!, x: 256, y: view.hf.heightAt(256, 240), z: 240, yaw: 0, state: new AnimState(), tick: 0, firstPerson: true, colors: new Uint8Array(6), look: defaultLook(), gear: new Uint16Array(GEAR_COUNT), id: 7 };
  view.scene.own = own;
  view.remote.count = 0;
  cam.x = own.x;
  cam.z = own.z;
  cam.yaw = 0;
  cam.near = NEAR_BODY;
  return { view, own };
}

test("the tool head stays in view through contact on wide and narrow screens", () => {
  const { view, own } = scene();
  const { cam } = view;
  for (const [fov, aspect, pitch, stance] of [[70, 16 / 9, 0, STANCE_STAND], [55, 4 / 3, -0.7, STANCE_CROUCH], [70, 0.6, -0.35, STANCE_STAND]] as const) {
    cam.fovY = fov * Math.PI / 180;
    cam.aspect = aspect;
    cam.pitch = pitch;
    cam.y = own.y + (stance === STANCE_CROUCH ? 1.05 : 1.62);
    own.state.stance = stance;
    own.state.setMotion(0, 0, 0, cam.pitch);
    for (const sex of [0, 1]) {
      own.look![LOOK_SEX] = sex;
      for (const region of ["Arm length", "Hands"]) setRegion(own.look!, REGIONS.findIndex((r) => r.label === region), sex === 0 ? 1 : -1);
      const rig = view.pack.header.rigs.find((r) => r.id === (sex ? "human_f" : "human_m"))!.rest;
      for (const item of ["pick", "hatchet"]) for (const start of [1000, 1015]) {
        own.gear[GEAR_HELD] = view.reg.index.get(`core:${item}`)!;
        own.state.setAction(ACT_SWING, item === "pick" ? HOLD_TOOL | HOLD_PICK : HOLD_TOOL, start);
        for (const t of [3.9, 4.5, 5, 5.5, 6]) {
          own.tick = start + t;
          const bones = ownBones(view.scene.build(cam, view.remote));
          const [x, y, z] = point(bones, rig, B_PROP_R, 0, 0.31);
          const at = [0, 0, 0];
          const sample = `${item}, sex ${sex}, ${fov} degrees, swing ${start}, tick ${t}`;
          expect(cam.project(cam.x + x!, cam.y + y!, cam.z + z!, at), sample).toBe(true);
          expect(Math.abs(at[0]! - 0.5), sample).toBeLessThan(0.5);
          expect(Math.abs(at[1]! - 0.5), sample).toBeLessThan(0.5);
          if (item !== "pick" || t < 3) continue;
          // The guide hand slides to thirteen centimetres above the grip at impact.
          const upper = point(bones, rig, B_PROP_R, 0, 0.13);
          const palm = point(bones, rig, B_PROP_L);
          expect(Math.hypot(...palm.map((v, i) => v - upper[i]!)), sample).toBeLessThan(0.045);
        }
      }
    }
  }
});

test("held punches meet in guard and hands drop after the button is released", () => {
  const { view, own } = scene();
  const { cam } = view;
  cam.y = own.y + 1.62;
  cam.pitch = 0;
  const rig = view.pack.header.rigs.find((r) => r.id === "human_m")!.rest;
  let seam: number[] = [];
  for (let t = 0; t <= SWING_TICKS * 2 + 9; t += 0.5) {
    const start = 1000 + (t >= SWING_TICKS ? SWING_TICKS : 0);
    own.tick = 1000 + t;
    own.state.setAction(t < 2 * SWING_TICKS ? ACT_SWING : ACT_NONE, HOLD_HANDS, start);
    const bones = ownBones(view.scene.build(cam, view.remote));
    const fist = point(bones, rig, B_HAND_R, -0.09);
    if (t === SWING_TICKS - 0.5) seam = fist;
    if (t === SWING_TICKS) expect(Math.hypot(...fist.map((v, i) => v - seam[i]!))).toBeLessThan(0.025);
    if (t < 2 || t > SWING_TICKS * 2) continue;
    for (const [bone, x] of [[B_HAND_L, 0.09], [B_HAND_R, -0.09]] as const) {
      const p = point(bones, rig, bone, x);
      const height = p[1]! / (Math.tan(cam.fovY / 2) * p[2]!);
      expect(height, `tick ${t}, bone ${bone}`).toBeGreaterThan(-1);
    }
  }
  const p = point(ownBones(view.scene.build(cam, view.remote)), rig, B_HAND_R, -0.09);
  expect(p[1]!).toBeLessThan(-Math.max(0, p[2]!) * Math.tan(cam.fovY / 2));
});

test("the thumb folds across the fingertips on each native hand mesh", () => {
  const { view, own } = scene();
  const { cam, pack } = view;
  cam.y = own.y + 1.62;
  for (const sex of [0, 1]) {
    own.look![LOOK_SEX] = sex;
    const type = sex ? "human_f" : "human_m";
    const close = pack.meshIndex.get(`core:${type}/hands/grip`)!;
    const mesh = pack.header.meshes[close]!;
    const verts = lodVertices(pack, mesh.lods[0]!);
    const bytes = new DataView(verts.buffer, verts.byteOffset, verts.byteLength);
    for (const base of [0, GRIP_ROWS]) {
      const thumb = base + THUMB_TIP;
      const pad: number[][] = [], fingers: { row: number; p: number[] }[] = [];
      for (let off = 0; off < verts.length; off += VERTEX_BYTES) {
        const row = verts[off + 7]!;
        if (row < base + GRIP_FIRST || row > thumb) continue;
        const p = [0, 1, 2].map(i => mesh.center[i]! + mesh.half[i]! * bytes.getInt16(off + 2 * i, true) / 32767);
        if (row === thumb) pad.push(p);
        else if ((row - base - GRIP_FIRST) % 3 === 2) fingers.push({ row, p });
      }
      expect(pad.length).toBeGreaterThan(0);
      expect(fingers.length).toBeGreaterThan(0);
      const end = pad.reduce((a, b) => a[2]! > b[2]! ? a : b);
      for (const hold of [HOLD_HANDS, HOLD_TOOL | HOLD_PICK]) {
        own.gear[GEAR_HELD] = hold === HOLD_HANDS ? 0 : view.reg.index.get("core:pick")!;
        own.state.setAction(ACT_SWING, hold, 1000);
        own.tick = 1002;
        view.scene.build(cam, view.remote);
        own.tick = 1005;
        const packet = view.scene.build(cam, view.remote);
        const draw = packet.drawMesh.subarray(0, packet.drawCount).indexOf(close);
        expect(draw).toBeGreaterThanOrEqual(0);
        const data = new DataView(packet.transient.buffer, packet.transient.byteOffset);
        const bones = packet.bones.subarray(data.getUint16(packet.drawFirst[draw]! * INSTANCE_BYTES + 12, true) * BONE_FLOATS);
        const t = skin(bones, thumb, end[0]!, end[1]!, end[2]!);
        const nearest = Math.min(...fingers.map(({ p, row }) => {
          const f = skin(bones, row, p[0]!, p[1]!, p[2]!);
          return Math.hypot(...f.map((v, i) => v - t[i]!));
        }));
        expect(nearest, `${type}, bone ${thumb}, hold ${hold}`).toBeLessThan(0.055);
      }
    }
  }
});

test("a close pick grip bends each finger independently and leaves the body alone", () => {
  const { view, own } = scene(), { cam, pack } = view;
  cam.y = own.y + 1.62;
  own.tick = 1000;
  own.state.setAction(ACT_NONE, HOLD_TOOL, 0);
  own.gear[GEAR_HELD] = view.reg.index.get("core:pick")!;
  const p = view.scene.build(cam, view.remote);
  const close = pack.meshIndex.get("core:human_m/hands/grip")!;
  const normal = pack.meshIndex.get("core:human_m/hands")!;
  const index = (id: number) => p.drawMesh.subarray(0, p.drawCount).indexOf(id);
  const draw = index(close);
  expect(draw).toBeGreaterThanOrEqual(0);
  expect(index(normal)).toBe(-1);
  const bytes = new DataView(p.transient.buffer, p.transient.byteOffset);
  const first = bytes.getUint16(p.drawFirst[draw]! * INSTANCE_BYTES + 12, true);
  const direction = (i: number) => p.bones.slice((first+i)*BONE_FLOATS, (first+i)*BONE_FLOATS+3);
  expect(direction(3)).not.toEqual(direction(6));
  expect(direction(4)).not.toEqual(direction(5));
  own.firstPerson = false;
  cam.z -= 3;
  view.scene.build(cam, view.remote);
  expect(index(close)).toBe(-1);
  expect(index(normal)).toBeGreaterThanOrEqual(0);
});

test("a carried pick sits inside four curled fingers with the thumb on the index", () => {
  const { view, own } = scene();
  const { cam, pack } = view;
  cam.y = own.y + 1.62;
  own.state.setAction(ACT_NONE, HOLD_TOOL, 0);
  own.gear[GEAR_HELD] = view.reg.index.get("core:pick")!;
  for (const sex of [0, 1]) {
    own.look![LOOK_SEX] = sex;
    own.tick = 1000 + sex * 60;
    const type = sex ? "human_f" : "human_m";
    const rig = pack.header.rigs.find(r => r.id === type)!.rest;
    const p = view.scene.build(cam, view.remote), body = ownBones(p);
    const id = pack.meshIndex.get(`core:${type}/hands/grip`)!;
    const draw = p.drawMesh.subarray(0, p.drawCount).indexOf(id);
    const instances = new DataView(p.transient.buffer, p.transient.byteOffset);
    const start = instances.getUint16(p.drawFirst[draw]! * INSTANCE_BYTES + 12, true);
    const hand = p.bones.subarray(start * BONE_FLOATS);
    const wrist = skin(hand, 0, rig[B_HAND_R * 3]!, rig[B_HAND_R * 3 + 1]!, rig[B_HAND_R * 3 + 2]!);
    const diff = (a: number[], b: number[]) => a.map((v, i) => v - b[i]!);
    const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);
    const fore = diff(wrist, point(body, rig, B_LOWER_ARM_R));
    const forward = [0, 4, 8].map(i => -hand[i]!);
    const center = point(body, rig, B_PROP_R);
    const axis = diff(point(body, rig, B_PROP_R, 0, 1), center);
    const mesh = pack.header.meshes[id]!, lod = mesh.lods[0]!;
    const vertices = lodVertices(pack, lod), { joints, weights } = decodeSkin(lodSkin(pack, lod)!);
    const bytes = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength);
    const thumb: number[][] = [], index: number[][] = [];
    const closest = [Infinity, Infinity, Infinity, Infinity];
    for (let off = 0; off < vertices.length; off += VERTEX_BYTES) {
      const row = vertices[off + 7]!;
      if (row < GRIP_FIRST || row > THUMB_TIP) continue;
      const [x, y, z] = [0, 1, 2].map(i => mesh.center[i]! + mesh.half[i]! * bytes.getInt16(off + i * 2, true) / 32767);
      const pos = [0, 0, 0];
      for (let j = 0; j < 4; j++) {
        const k = off / VERTEX_BYTES * 4 + j;
        if (!weights[k]) continue;
        const v = skin(hand, joints[k]!, x!, y!, z!);
        for (let i = 0; i < 3; i++) pos[i]! += v[i]! * weights[k]!;
      }
      if (row === THUMB_TIP) thumb.push(pos);
      else {
        const finger = Math.floor((row - GRIP_FIRST) / 3);
        if (!finger) index.push(pos);
        const d = diff(pos, center), along = dot(d, axis);
        const radial = Math.sqrt(Math.max(0, dot(d, d) - along * along));
        closest[finger] = Math.min(closest[finger]!, radial);
      }
    }
    const gap = Math.min(...thumb.map(t => Math.min(...index.map(i => Math.hypot(...diff(t, i))))));
    expect(dot(fore, forward) / Math.hypot(...fore)).toBeGreaterThan(.8);
    expect(gap).toBeLessThan(.006);
    // The branch is 15 mm in radius with a slight bend through the hand.
    for (const radius of closest) {
      expect(radius).toBeGreaterThan(.006);
      expect(radius).toBeLessThan(.018);
    }
  }
});

test("the guide wrist turns smoothly onto the pick and away on release", () => {
  const { view, own } = scene();
  const { cam } = view;
  cam.y = own.y + 1.62;
  cam.pitch = -.11;
  cam.fovY = 1.18;
  own.state.setMotion(0, 0, 0, cam.pitch);
  own.gear[GEAR_HELD] = view.reg.index.get("core:pick")!;
  own.state.setAction(ACT_SWING, HOLD_TOOL | HOLD_PICK, 1000);
  const turn = (t: number) => {
    own.tick = 1000 + t;
    const m = ownBones(view.scene.build(cam, view.remote));
    return m.slice(B_HAND_L * BONE_FLOATS, (B_HAND_L + 1) * BONE_FLOATS);
  };
  for (const t of [1, 1.1, 12.6, 13.3]) {
    const a = turn(t - .1), b = turn(t);
    for (const i of [0, 1, 2]) {
      const alignment = [0, 4, 8].reduce((sum, j) => sum + a[i + j]! * b[i + j]!, 0);
      expect(alignment, `tick ${t}, axis ${i}`).toBeGreaterThan(.8);
    }
  }
});
