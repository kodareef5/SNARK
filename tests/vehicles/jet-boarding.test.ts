// The jet as a vehicle one boards: its pilot's door is beside the cockpit ahead of the wing, it may not be left in the
// air, a parked one sleeps once its engine has wound down, and what it is comes back from a save.

import { expect, test } from "bun:test";
import { restoreVehicle, startVehicle, VEHICLE_COMPONENT } from "../../server/vehicles/save.ts";
import { JET_VEHICLE } from "../../content/vehicles/jet.ts";
import { Body as SimBody, BTN_CROUCH, BTN_JUMP, BTN_MOD, BTN_USE } from "../../shared/sim/character.ts";
import { familyOf } from "../../shared/sim/families.ts";
import { afterburnerRatio, jetNozzleAt, jetSpoolAt } from "../../shared/sim/jet.ts";
import { JET_SPEED_CAP } from "../../shared/sim/vehicle.ts";
import { vehicleStep } from "../../shared/sim/vehicle-body.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { camp, drive, pilot, pond, pos, press, restart, survivor, until, vehicle } from "../kit/kit.ts";

const def = JET_VEHICLE;

test("the pilot's door is beside the cockpit ahead of the wing, clear of the jet", () => {
  const { h, ada, at } = camp();
  const jet = vehicle(h, ada, "jet", { at: { x: at.x, z: at.z + 30 }, yaw: 0 });
  const door = [0, 0, 0], ents = h.world.ents, seat = def.seats[0]!;
  h.host.urban.door(jet.e, seat, .4, door);
  // Beside the fuselage at the seat, not out past the wing tip.
  expect(Math.abs(door[0]! - ents.x[jet.e]!)).toBeCloseTo(Math.abs(seat.entry[0]), 3);
  expect(door[2]! - ents.z[jet.e]!).toBeCloseTo(seat.entry[2], 3);
  expect(Math.abs(seat.entry[0])).toBeLessThan(def.spec.halfWidth / 2);
  const v = ents.vrow[jet.e]!;
  const frame = { x: ents.x[jet.e]!, y: ents.y[jet.e]!, z: ents.z[jet.e]!, yaw: ents.vehicleYaw[v]!, pitch: 0, roll: 0, qx: ents.vehicleQx[v]!, qy: ents.vehicleQy[v]!, qz: ents.vehicleQz[v]!, qw: ents.vehicleQw[v]! };
  expect(familyOf(def)!.meetsCapsule(def, frame, door[0]!, ents.y[jet.e]!, door[2]!, .4, 1.8)).toBeNull();
  // Under the wing the jet is in the way of a body standing there.
  expect(familyOf(def)!.meetsCapsule(def, frame, ents.x[jet.e]! + 3, ents.y[jet.e]! + 1.2, ents.z[jet.e]! - 3, .4, 1.8)).not.toBeNull();
  drive(h, ada, jet.e);
  expect(ada.driving).toBe(jet.e);
});

test("a jet in the air keeps its pilot; on the ground it lets them out", () => {
  const { h, ada, at } = camp();
  const jet = vehicle(h, ada, "jet", { at: { x: at.x, z: at.z + 30 }, yaw: 0, drive: true });
  const ents = h.world.ents, p = pilot(h, ada);
  const health = h.host.survival.value(jet.rec, V_HEALTH);
  p.buttons = BTN_MOD | BTN_JUMP;
  h.run(6000);
  expect(ents.y[jet.e]! - h.world.hf.heightAt(ents.x[jet.e]!, ents.z[jet.e]!)).toBeGreaterThan(10);
  expect(ents.flags[jet.e]! & F_GROUNDED).toBe(0);
  p.buttons = BTN_MOD;
  press(h, ada, BTN_USE);
  h.run(1500);
  expect(ada.driving).toBe(jet.e);
  p.buttons = BTN_MOD | BTN_CROUCH;
  expect(until(h, () => (ents.flags[jet.e]! & F_GROUNDED) !== 0, 30)).toBe(true);
  p.buttons = BTN_MOD;
  h.run(500);
  press(h, ada, BTN_USE);
  expect(until(h, () => ada.driving === -1, 5)).toBe(true);
  expect(h.host.survival.value(jet.rec, V_HEALTH)).toBe(health);
  // Out by the cockpit's door, not round the wing.
  const me = pos(h, ada), door = [0, 0, 0];
  h.host.urban.door(jet.e, def.seats[0]!, .4, door);
  expect(Math.hypot(me.x - door[0]!, me.z - door[2]!)).toBeLessThan(1.5);
});

