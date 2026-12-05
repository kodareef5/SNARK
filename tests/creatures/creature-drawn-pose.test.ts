// Effects must use the pose actually submitted, even when distance skips an update or the bone budget uses a rigid pose.
import { expect, test } from "bun:test";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Details } from "../../client/core/details/details.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { DRAW_ONE_BONE, DRAW_SKINNED, TRANSIENT_BUFFER, type FramePacket } from "../../client/core/render/packet.ts";
import { Scene } from "../../client/core/render/scene.ts";
import "../../client/core/render/city-late.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { creatureFootfallDomain, FOOTFALL_NONE } from "../../shared/anim/creature.ts";
import { AnimState, DIR_STEPS, LAYER_FLINCH } from "../../shared/anim/pose.ts";
import { SEAT_DROP } from "../../shared/anim/seat.ts";
import { boneToModel } from "../../shared/anim/skeleton.ts";
import { effectOf, type PackDetails } from "../../shared/pack/details.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { HELD_MUZZLE } from "../../shared/content/kinds/weapons.ts";
import { SOURCE_SADDLE } from "../../client/core/emitters.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { corePack, frozenPack } from "../fixtures/pack.ts";
import { flatWorld } from "../fixtures/world.ts";
import { GEAR_COUNT, GEAR_WORN } from "../../shared/sim/entities.ts";
import { Viewpoint } from "../../client/core/viewpoint.ts";

function yard(budget: number) {
  const world = flatWorld(), scene = new Scene(world, world.reg, frozenPack()), remote = new RemoteSample(), camera = new Camera();
  const kind = world.reg.index.get("core:raptor")!, state = new AnimState();
  scene.assets.tier = { ...tierOf("lowpoly"), bones: budget };
  scene.viewHeight = 480;
  camera.x = 64; camera.y = 1.6; camera.z = 50; camera.aspect = 16 / 9;
  remote.count = 2; state.speed = 3;
  for (let i = 0; i < 2; i++) {
    remote.id[i] = 100 + i; remote.kind[i] = kind; remote.x[i] = 64 + i * 2;
    remote.z[i] = 64; remote.flags[i] = 1; remote.anim[i] = state.pack();
  }
  const anim = scene.characters.creature(kind)!, socketName = [...anim.rig.sockets.keys()][0]!, socket = anim.rig.sockets.get(socketName)!;
  function frame(n: number): FramePacket {
    remote.tick = 100 + n * .5;
    for (let i = 0; i < 2; i++) remote.z[i] = 64 + 1.8 * n / 60;
    scene.now = remote.tick / 30 * 1000;
    return scene.build(camera, remote);
  }
  return { world, scene, remote, camera, kind, state, anim, socket, socketName, frame };
}

function submitted(p: FramePacket, id: number) {
  const instance = p.transientIds.subarray(0, p.transientCount).indexOf(id);
  expect(instance).toBeGreaterThanOrEqual(0);
  const words = new DataView(p.transient.buffer, p.transient.byteOffset, p.transient.byteLength);
  const first = words.getUint16(instance * INSTANCE_BYTES + 12, true);
  for (let draw = 0; draw < p.drawCount; draw++) {
    if (p.drawBuffer[draw] !== TRANSIENT_BUFFER || (p.drawFlags[draw]! & DRAW_SKINNED) === 0) continue;
    if (instance < p.drawFirst[draw]! || instance >= p.drawFirst[draw]! + p.drawInstances[draw]!) continue;
    const rigid = (p.drawFlags[draw]! & DRAW_ONE_BONE) !== 0;
    return { first, rigid, pose: rigid ? p.drawOffset[draw * 3]! : first };
  }
  throw new Error(`No submitted body draw for ${id}`);
}

function transform(p: FramePacket, row: number, x: number, y: number, z: number): number[] {
  const at = row * 12, b = p.bones;
  return [b[at]! * x + b[at + 1]! * y + b[at + 2]! * z + b[at + 3]!,
    b[at + 4]! * x + b[at + 5]! * y + b[at + 6]! * z + b[at + 7]!,
    b[at + 8]! * x + b[at + 9]! * y + b[at + 10]! * z + b[at + 11]!];
}

