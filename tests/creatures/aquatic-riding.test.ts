import { expect, test } from "bun:test";
import { RemoteSample } from "../../client/core/session.ts";
import { readFileSync } from "node:fs";
import { joinClips, Pose, sampleClip } from "../../shared/anim/clip.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { defaultLook, LOOK_SEX, lookScales } from "../../shared/anim/look.ts";
import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { fitRiderControls, RIDER_FEET, RIDER_GRIPS, RIDER_HANDS, RIDER_KNEES, RIDER_SOLES, RIDER_TARGET_FLOATS } from "../../shared/anim/rider-controls.ts";
import { RiderGrips } from "../../shared/anim/rider-grips.ts";
import { RiderSoles } from "../../shared/anim/rider-soles.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { SEAT_DROP, riderTargets } from "../../shared/anim/seat.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, CMD_CLOSE, CMD_FEED, CMD_MOVE, CMD_OPEN } from "../../shared/net/protocol.ts";
import { BTN_JUMP, BTN_PRIMARY, BTN_SPRINT, BTN_USE, Body, MODE_SWIM, aquaticFloor, stepBody } from "../../shared/sim/character.ts";
import { F_GROUNDED, GEAR_COUNT, GEAR_WORN } from "../../shared/sim/entities.ts";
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

function treadBelow(lod: Lod, x: number, y: number, z: number): number {
  let tread = -Infinity;
  const v = lod.positions;
  for (let t = 0; t < lod.indices.length; t += 3) {
    const a = lod.indices[t]! * 3, b = lod.indices[t + 1]! * 3, c = lod.indices[t + 2]! * 3;
    const bx = v[b]! - v[a]!, bz = v[b + 2]! - v[a + 2]!, cx = v[c]! - v[a]!, cz = v[c + 2]! - v[a + 2]!;
    const determinant = bx * cz - bz * cx;
    if (Math.abs(determinant) < 1e-10) continue;
    const u = ((x - v[a]!) * cz - (z - v[a + 2]!) * cx) / determinant;
    const w = (bx * (z - v[a + 2]!) - bz * (x - v[a]!)) / determinant;
    if (u < 0 || w < 0 || u + w > 1) continue;
    const height = v[a + 1]! + u * (v[b + 1]! - v[a + 1]!) + w * (v[c + 1]! - v[a + 1]!);
    if (height < y + .015) tread = Math.max(tread, height);
  }
  return tread;
}

artTest("native hands grasp the shark bars and bare feet and boots touch the footboards", () => {
  const pack = native("creatures/great_white_shark/great_white_shark.snpk"), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const reg = coreRegistry(), seat = reg.saddleSeats[reg.index.get("core:saddle_great_white_shark")!]![0]!;
  expect(pack.meshIndex.has("core:saddle_great_white_shark/worn")).toBe(true);
  sampleClip(rig.clips.get("swim")!, 10, rig.a); solve(rig, rig.a, rig.solved);
  const targets = new Float64Array(RIDER_TARGET_FLOATS);
  expect(riderTargets(rig, rig.solved, seat, targets)).toBe(true);
  expect(targets[0]).toBe(RIDER_HANDS | RIDER_KNEES | RIDER_FEET | RIDER_SOLES | RIDER_GRIPS);
  const motion = createMountMotion(), look = defaultLook();
  const humans = native("humans/human-bodies/human-bodies.snpk"), meshes = unpackMeshes(humans);
  const gear = unpackMeshes(pack).find(m => m.id === "core:saddle_great_white_shark/worn")!.lods[0]!;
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
      mountPose(motion, { role: "ride", tick: 0, startTick: 0, durationTicks: 1 }, pose);
      solve(HUMAN, pose, solved, rest, scales);
      expect(fitRiderControls(pose, solved, rest, scales, targets, true, undefined, soles, grips)).toBeLessThan(.001);
      const rows = new Float32Array(HUMAN_BONES * 12); writeBones(rows, 0, solved, rest, scales, 0, 0, 0, 0);
      const shoes = skinned(meshes.find(m => m.id === feet.mesh)!.lods[0]!, rows);
      const hands = skinned(meshes.find(m => m.id === glove.mesh)!.lods[0]!, rows);
      for (const side of [0, 1]) {
        const i = side * 3;
        const sole = shoes.filter(p => side ? p[0]! < 0 : p[0]! > 0).reduce((a, b) => a[1]! < b[1]! ? a : b);
        const x = sole[0]! + origin[0]!, y = sole[1]! + origin[1]!, z = sole[2]! + origin[2]!;
        const verticalGap = y - treadBelow(gear, x, y, z);
        expect(Math.abs(verticalGap)).toBeLessThan(.001);
        const palm = hands.filter(p => p[1]! >= targets[i + 2]! + bars.span[0] && p[1]! <= targets[i + 2]! + bars.span[1]);
        const clearance = Math.min(...palm.map(p => Math.hypot(p[0]! - targets[i + 1]!, p[2]! - targets[i + 3]!) - bars.radius));
        expect(Math.abs(clearance)).toBeLessThan(.001);
      }
    }
  }
});