test("a wing clipping a low roof releases the pilot and leaves one resting wreck", () => {
  const { h, ada, at } = camp({ rules: { JetHealth: 100000 } });
  try {
    const jet = vehicle(h, ada, "jet", { at: { x: at.x, z: at.z + 30 }, yaw: 0, drive: true });
    const ents = h.world.ents, e = jet.e, v = ents.vrow[e]!, x = ents.x[e]!, z = ents.z[e]!;
    const tile = h.reg.index.get("core:ceiling")!, roof: number[] = [];
    for (let dz = -6; dz <= 12; dz += 3) roof.push(h.world.structs.add(tile, x + 4.5, 6, z + dz, 0, 0, 1000));
    // The fuselage clears the edge as the wing descends onto it.
    ents.setPosition(e, x, 4.65, z);
    ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
    ents.vz[e] = 75; ents.vy[e] = -3;
    ents.vehicleGear[v] = 0; ents.vehicleRotorPhase[v] = 0;
    h.world.history.discontinuity(e);
    expect(until(h, () => !h.host.records.entOf.has(jet.rec.pid), .5)).toBe(true);
    expect(until(h, () => ada.driving === -1, 1)).toBe(true);
    expect(ents.seat[h.ent(ada)]).toBe(0);
    const wrecks = () => [...h.host.corpses.bodies.values()].filter(b => b.kind === jet.rec.kind);
    expect(wrecks()).toHaveLength(1);
    const wreck = wrecks()[0]!;
    expect(wreck.wreck).not.toBeNull();
    expect(until(h, () => !wreck.drop, 6)).toBe(true);
    const rest = [wreck.x, wreck.y, wreck.z];
    h.run(1000);
    expect(wrecks()).toHaveLength(1);
    expect([wreck.x, wreck.y, wreck.z, wreck.drop]).toEqual([...rest, null]);
    for (const ref of roof) h.world.structs.remove(ref);
    expect(until(h, () => wreck.y < 1 && !wreck.drop, 6)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a slow taxi bump stops the jet with its hull and pilot intact", () => {
  const { h, ada, at } = camp();
  try {
    const jet = vehicle(h, ada, "jet", { at: { x: at.x, z: at.z + 30 }, yaw: 0, drive: true });
    const ents = h.world.ents, e = jet.e, health = h.host.survival.value(jet.rec, V_HEALTH);
    h.world.structs.add(h.reg.index.get("core:wall")!, ents.x[e]!, 1.5, ents.z[e]! + 6.2, 0, 0, 1000);
    let met = false;
    h.server.players.onVehicleStep.on(body => { if (body === e && vehicleStep.blocked) met = true; });
    ents.vz[e] = 4;
    h.run(700);
    expect(met).toBe(true);
    expect([ada.driving, h.host.survival.value(jet.rec, V_HEALTH)]).toEqual([e, health]);
    expect(Math.abs(ents.vz[e]!)).toBeLessThan(.1);
  } finally { h.host.shutdown(); }
});

test("a jet striking another aircraft at flight speed wrecks and releases its pilot", () => {
  const { h, ada, at } = camp({ rules: { JetHealth: 100000 } });
  try {
    const jet = vehicle(h, ada, "jet", { at: { x: at.x, z: at.z + 30 }, yaw: 0, drive: true });
    const ents = h.world.ents, e = jet.e, v = ents.vrow[e]!, x = ents.x[e]!, z = ents.z[e]!;
    expect(h.host.spawnVehicle("core:helicopter", x, z + 20, 0, 0)).toBeGreaterThanOrEqual(0);
    ents.setPosition(e, x, 1.8, z);
    ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
    ents.vehicleGear[v] = 0; ents.vehicleRotorPhase[v] = 0;
    ents.vz[e] = 75;
    h.world.history.discontinuity(e);
    expect(until(h, () => !h.host.records.entOf.has(jet.rec.pid), .5)).toBe(true);
    expect(until(h, () => ada.driving === -1, 1)).toBe(true);
  } finally { h.host.shutdown(); }
});

for (const [name, gear] of [
  ["a jet with folded wheels clears a parked car", 0],
  ["a jet with deployed wheels wrecks on the same car roof", 1],
] as const) test(name, () => {
  const { h, ada, at } = camp();
  try {
    const jet = vehicle(h, ada, "jet", { at: { x: at.x, z: at.z + 30 }, yaw: 0, drive: true });
    const p = pilot(h, ada);
    p.pitch = p.yaw = 0;
    h.run(300);
    const ents = h.world.ents, e = jet.e, v = ents.vrow[e]!, x = ents.x[e]!, z = ents.z[e]!;
    expect(h.host.spawnVehicle("core:compact", x, z + 12, 0, 0)).toBeGreaterThanOrEqual(0);
    ents.setPosition(e, x, 1.3, z);
    ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
    ents.vehicleRotorPhase[v] = 0; ents.vehicleGear[v] = gear; ents.vz[e] = 65;
    h.world.history.discontinuity(e);
    h.run(400);
    expect(h.host.records.entOf.has(jet.rec.pid)).toBe(gear === 0);
    if (gear === 0) {
      expect(ada.driving).toBe(e);
      expect(ents.z[e]! - z).toBeGreaterThan(24);
    } else expect(until(h, () => ada.driving === -1, 1)).toBe(true);
  } finally { h.host.shutdown(); }
});

for (const [name, z, y, vz, vy, gear, crash] of [
  ["a firm wheel landing preserves full hull health", -30, 1.18, 30, -6.4, 1, false],
  ["the wheels collapse in a steep plunge onto land", -30, 2, 30, -24, 1, true],
  ["a fast jet wrecks on entering the water", 30, .2, 80, -12, 0, true],
] as const) test(name, () => {
  const { h, ada, at } = camp({ place: pond(), rules: { JetHealth: 100000 } });
  try {
    const jet = vehicle(h, ada, "jet", { at: { x: at.x, z: at.z - 30 }, yaw: 0, drive: true });
    const ents = h.world.ents, e = jet.e, v = ents.vrow[e]!;
    ents.setPosition(e, at.x, y, at.z + z);
    ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
    ents.vehicleRotorPhase[v] = 0;
    ents.vehicleGear[v] = gear;
    ents.vy[e] = vy;
    ents.vz[e] = vz;
    h.world.history.discontinuity(e);
    h.run(200);
    if (crash) {
      expect(h.host.records.entOf.has(jet.rec.pid)).toBe(false);
      expect(until(h, () => ada.driving === -1, 1)).toBe(true);
    } else {
      expect(h.host.survival.value(jet.rec, V_HEALTH)).toBe(100000);
      expect([ents.flags[e]! & F_GROUNDED, ada.driving]).toEqual([F_GROUNDED, e]);
    }
  } finally { h.host.shutdown(); }
});

test("a parked jet does not rest until its engine has wound down, then rests", () => {
  const { h, ada, at } = camp();
  const jet = vehicle(h, ada, "jet", { at: { x: at.x, z: at.z + 30 }, yaw: 0, drive: true });
  const ents = h.world.ents, v = ents.vrow[jet.e]!, p = pilot(h, ada);
  p.moveZ = 1;
  h.run(2000);
  p.moveZ = 0;
  p.buttons = BTN_JUMP;
  h.run(1000);
  expect(jetSpoolAt(ents, v)).toBeGreaterThan(.1);
  p.buttons = 0;
  press(h, ada, BTN_USE);
  expect(until(h, () => ada.driving === -1, 5)).toBe(true);
  expect(h.host.urban.resting(jet.e)).toBe(false);
  expect(until(h, () => jetSpoolAt(ents, v) === 0 && ents.vehicleEngineOn[v] === 0, 10)).toBe(true);
  expect(until(h, () => h.host.urban.resting(jet.e), 10)).toBe(true);
});

test("a parked jet comes back from a save with its wheels, nozzle and fuel as they were", () => {
  const { h, ada, at } = camp({ save: true });
  const jet = vehicle(h, ada, "jet", { at: { x: at.x, z: at.z + 30 }, yaw: .5 });
  const ents = h.world.ents, v = ents.vrow[jet.e]!;
  const saved = jet.rec.extra.get(VEHICLE_COMPONENT)!;
  expect([saved[0], saved.length]).toEqual([10, 119]);
  const was = { gear: ents.vehicleGear[v], nozzle: jetNozzleAt(ents, v), fuel: ents.fuel[v], x: ents.x[jet.e] };
  const yaw = ents.vehicleYaw[v]!, y = ents.y[jet.e]!;
  expect([was.gear, was.nozzle]).toEqual([1, 1]);
  ada.close();
  h.run(500);
  const next = restart(h);
  survivor(next, "ada");
  const e = next.host.records.entOf.get(jet.rec.pid)!, n = next.world.ents, w = n.vrow[e]!;
  expect({ gear: n.vehicleGear[w], nozzle: jetNozzleAt(n, w), fuel: n.fuel[w], x: n.x[e] }).toEqual(was);
  expect(n.vehicleYaw[w]!).toBeCloseTo(yaw, 4);
  expect(n.y[e]!).toBeCloseTo(y, 3);
  expect(n.flags[e]! & F_GROUNDED).not.toBe(0);
});

test("a saved jet is read back within its limits: speed, wheels, spool and nozzle", () => {
  const b = new SimBody();
  b.yaw = 0;
  startVehicle(b, def);
  expect([b.vehicleGear, b.vehicleRotorPhase, b.grounded]).toEqual([1, 1, true]);
  const rec = { pid: 7, extra: new Map<number, Uint8Array>() };
  b.vx = 400; b.vy = -400; b.vehicleGear = 6; b.vehicleRotorRpm = 9; b.vehicleRotorPhase = 3; b.vehicleCollective = 2;
  const bytes = new Uint8Array(119), view = new DataView(bytes.buffer);
  // Written by hand in the version 10 layout: the base fields, then the rotor fields.
  const base = ["vehicleYaw", "vehiclePitch", "vehicleRoll", "steering", "wheelAngle", "fuel", "vehicleYawRate", "vehiclePitchRate", "vehicleRollRate", "vehicleGroundPitch", "vehicleGroundRoll", "vehicleRideOffset", "vehicleRideVelocity", "vx", "vy", "vz", "vehicleGear", "vehicleRpm", "vehicleShiftTime", "vehiclePayloadMass"] as const;
  const rotor = ["vehicleRotorRpm", "vehicleRotorPhase", "vehicleEngineCondition", "vehicleRotorCondition", "vehicleQx", "vehicleQy", "vehicleQz", "vehicleQw", "vehicleCollective"] as const;
  bytes[0] = 10;
  base.forEach((f, i) => view.setFloat32(1 + i * 4, b[f], true));
  bytes[81] = 1;
  rotor.forEach((f, i) => view.setFloat32(82 + i * 4, b[f], true));
  const back = new SimBody();
  restoreVehicle(back, rec.pid, bytes, def);
  expect([back.vx, back.vy, back.vehicleGear, back.vehicleRotorRpm, back.vehicleRotorPhase, back.vehicleCollective, back.steering])
    .toEqual([JET_SPEED_CAP, -JET_SPEED_CAP, 1, Math.fround(afterburnerRatio(def.spec)), 1, 1, 0]);
  expect(() => restoreVehicle(back, rec.pid, bytes.subarray(0, 90), def)).toThrow("version 10");
});