test("the mount camera, seat, and submitted body use one current world-space pose, including after entity reuse", () => {
  const f = yard(58), state = new AnimState();
  state.speed = 3;
  const own = f.scene.own = { id: 9, generation: 1, kind: f.kind, x: 64, y: 0, z: 64, yaw: .4, tick: 100,
    state, firstPerson: false, colors: new Uint8Array(6), look: null, gear: new Uint16Array(GEAR_COUNT) };
  const view = new Viewpoint(), seat = new Float64Array(12), expected = new Float32Array(f.anim.rig.bones * 12);
  let previous: Float32Array | null = null, changed = 0;
  for (let n = 0; n < 12; n++) {
    own.tick = 100 + n * .5; own.z += .03;
    if (n === 6) { own.generation++; own.yaw = -1.2; }
    const obstruction = f.scene.prepareCameraBody(own)!;
    expect(f.scene.prepareCameraBody(own)).toBe(obstruction);
    const pinned = obstruction.solved!;
    expect(obstruction.generation).toBe(own.generation);
    view.placeVehicle(f.camera, null, own.x, own.y + 3, own.z, 0, -.2, own.yaw, 1.8, 16, false, { vx: 0, vy: 0, vz: 1.8, id: own.id }, obstruction);
    const p = f.scene.build(f.camera, f.remote), draw = submitted(p, own.id);
    expect(draw.rigid).toBe(false);
    expect(f.scene.characters.drawnPose(own.id, own.kind, own.tick)).toBe(pinned);
    expect(f.scene.characters.seat(own.kind, own.x - p.camX, own.y - p.camY, own.z - p.camZ, own.yaw, state, own.tick, seat, 0, undefined, 0, own.id)).toBe(true);
    writeBones(expected, 0, pinned, f.anim.rig.rest, null, own.x - p.camX, own.y - p.camY, own.z - p.camZ, own.yaw);
    expect(p.bones.subarray(draw.first * 12, draw.first * 12 + expected.length)).toEqual(expected);
    if (previous && pinned.pos.some((v, at) => v !== previous![at])) changed++;
    previous = pinned.pos.slice();
    expect(f.scene.characters.fresh).toBeGreaterThanOrEqual(1);
  }
  expect(changed).toBeGreaterThan(5);
  f.scene.own = null;
  f.scene.build(f.camera, null);
});

test("visible creature pose and gait match submitted native rows during distance caching and rigid fallback", () => {
  for (const budget of [1024, 30]) {
    const f = yard(budget), previous = new Map<number, Float32Array>();
    let cached = 0, rigid = 0;
    for (let frame = 0; frame < 12; frame++) {
      const p = f.frame(frame);
      expect(p.dropped).toBe(0);
      for (let i = 0; i < 2; i++) {
        const id = 100 + i, draw = submitted(p, id), shown = f.scene.characters.drawnPose(id, f.kind, f.remote.tick);
        const gait = f.scene.characters.drawnGait(id, f.kind, f.remote.tick);
        expect(shown).not.toBeNull(); expect(gait).not.toBeNull();
        const local = new Float32Array(f.anim.rig.bones * 12), expected = new Float32Array(local.length);
        writeBones(local, 0, shown!, f.anim.rig.rest, null, 0, 0, 0, 0);
        if (draw.rigid) {
          rigid++; expected.set(local); expect(gait).toEqual({ phase: 0, speed: 0, domain: FOOTFALL_NONE });
        } else {
          const before = previous.get(id);
          if (before && local.every((v, at) => v === before[at])) cached++;
          writeBones(expected, 0, shown!, f.anim.rig.rest, null, f.remote.x[i]! - p.camX, -p.camY, f.remote.z[i]! - p.camZ, 0);
        }
        previous.set(id, local);
        for (let k = 0; k < expected.length; k++) expect(p.bones[draw.pose * 12 + k]!).toBeCloseTo(expected[k]!, 6);
        expect(f.scene.characters.drawnPose(id, f.kind, f.remote.tick + 1)).toBeNull();
        expect(f.scene.characters.drawnPose(id, f.kind + 1, f.remote.tick)).toBeNull();
      }
    }
    if (budget === 1024) expect(cached).toBeGreaterThan(0);
    else expect(rigid).toBe(24);
  }
});

