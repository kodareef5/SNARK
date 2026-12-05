import { expect, test } from "bun:test";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { BTN_JUMP, BTN_USE } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { Harness } from "../fixtures/net.ts";
import { DRIVE_CODE, VEHICLES, waitForVehicles } from "../../client/core/vehicle-load.ts";

test("damage changes mechanical condition once; health regeneration does not invalidate driving prediction", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [] });
  try {
    const s = h.join("damaged-driver"), pilot = h.pilots[0]!;
    h.run(1500);
    const spawn = h.world.spawn, car = h.host.spawnVehicle("core:compact", spawn.x + 1.6, spawn.z - .12, 0, Math.PI);
    h.host.urban.mount(h.client(s)!, car); h.run(800);
    expect(s.driving).toBe(car);
    const ents = h.world.ents, record = h.host.records.byPid.get(ents.pid[car]!)!, v = ents.vrow[car]!;
    h.host.survival.hurt(record, 200, 0);
    h.run(500); // The one authoritative damage change has arrived before measuring continued prediction.
    const hull = ents.vehicleHullCondition[v]!, health = h.host.survival.value(record, V_HEALTH);
    expect(hull).toBeLessThan(.8);
    const corrections = s.stats.corrections, states = s.stats.stateCorrections, start = s.simTick;
    s.prediction.enabled = true;
    h.run(5000, () => {
      const age = s.simTick - start;
      pilot.moveZ = age < 120 ? 1 : 0;
      pilot.moveX = age >= 40 && age < 70 ? 1 : 0;
      pilot.buttons = age >= 100 ? BTN_JUMP : 0;
    });
    expect(h.host.survival.value(record, V_HEALTH)).toBeGreaterThan(health);
    expect(ents.vehicleHullCondition[v]).toBe(hull);
    expect(s.stats.corrections).toBe(corrections); expect(s.stats.stateCorrections).toBe(states);
    expect(s.prediction.differences).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("a long frame samples its newest tick alone, which carries a short tap seen before it, and sends none of the ticks it held", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [] });
  try {
    const s = h.join("catch-up", {}, { manual: true });
    h.run(500, now => s.update(now, 0, 0, 0, 0, 0));
    const before = s.simTick;
    s.update(h.now + 1, 0, 0, 0, 0, BTN_USE);
    expect(s.simTick).toBe(before);
    s.update(h.now + 201, 0, 1, 0, 0, 0);
    expect(s.simTick - before).toBeGreaterThan(4);
    h.net.advance(h.now + 1);
    // The frame's ticks before its newest were never sampled: the server holds the input before them, as the page did.
    const accepted = h.client(s)!.inputs;
    for (let tick = before + 1; tick < s.simTick; tick++) expect(accepted.has(tick)).toBe(false);
    expect(accepted.buttons[s.simTick & accepted.mask]! & BTN_USE).toBe(BTN_USE);
    const last = s.simTick;
    // A clock jump past what one update steps is held the same way. Never label an input not sampled as sampled.
    s.tickClock += 20;
    s.update(h.now + 217, 0, 1, 0, 0, 0);
    h.net.advance(h.now + 2);
    expect(s.simTick).toBeGreaterThan(last + 8);
    expect(h.client(s)!.newestInput).toBe(s.simTick);
    for (let tick = last + 1; tick < s.simTick; tick++) expect(h.client(s)!.inputs.has(tick)).toBe(false);
  } finally { h.host.shutdown(); }
});

for (const fps of [60, 20]) test(`real vehicle prediction agrees through accelerate, steer and brake at ${fps} fps`, () => {
  const h = new Harness({}, 1, fps, { dev: true, clips: NO_CLIPS, rigs: [] });
  try {
    const s = h.join("driver"), pilot = h.pilots[0]!;
    h.run(1500);
    const spawn = h.world.spawn, car = h.host.spawnVehicle("core:compact", spawn.x + 1.6, spawn.z - .12, 0, Math.PI);
    h.host.urban.mount(h.client(s)!, car); h.run(800);
    expect(s.driving).toBe(car);
    const corrections = s.stats.corrections, stateCorrections = s.stats.stateCorrections, start = s.simTick;
    s.prediction.enabled = true;
    h.run(5000, () => {
      const age = s.simTick - start;
      pilot.moveZ = age < 120 ? 1 : 0;
      pilot.moveX = age >= 40 && age < 70 ? 1 : 0;
      pilot.buttons = age >= 100 ? BTN_JUMP : 0;
    });
    expect(s.stats.corrections).toBe(corrections);
    expect(s.stats.stateCorrections).toBe(stateCorrections);
    expect(s.prediction.differences).toEqual([]);
    expect(s.own.fuel).toBeLessThan(h.reg.vehicle[s.own.kind]!.spec.fuelCapacity);
  } finally { h.host.shutdown(); }
});

