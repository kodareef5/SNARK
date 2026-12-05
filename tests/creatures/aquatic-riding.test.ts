import { breachLaunchCost } from "../../shared/sim/breach-params.ts";
import { expect, test } from "bun:test";
import { RemoteSample } from "../../client/core/session.ts";
import { readFileSync } from "node:fs";
import { joinClips, NO_CLIPS, Pose, sampleClip } from "../../shared/anim/clip.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { B_FOOT_L, B_HAND_L, B_HEAD, B_HIPS, B_NECK, HUMAN, HUMAN_BONES, SOCKET_EYE } from "../../shared/anim/human.ts";
import { defaultLook, LOOK_SEX, lookScales } from "../../shared/anim/look.ts";
import { OccupantBody, occupantPose } from "../../shared/anim/occupant.ts";
import { fitRiderControls, RIDER_FEET, RIDER_GRIPS, RIDER_HANDS, RIDER_KNEES, RIDER_SOLES, RIDER_TARGET_FLOATS } from "../../shared/anim/rider-controls.ts";
import { RiderGrips } from "../../shared/anim/rider-grips.ts";
import { RiderSoles } from "../../shared/anim/rider-soles.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { SEAT_DROP, riderTargets, seatFrame } from "../../shared/anim/seat.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { Solved, boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { AnimState, HumanAnim } from "../../shared/anim/pose.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, CMD_CLOSE, CMD_FEED, CMD_MOVE, CMD_OPEN } from "../../shared/net/protocol.ts";
import { BTN_JUMP, BTN_PRIMARY, BTN_ROLL, BTN_SPRINT, BTN_USE, Body, MODE_SWIM, MODE_WALK, aquaticFloor, stepBody, stepOut } from "../../shared/sim/character.ts";
import { F_GROUNDED, GEAR_COUNT, GEAR_WORN } from "../../shared/sim/entities.ts";
import { FIELD_DRY, OWNER_WORLD } from "../../shared/sim/field-flags.ts";
import { FIELD_DOWN, FIELD_LEAD, Fields, RULE_ALL } from "../../shared/sim/fields.ts";
import { V_FOOD, V_HEALTH, V_OXYGEN, V_TORPOR } from "../../shared/sim/vitals.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const shark = "core:great_white_shark";
const native = (file: string) => parsePack(readFileSync(new URL("../../assets/source/core/" + file, import.meta.url)));

test("a shark glides, sprints, dives and stops its whole hull before the shore", () => {
  const w = flatWorld(), p = w.reg.move[w.kind(shark)]!;
  w.hf.seaLevel = 8;
  for (let z = 0; z < w.hf.nz; z++) for (let x = 0; x < w.hf.nx; x++) w.hf.setSample(x, z, Math.max(0, x * w.hf.cell - 28));
  const b = new Body(); b.x = 18; b.y = 4; b.z = 22; b.yaw = 16384;
  const swim = (n: number, forward: number, pitch: number, buttons = 0, yaw = 16384) => {
    for (let i = 0; i < n; i++) stepBody(w, b, 0, forward, yaw, pitch, buttons, p, TICK_DT);
  };
  swim(30, 127, 0); expect(b.mode).toBe(MODE_SWIM); expect(b.vx).toBeCloseTo(p.swimSpeed, 4);
  swim(30, 127, 0, BTN_SPRINT); expect(b.vx).toBeCloseTo(p.swimSpeed * p.swimSprintMul, 4);
  swim(60, 127, -16384); expect(b.y).toBeCloseTo(aquaticFloor(w.hf, b.x, b.z, b.yaw, p), 4);
  swim(90, 0, 0, BTN_JUMP); expect(b.y).toBeCloseTo(8 - p.swimDepth!, 4);
  swim(240, 127, 0); const stop = b.x;
  expect(stop).toBeGreaterThan(29); expect(stop + p.endFront!).toBeLessThan(35);
  expect([b.mode, b.grounded, b.vx]).toEqual([MODE_SWIM, false, 0]);
  swim(30, -127, 0); expect(b.x).toBe(stop);
  swim(120, 127, 0, 0, 49152); expect(b.x).toBeLessThan(stop - 1);
});


function launchPool(depth = 8) {
  const w = flatWorld(), kind = w.kind(shark), p = w.reg.tamedMove[kind]!, b = new Body();
  w.hf.seaLevel = 12;
  Object.assign(b, { kind, x: 64, z: 64, y: 12 - depth, mode: MODE_SWIM, stamina: 280000, staminaMax: 280 });
  const tick = (pitch: number, buttons: number, yaw = 0) => stepBody(w, b, 0, 0, yaw, pitch, buttons, p, TICK_DT);
  return { b, w, p, tick };
}

test("a faster ascent buys a higher arc and charges the launch once", () => {
  const fly = (depth: number) => {
    const { b, p, tick } = launchPool(depth);
    let paid = 0, launches = 0, peak = 0;
    for (let i = 0; i < 110; i++) {
      const before = b.stamina;
      tick(10923, launches ? 0 : BTN_ROLL);
      if (stepOut.jumped) {
        launches++;
        paid = b.stamina;
        const takeoff = before - paid - p.breach!.surgeCost;
        expect(takeoff).toBeCloseTo(breachLaunchCost(p.breach!, b.vy), -1);
        if (depth === 8) expect(takeoff).toBe(p.breach!.launchCost);
        else expect(takeoff).toBeLessThan(p.breach!.launchCost / 2);
      }
      if (launches) expect(b.stamina).toBe(paid);
      peak = Math.max(peak, b.y);
      if (stepOut.waterEntrySpeed > 0) break;
    }
    expect(launches).toBe(1);
    expect(b.mode).toBe(MODE_SWIM);
    expect(b.regenWait).toBe(p.breach!.regenTicks);
    for (let i = 0; i < p.breach!.regenTicks; i++) tick(0, 0);
    expect(b.stamina).toBe(paid);
    tick(0, 0);
    expect(b.stamina).toBe(paid + p.staminaRegen);
    return peak;
  };
  expect(fly(8)).toBeGreaterThan(fly(3) + 2);
});

test("a hard pull-up carries the last swimming pitch through takeoff", () => {
  const { b, tick } = launchPool(4), up = Math.round(80 * 65536 / 360);
  for (let i = 0; i < 30; i++) tick(0, BTN_ROLL);
  for (let i = 0; i < 40; i++) {
    const previous = b.tilt;
    tick(up, BTN_ROLL);
    if (stepOut.jumped) {
      expect(previous * 360 / 65536).toBeGreaterThan(50);
      expect(b.tilt * 360 / 65536).toBeLessThan(65);
      expect(b.tilt - previous).toBeGreaterThanOrEqual(0);
      expect((b.tilt - previous) * 360 / 65536).toBeLessThan(5);
      return;
    }
  }
  throw new Error("the shark never launched");
});

test("the nose turns in midair and a clean entry keeps more speed", () => {
  const enter = (pitch: number, yaw: number) => {
    const { b, tick } = launchPool();
    for (let i = 0; i < 60 && b.mode === MODE_SWIM; i++) tick(10923, BTN_ROLL);
    const vz = b.vz;
    for (let i = 0; i < 90 && b.mode === MODE_WALK; i++) {
      tick(pitch, 0, yaw);
      if (b.mode === MODE_WALK) expect([b.vx, b.vz]).toEqual([0, vz]);
    }
    expect(b.mode).toBe(MODE_SWIM);
    expect(stepOut.waterEntrySpeed).toBeGreaterThan(10);
    return { speed: b.vz, flop: stepOut.breachFlop, wait: b.rollWait };
  };
  const clean = enter(-10923, 0), flop = enter(0, 16384);
  expect([clean.flop, flop.flop]).toEqual([false, true]);
  expect(clean.speed).toBeGreaterThan(flop.speed * 2);
  expect(flop.wait).toBeGreaterThan(clean.wait);
});

test("a tired mount and a wild shark stay below their float line", () => {
  const { b, w, p } = launchPool(4);
  for (const [params, stamina] of [[p, 29000], [w.reg.move[b.kind]!, 280000]] as const) {
    b.stamina = stamina;
    for (let i = 0; i < 60; i++) {
      stepBody(w, b, 0, 127, 0, 15000, BTN_ROLL, params, TICK_DT);
      expect(b.mode).toBe(MODE_SWIM);
      expect(b.y).toBeLessThanOrEqual(w.hf.seaLevel - p.swimDepth! + .0001);
    }
  }
});

test("a beached shark hops in shallows and floats again in deep water", () => {
  const { b, w, p, tick } = launchPool();
  w.hf.seaLevel = 1;
  b.y = 0; b.mode = MODE_WALK; b.grounded = true;
  const z = b.z;
  tick(0, BTN_JUMP);
  expect(stepOut.jumped).toBe(true);
  expect(b.stamina).toBe(280000 - p.breach!.hopCost);
  for (let i = 0; i < 40; i++) tick(0, 0);
  expect(b.grounded).toBe(true);
  expect(b.mode).toBe(MODE_WALK);
  expect(b.z - z).toBeCloseTo(2.5, 1);
  w.hf.seaLevel = 8;
  tick(0, 0);
  expect(b.mode).toBe(MODE_SWIM);
});

test("a shark a dry shell holds is stranded as ashore, and swims when it floods", () => {
  const { b, w, tick } = launchPool();
  const f = new Fields(2, 2), id = f.add(64, 4, 64, 10, OWNER_WORLD, RULE_ALL, FIELD_DRY, -FIELD_LEAD);
  w.hf.dry = f;
  let t = 0;
  const step = () => { w.hf.dryTick = t++; tick(0, 0); };
  step();
  expect(b.mode).toBe(MODE_WALK);
  for (let i = 0; i < 60; i++) step();
  expect([b.mode, b.grounded, b.y]).toEqual([MODE_WALK, true, 0]);
  f.setState(id, FIELD_DOWN, t);
  for (let i = 0; i < FIELD_LEAD; i++) { step(); expect(b.mode).toBe(MODE_WALK); }
  step();
  expect(b.mode).toBe(MODE_SWIM);
});

artTest("a survivor tames, saddles, dives, bites and dismounts a shark at depth", () => {
  const pack = native("creatures/great_white_shark/great_white_shark.snpk");
  const clips = joinClips([pack.clips, native("humans/human-clips/human-clips.snpk").clips]);
  const h = new Harness({}, 5, 60, { dev: true, clips, rigs: pack.header.rigs, map: writeMap(flatMap(3, { seaLevel: 12 })) });
  try {
    const ada = h.join("ada"), bob = h.join("bob");
    h.run(650); h.say(ada, "enablecheats"); h.say(ada, "setting TamingSpeedMultiplier 100");
    const ents = h.world.ents, e = h.host.spawnCreature(shark, 97, 102, 1), pilot = h.pilots[0]!;
    expect(e).toBeGreaterThanOrEqual(0);
    const rec = h.host.records.byPid.get(ents.pid[e]!)!, owner = h.host.records.byPid.get(h.client(ada)!.pid)!;
    h.host.survival.add(rec, V_TORPOR, rec.vitals!.max[V_TORPOR]! / 1e6 + 1);
    h.run(120);
    expect(rec.out).toBe(true);
    ents.yaw[e] = 0; ents.setPosition(e, 97, 7, 102);
    const me = h.ent(ada);
    ents.setPosition(me, 97, 7, 100); h.world.history.discontinuity(me);
    h.host.survival.add(rec, V_FOOD, -100);
    const interact = () => {
      const dx = ents.x[e]! - ents.x[me]!, dz = ents.z[e]! - ents.z[me]!;
      pilot.yaw = Math.atan2(dx, dz);
      pilot.pitch = Math.atan2(ents.y[e]! + 1.15 - ents.y[me]! - 1.62, Math.hypot(dx, dz));
      h.run(120); pilot.buttons = BTN_USE; h.run(100); pilot.buttons = 0; h.run(220);
    };
    interact();
    const give = (item: string) => {
      const kind = h.reg.index.get(item)!; h.host.items.mint(owner, kind, 1); h.run(160);
      if (!ada.open) { ada.command(CMD_OPEN, w => w.u32(e)); h.run(130); }
      expect(ada.open).not.toBeNull();
      const bag = ada.inventory!, slot = bag.item.indexOf(kind);
      expect(slot).toBeGreaterThanOrEqual(0);
      ada.command(CMD_MOVE, w => (w.bits(BOX_SELF, 1), w.varint(slot), w.bits(BOX_OPEN, 1), w.varint(0), w.u16(0), w.u16(kind)));
      h.run(180); return kind;
    };
    give("core:meat_prime"); h.run(400);
    expect([rec.team, rec.out]).toEqual([owner.team, false]);
    h.host.creatures.mind.stay(e, 0xffffffff);
    const saddle = give("core:saddle_great_white_shark");
    ada.command(CMD_FEED, w => (w.varint(0), w.u16(saddle))); h.run(180);
    ada.command(CMD_CLOSE); h.run(135);
    expect([rec.saddle, ents.gears.get(e)![GEAR_WORN]]).toEqual([saddle, saddle]);
    interact();
    h.run(500); expect(ada.driving).toBe(e);
    pilot.moveZ = 1; pilot.pitch = -.65; h.run(850);
    expect(ents.vy[e]).toBeLessThan(-1); expect(ada.own.vy).toBeCloseTo(ents.vy[e]!, 2);
    pilot.moveZ = 0; pilot.pitch = 0; h.run(600);
    const origin = ents.y[e]!, air = h.host.survival.value(owner, V_OXYGEN);
    h.run(1200);
    expect(h.host.survival.value(owner, V_OXYGEN)).toBeLessThan(air - 1);
    expect(h.host.survival.value(rec, V_OXYGEN)).toBeCloseTo(rec.vitals!.max[V_OXYGEN]! / 1e6, 3);
    const target = h.ent(bob), victim = h.host.records.byPid.get(ents.pid[target]!)!;
    const heading = ents.yaw[e]! * Math.PI / 32768;
    const before = h.host.survival.value(victim, V_HEALTH);
    ents.setPosition(target, ents.x[e]! + 2.52 * Math.sin(heading), origin - .4, ents.z[e]! + 2.52 * Math.cos(heading));
    h.world.history.discontinuity(target); h.run(160);
    pilot.buttons = BTN_PRIMARY; h.run(220); pilot.buttons = 0;
    expect(ents.act[e]).toBe(ACT_SWING);
    const sample = new AnimState(); sample.unpack(ents.anim[e]!, ents.cue[e]!); expect(sample.mode).toBe(MODE_SWIM);
    const remote = new RemoteSample(); bob.sampleRemote(remote);
    const seen = remote.id.subarray(0, remote.count).indexOf(e); expect(seen).toBeGreaterThanOrEqual(0);
    expect(remote.gear[seen * GEAR_COUNT + GEAR_WORN]).toBe(saddle);
    h.run(1000); expect(h.host.survival.value(victim, V_HEALTH)).toBeLessThan(before - 5);
    h.run(250); pilot.buttons = BTN_USE; h.run(100); pilot.buttons = 0; h.run(450);
    expect(ada.driving).toBe(-1); expect(ents.seat[me]).toBe(0);
    expect(ents.y[me]).toBeCloseTo(origin, 1); expect(ents.mode[me]).toBe(MODE_SWIM);
    expect(ents.flags[e]! & F_GROUNDED).toBe(0);
  } finally { h.host.shutdown(); }
});


type Lod = ReturnType<typeof unpackMeshes>[number]["lods"][number];

function skinned(lod: Lod, rows: Float32Array): number[][] {
  return Array.from({ length: lod.positions.length / 3 }, (_, i) => {
    const at = lod.bones![i]! * 12, x = lod.positions[i * 3]!, y = lod.positions[i * 3 + 1]!, z = lod.positions[i * 3 + 2]!;
    return [0, 4, 8].map(n => rows[at + n]! * x + rows[at + n + 1]! * y + rows[at + n + 2]! * z + rows[at + n + 3]!);
  });
}

function surfaceHeight(lod: Lod, x: number, z: number, ceiling = Infinity, underside?: Float32Array): number {
  let surface = underside ? Infinity : -Infinity;
  const v = underside ?? lod.positions;
  for (let t = 0; t < lod.indices.length; t += 3) {
    const a = lod.indices[t]! * 3, b = lod.indices[t + 1]! * 3, c = lod.indices[t + 2]! * 3;
    const bx = v[b]! - v[a]!, bz = v[b + 2]! - v[a + 2]!, cx = v[c]! - v[a]!, cz = v[c + 2]! - v[a + 2]!;
    const determinant = bx * cz - bz * cx;
    if (Math.abs(determinant) < 1e-10) continue;
    const u = ((x - v[a]!) * cz - (z - v[a + 2]!) * cx) / determinant;
    const w = (bx * (z - v[a + 2]!) - bz * (x - v[a]!)) / determinant;
    if (u < 0 || w < 0 || u + w > 1) continue;
    const height = v[a + 1]! + u * (v[b + 1]! - v[a + 1]!) + w * (v[c + 1]! - v[a + 1]!);
    if (height < ceiling) surface = underside ? Math.min(surface, height) : Math.max(surface, height);
  }
  return surface;
}

function checkSharkFit(item: string, clip: string) {
  const pack = native("creatures/great_white_shark/great_white_shark.snpk"), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const reg = coreRegistry(), seat = reg.saddleSeats[reg.index.get(item)!]![0]!;
  expect(seat.rider?.posture).toBe("tuck");
  sampleClip(rig.clips.get(clip)!, 10, rig.a); solve(rig, rig.a, rig.solved);
  const targets = new Float64Array(RIDER_TARGET_FLOATS);
  expect(riderTargets(rig, rig.solved, seat, targets)).toBe(true);
  expect(targets[0]).toBe(RIDER_HANDS | RIDER_KNEES | RIDER_FEET | RIDER_SOLES | RIDER_GRIPS);
  const anim = new HumanAnim(NO_CLIPS), state = new AnimState(), look = defaultLook();
  const humans = native("humans/human-bodies/human-bodies.snpk"), meshes = unpackMeshes(humans);
  const gear = unpackMeshes(pack).find(m => m.id === item + "/worn")!.lods[0]!;
  const seatSocket = rig.sockets.get("seat")!, s = seatSocket.bone * 3;
  const origin = [rig.rest[s]! + seatSocket.x, rig.rest[s + 1]! + seatSocket.y - SEAT_DROP, rig.rest[s + 2]! + seatSocket.z];
  for (const side of [0, 1]) {
    const i = side * 3, bar = seat.rider!.grips!;
    const cx = targets[1 + i]! + origin[0]!, cy = targets[2 + i]! + origin[1]!, cz = targets[3 + i]! + origin[2]!;
    const ring: number[] = [];
    for (let v = 0; v < gear.positions.length; v += 3) {
      const x = gear.positions[v]!, y = gear.positions[v + 1]! - cy, z = gear.positions[v + 2]!;
      if (y < bar.span[0] || y > bar.span[1]) continue;
      const radius = Math.hypot(x - cx, z - cz);
      if (radius < .04) ring.push(radius);
    }
    expect(Math.min(...ring)).toBeCloseTo(bar.radius, 3);
    expect(Math.max(...ring)).toBeCloseTo(bar.radius, 3);
  }
  for (const body of humans.header.rigs) {
    look[LOOK_SEX] = body.id === "human_f" ? 1 : 0;
    const rest = Float32Array.from(body.rest), scales = new Float32Array(HUMAN_BONES * 3);
    lookScales(look, scales, rest);
    for (const outfit of ["", "armor/hide/"]) {
      const prefix = `core:${body.id}/${outfit}`;
      const glove = body.grips!.find(g => g.mesh === prefix + "hands")!, feet = body.soles!.find(s => s.mesh === prefix + "feet")!;
      const bars = seat.rider!.grips!;
      const grips = new RiderGrips().update(glove, look, bars.radius, bars.span[0], bars.span[1], 0, bars.forearmAlignment);
      const soles = new RiderSoles().update(feet.points, rest, look);
      expect(grips).not.toBeNull(); expect(soles).not.toBeNull();
      const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
      occupantPose(anim, state, 0, pose, undefined, null, 0, 0, true, seat.rider?.posture);
      solve(HUMAN, pose, solved, rest, scales);
      expect(fitRiderControls(pose, solved, rest, scales, targets, true, undefined, soles, grips)).toBeLessThan(.001);
      const p = solved.pos, dy = p[B_NECK*3+1]! - p[B_HIPS*3+1]!, dz = p[B_NECK*3+2]! - p[B_HIPS*3+2]!;
      const lean = Math.atan2(dz, dy) * 180 / Math.PI;
      expect(lean).toBeGreaterThan(55);
      expect(lean).toBeLessThan(70);
      expect(p[B_HAND_L*3+2]! - p[B_HIPS*3+2]!).toBeGreaterThan(.65);
      expect(p[B_FOOT_L*3+2]! - p[B_HIPS*3+2]!).toBeLessThan(-.40);
      expect(Math.abs(solved.rot[B_HEAD*4]!)).toBeLessThan(.08);
      const rows = new Float32Array(HUMAN_BONES * 12); writeBones(rows, 0, solved, rest, scales, 0, 0, 0, 0);
      const torso = meshes.find(m => m.id === `core:${body.id}/torso`)!.lods[0]!;
      const skin = Float32Array.from(skinned(torso, rows).flatMap(p => p.map((v, axis) => v + origin[axis]!)));
      const sternum = surfaceHeight(torso, 0, 1.30, Infinity, skin);
      const cushion = surfaceHeight(gear, 0, 1.30);
      expect(Math.abs(sternum - cushion)).toBeLessThan(.018);
      const shoes = skinned(meshes.find(m => m.id === feet.mesh)!.lods[0]!, rows);
      const hands = skinned(meshes.find(m => m.id === glove.mesh)!.lods[0]!, rows);
      for (const side of [0, 1]) {
        const i = side * 3;
        const sole = shoes.filter(p => side ? p[0]! < 0 : p[0]! > 0).reduce((a, b) => a[1]! < b[1]! ? a : b);
        const x = sole[0]! + origin[0]!, y = sole[1]! + origin[1]!, z = sole[2]! + origin[2]!;
        const verticalGap = y - surfaceHeight(gear, x, z, y + .015);
        expect(Math.abs(verticalGap)).toBeLessThan(.001);
        const palm = hands.filter(p => p[1]! >= targets[i + 2]! + bars.span[0] && p[1]! <= targets[i + 2]! + bars.span[1]);
        const clearance = Math.min(...palm.map(p => Math.hypot(p[0]! - targets[i + 1]!, p[2]! - targets[i + 3]!) - bars.radius));
        expect(Math.abs(clearance)).toBeLessThan(.001);
      }
    }
  }
}

artTest("bare and booted riders grasp the marine saddle and plant both feet aft", () => {
  checkSharkFit("core:saddle_great_white_shark", "swim");
});

artTest("bare and booted riders stay folded against the Tek saddle through a turn", () => {
  checkSharkFit("core:saddle_great_white_shark_tek", "swim_turn");
});

artTest("the camera and hit pose keep the tucked head above the bars in a bank", () => {
  const pack = native("creatures/great_white_shark/great_white_shark.snpk"), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const reg = coreRegistry(), seat = reg.saddleSeats[reg.index.get("core:saddle_great_white_shark")!]![0]!;
  sampleClip(rig.clips.get("swim_turn")!, 19, rig.a); solve(rig, rig.a, rig.solved);
  const targets = new Float64Array(RIDER_TARGET_FLOATS);
  expect(riderTargets(rig, rig.solved, seat, targets)).toBe(true);
  const frame = new Float64Array(12), state = new AnimState(), anim = new HumanAnim(NO_CLIPS);
  seatFrame(rig.solved, rig.sockets.get("seat")!, 0, -3, 0, .7, frame);
  const survivor = new OccupantBody(), eye = new Float64Array(3), hitEye = new Float64Array(3);
  survivor.saddle(anim, state, 19, frame, seat, .7, HUMAN.rest);
  survivor.eye(eye);
  survivor.saddle(anim, state, 19, frame, seat, .7, HUMAN.rest, targets);
  survivor.eye(hitEye);
  for (let axis = 0; axis < 3; axis++) expect(hitEye[axis]).toBeCloseTo(eye[axis]!, 6);
  const local = new Float64Array(3);
  boneToModel(survivor.solved, SOCKET_EYE.bone, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z, local);
  expect(local[1]! - targets[2]!).toBeGreaterThan(.27);
  expect(local[2]! - targets[3]!).toBeGreaterThan(-.17);
  expect(local[2]! - targets[3]!).toBeLessThan(.05);
});