artTest("a budgeted shark carries its rider and muzzle through the airborne pitch", () => {
  const world = flatWorld(), scene = new Scene(world, world.reg, corePack());
  const r = new RemoteSample(), cam = new Camera(), state = new AnimState();
  const shark = world.kind("core:great_white_shark"), human = world.kind("core:survivor");
  const saddle = world.kind("core:saddle_great_white_shark_tek"), rig = scene.characters.creature(shark)!.rig;
  scene.assets.tier = { ...tierOf("medium"), bones: 70 }; scene.viewHeight = 480;
  cam.x = 54; cam.y = 7; cam.z = 42; cam.aspect = 16 / 9;
  state.grounded = false; state.pitch = 20; state.setTurn(2);
  const hosts = 5, row = hosts - 1, rider = hosts;
  for (let i = 0; i <= rider; i++) {
    r.id[i] = 90 + i; r.x[i] = 54; r.y[i] = 7; r.z[i] = 58 + Math.min(i, row) * 4;
    r.kind[i] = i === rider ? human : shark; r.anim[i] = i === rider ? 0 : state.pack();
    if (i < rider) r.gear[i * GEAR_COUNT + GEAR_WORN] = saddle;
  }
  r.seat[rider] = r.id[row]! + 1; r.seatSlot[rider] = 1;
  r.count = hosts + 1; r.tick = 70; r.yaw[row] = .3;
  const p = scene.build(cam, r), host = submitted(p, r.id[row]!);
  expect(host.rigid).toBe(true);
  expect(submitted(p, r.id[rider]!).first).toBeGreaterThanOrEqual(0);
  expect(p.boneCount).toBeLessThanOrEqual(70);
  const shown = scene.characters.drawnPose(r.id[row]!, shark, r.tick)!;
  const local = new Float64Array(3), seat = new Float64Array(12), rest = rig.rest;
  const seated = rig.sockets.get(world.reg.saddleSeats[saddle]![0]!.socket!)!;
  for (const s of [rig.sockets.get("plasma_l")!, seated]) {
    const bind = transform(p, host.pose + s.bone, rest[s.bone * 3]! + s.x, rest[s.bone * 3 + 1]! + s.y, rest[s.bone * 3 + 2]! + s.z);
    const position = transform(p, host.first, bind[0]!, bind[1]!, bind[2]!);
    boneToModel(shown, s.bone, s.x, s.y, s.z, local);
    const yaw = r.yaw[row]!, x = r.x[row]! - cam.x, y = r.y[row]! - cam.y, z = r.z[row]! - cam.z;
    expect(position[0]!).toBeCloseTo(x + Math.cos(yaw) * local[0]! + Math.sin(yaw) * local[2]!, 4);
    expect(position[1]!).toBeCloseTo(y + local[1]!, 4);
    expect(position[2]!).toBeCloseTo(z - Math.sin(yaw) * local[0]! + Math.cos(yaw) * local[2]!, 4);
    if (s === seated) {
      expect(scene.characters.seat(shark, x, y, z, yaw, state, r.tick, seat, 1, undefined, saddle, r.id[row]!, true)).toBe(true);
      for (let j = 0; j < 3; j++) expect(seat[j]! + SEAT_DROP * seat[4 + j * 3]!).toBeCloseTo(position[j]!, 4);
    }
  }
  expect(Math.abs(p.bones[host.first * 12 + 6]!)).toBeGreaterThan(.7);
});

artTest("a moving shark fires each bolt within 10 cm of its drawn aperture", () => {
  const world = flatWorld(), scene = new Scene(world, world.reg, corePack());
  const r = new RemoteSample(), cam = new Camera(), state = new AnimState();
  const shark = world.kind("core:great_white_shark"), saddle = world.kind("core:saddle_great_white_shark_tek");
  const rig = scene.characters.creature(shark)!.rig, pulse = world.reg.saddlePulse[saddle]!;
  scene.assets.tier = tierOf("high"); scene.viewHeight = 480;
  cam.x = 60; cam.y = 8; cam.z = 45; cam.aspect = 16 / 9;
  r.count = 1; r.id[0] = 93; r.kind[0] = shark; r.gear[GEAR_WORN] = saddle;
  r.yaw[0] = .3; r.x[0] = 62; r.y[0] = 7; r.z[0] = 58; r.tick = 70;
  state.grounded = false; state.pitch = 18; r.anim[0] = state.pack();
  for (const barrel of [0, 1]) {
    r.tick += 1; r.x[0]! += .3; r.y[0]! += .2;
    const p = scene.build(cam, r), draw = submitted(p, 93);
    const out = [0, 0, 0], socket = rig.sockets.get(pulse.sockets[barrel]!)!, off = socket.bone * 3;
    expect(draw.rigid).toBe(false);
    expect(scene.characters.firedFrom({ kind: SOURCE_SADDLE, id: 93, own: false, ammo: pulse.ammo, x: 60, y: 5, z: 55, barrel }, HELD_MUZZLE, out)).toBe(true);
    const drawn = transform(p, draw.first + socket.bone, rig.rest[off]! + socket.x, rig.rest[off + 1]! + socket.y, rig.rest[off + 2]! + socket.z);
    expect(Math.hypot(out[0]! - drawn[0]! - p.camX, out[1]! - drawn[1]! - p.camY, out[2]! - drawn[2]! - p.camZ)).toBeLessThan(.1);
  }
});