test("an authoritative snapshot ahead of a stalled client advances the body's tick before prediction resumes", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [] });
  try {
    const s = h.join("brief-stall", {}, { manual: true });
    let throttle = 0;
    const update = (now: number) => s.update(now, 0, throttle, 0, 0, 0);
    h.run(1500, update);
    const spawn = h.world.spawn, car = h.host.spawnVehicle("core:compact", spawn.x + 1.6, spawn.z - .12, 0, Math.PI);
    h.host.urban.mount(h.client(s)!, car); h.run(800, update);
    throttle = 1; h.run(1000, update);
    const corrections = s.stats.corrections, states = s.stats.stateCorrections;
    s.prediction.enabled = true;
    // Snapshots still arrive while the render/input loop briefly pauses; the server holds the same throttle.
    h.run(200);
    expect(s.prediction.furthestAhead).toBeGreaterThan(0);
    expect(s.simTick).toBeGreaterThanOrEqual(s.latestSnapshot);
    h.run(1000, update);
    expect(s.stats.corrections).toBe(corrections);
    expect(s.stats.stateCorrections).toBe(states);
    expect(s.prediction.differences).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("the first frame waits for the vehicles' code only while the own body is seated", () => {
  const here = VEHICLES.here, asked: number[] = [], ask = () => { asked.push(1); return Promise.resolve(); };
  VEHICLES.here = false;
  try {
    // On foot, the first frame is drawn without it and asks for it after.
    expect([waitForVehicles(0, false, ask), asked.length]).toEqual([false, 0]);
    expect([waitForVehicles(1, false, ask), asked.length]).toEqual([false, 1]);
    // Seated, the first frame waits for it; a later frame asks again and draws.
    expect([waitForVehicles(0, true, ask), asked.length]).toEqual([true, 2]);
    expect([waitForVehicles(3, true, ask), asked.length]).toEqual([false, 3]);
    VEHICLES.here = true;
    expect([waitForVehicles(0, true, ask), asked.length]).toEqual([false, 3]);
  } finally { VEHICLES.here = here; }
});

test("a car got into before the vehicles' code comes is drawn as sent, then predicted", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [] });
  const code = DRIVE_CODE.code;
  DRIVE_CODE.code = null;
  try {
    const s = h.join("early-driver"), pilot = h.pilots[0]!;
    h.run(1500);
    expect(s.vehicleContacts).toBeNull();
    const spawn = h.world.spawn, car = h.host.spawnVehicle("core:compact", spawn.x + 1.6, spawn.z - .12, 0, Math.PI);
    h.host.urban.mount(h.client(s)!, car);
    h.run(800);
    h.run(1500, () => { pilot.moveZ = 1; });
    // The seat is taken and the car moves; the page draws it where the server sends it, predicting nothing.
    const ents = h.world.ents;
    expect(s.driving).toBe(car);
    expect(s.predicting).toBe(false);
    expect(Math.hypot(ents.x[car]! - spawn.x - 1.6, ents.z[car]! - spawn.z + .12)).toBeGreaterThan(1);
    expect(Math.hypot(s.own.x - ents.x[car]!, s.own.z - ents.z[car]!)).toBeLessThan(2);
    DRIVE_CODE.code = code;
    h.run(500, () => { pilot.moveZ = 0; });
    expect(s.vehicleContacts).not.toBeNull();
    expect(s.predicting).toBe(true);
    const corrections = s.stats.corrections, start = s.simTick;
    s.prediction.enabled = true;
    h.run(3000, () => { const age = s.simTick - start; pilot.moveZ = age < 90 ? 1 : 0; pilot.moveX = age >= 30 && age < 60 ? 1 : 0; });
    expect(s.stats.corrections).toBe(corrections);
    expect(s.prediction.differences).toEqual([]);
  } finally { DRIVE_CODE.code = code; h.host.shutdown(); }
});