test("delayed socket particles originate at the actual cached or rigid packet transform", () => {
  for (const budget of [1024, 30]) {
    const f = yard(budget), details: PackDetails = {
      atlas: { offset: 0, side: 128 }, inputs: "",
      pictures: [{ id: "test:mark", cell: 0, regions: [-1, -1], grey: 1, flat: 0 }],
      effects: [effectOf("test:mark", { pictures: ["mark"], count: 1, gravity: 0, speed: 0, colour: [255, 255, 255] }, () => 0)],
      sheets: [{ owner: "core:raptor", cues: { struck: { effects: [{ effect: 0, from: f.socketName, at: 2 / 30 }] } } }],
    };
    const effects = new Details(f.world.reg, details, new Uint8Array(256 * 3), k => k === f.kind ? f.anim : null,
      (id, kind, tick) => f.scene.characters.drawnGait(id, kind, tick), (id, kind, tick) => f.scene.characters.drawnPose(id, kind, tick));
    let checked = 0, previous: Float32Array | null = null;
    for (let frame = 0; frame < 6; frame++) {
      if (frame === 1) {
        f.state.layer = LAYER_FLINCH; f.state.layerStart = 100;
        f.remote.anim[0] = f.state.pack(); f.remote.cue[0] = f.state.packCue();
      }
      const p = f.frame(frame), before = effects.pool.count, shown = f.scene.characters.drawnPose(100, f.kind, f.remote.tick)!;
      effects.frame(p, f.camera, f.remote, [], [], null, f.world.hf, tierOf("medium"), f.scene.now, f.world);
      if (effects.pool.count > before) {
        expect(frame).toBe(4);
        const draw = submitted(p, 100), s = f.socket, r = f.anim.rig.rest;
        let at = transform(p, draw.pose + s.bone, r[s.bone * 3]! + s.x, r[s.bone * 3 + 1]! + s.y, r[s.bone * 3 + 2]! + s.z);
        if (draw.rigid) at = transform(p, draw.first, at[0]!, at[1]!, at[2]!);
        expect(effects.pool.x[before]).toBeCloseTo(at[0]! + p.camX, 5);
        expect(effects.pool.y[before]).toBeCloseTo(at[1]! + p.camY, 5);
        expect(effects.pool.z[before]).toBeCloseTo(at[2]! + p.camZ, 5);
        if (!draw.rigid) expect(shown.pos).toEqual(previous!);
        // The socket also agrees with the publicly exposed pose, independently of packet packing.
        const point = new Float64Array(3); boneToModel(shown, s.bone, s.x, s.y, s.z, point);
        expect(effects.pool.y[before]).toBeCloseTo(point[1]!, 5);
        checked++;
      }
      previous = shown.pos.slice();
    }
    expect(checked).toBe(1);
  }
});

test("cached skeleton retains its posed contact domain across a newer remote direction", () => {
  const f = yard(1024); let delayed = 0, changed = 0;
  f.frame(0);
  for (let frame = 1; frame < 12; frame++) {
    const before = f.scene.characters.drawnPose(100, f.kind, f.remote.tick)!.pos.slice();
    const previousDomain = f.scene.characters.drawnGait(100, f.kind, f.remote.tick)!.domain;
    f.state.dir = frame % 2 ? DIR_STEPS / 2 : 0;
    const latestDomain = creatureFootfallDomain(f.anim, f.state, 100 + frame * .5);
    f.remote.anim[0] = f.state.pack(); f.frame(frame);
    const shown = f.scene.characters.drawnPose(100, f.kind, f.remote.tick)!;
    const gait = f.scene.characters.drawnGait(100, f.kind, f.remote.tick)!;
    if (shown.pos.every((v, at) => v === before[at])) {
      expect(gait.domain).toBe(previousDomain);
      if (latestDomain !== previousDomain) delayed++;
    } else { expect(gait.domain).toBe(latestDomain); changed++; }
  }
  expect(delayed).toBeGreaterThan(0); expect(changed).toBeGreaterThan(0);
});
