import { expect, spyOn, test } from "bun:test";
import * as carCrashes from "../../server/car-crashes.ts";
import { CRASH_REARM } from "../../shared/sim/car-crash.ts";
import { vehicleStep } from "../../shared/sim/vehicle-body.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_JUMP } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { Harness } from "../fixtures/net.ts";
import { flatMap } from "../fixtures/map.ts";

test("Cast gets each car's world velocity and last reported static crash", () => {
  const h = new Harness({}, 9, 30, { clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
  const sent = spyOn(carCrashes, "tellCarCrash");
  const { crash, impactSpeed } = vehicleStep;
  try {
    const a = h.host.spawnVehicle("core:compact", 60, 60, 0);
    const b = h.host.spawnVehicle("core:compact", 80, 80, 0);
    const ents = h.world.ents, car = h.host.cast.stage["bodies"].car;
    h.run(300);
    ents.vx[a] = -3;
    ents.vz[a] = 4;
    ents.vx[b] = 2;
    ents.vz[b] = -1;
    const hit = { x: 60, y: 1, z: 62, nx: 0, ny: 0, nz: -1, speed: 9 };
    const report = (x: number) => {
      vehicleStep.crash = { ...hit, x };
      vehicleStep.impactSpeed = hit.speed;
      h.host.urban.impact(a);
    };
    const firstTick = h.world.tick;
    report(60);
    const message = sent.mock.calls[0]![1];
    expect(message).toMatchObject({ ...hit, tick: firstTick, car: ents.handleOf(a), other: 0 });
    expect(car(ents.pid[a]!)).toMatchObject({ vx: -3, vz: 4, speed: 5 });
    expect(car(ents.pid[a]!)!.lastStaticCrash).toBe(message);
    expect(car(ents.pid[b]!)).toMatchObject({ vx: 2, vz: -1 });
    expect(car(ents.pid[b]!)!.lastStaticCrash).toBeUndefined();
    h.world.tick = firstTick + CRASH_REARM - 1;
    report(61);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(car(ents.pid[a]!)!.lastStaticCrash).toBe(message);
    h.world.tick++;
    report(62);
    expect(sent).toHaveBeenCalledTimes(2);
    expect(car(ents.pid[a]!)!.lastStaticCrash).toBe(sent.mock.calls[1]![1]);
    expect(car(ents.pid[a]!)!.lastStaticCrash).toMatchObject({ x: 62, tick: h.world.tick });
  } finally {
    vehicleStep.crash = crash;
    vehicleStep.impactSpeed = impactSpeed;
    sent.mockRestore();
    h.host.shutdown();
  }
});

function crash(speed: number, angle: number, remaining = 800, multiplier = .5) {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(4)) });
  try {
    const driver = h.join("crash-driver"), passenger = h.join("crash-passenger"); h.run(500);
    const a = h.client(driver)!, b = h.client(passenger)!, ents = h.world.ents;
    ents.setPosition(a.ent, 65.8, 0, 64.12); ents.setPosition(b.ent, 62.2, 0, 64.12);
    h.world.history.discontinuity(a.ent); h.world.history.discontinuity(b.ent);
    const car = h.host.spawnVehicle("core:compact", 64, 64, 0);
    expect(h.host.urban.mount(a, car)).toBe(RESULT_OK); expect(h.host.urban.mount(b, car)).toBe(RESULT_OK); h.run(1300);
    const record = h.host.records.byPid.get(ents.pid[car]!)!, actorA = h.host.records.byPid.get(a.pid)!, actorB = h.host.records.byPid.get(b.pid)!;
    const hp = () => h.host.survival.value(record, V_HEALTH), occupants = () => [h.host.survival.value(actorA, V_HEALTH), h.host.survival.value(actorB, V_HEALTH)];
    h.host.setSetting("VehicleCrashDamageMultiplier", String(multiplier));
    h.host.survival.hurt(record, Math.max(0, hp() - remaining), 0);
    const cargo = h.reg.index.get("core:ingot")!;
    h.host.items.mint(record, cargo, 3);
    const team = record.team;
    const before = hp(), protectedHealth = occupants(), hurts: number[] = [], hurt = h.host.survival.hurt.bind(h.host.survival);
    h.host.survival.hurt = (rec, points, by, cause, impact) => { const taken = hurt(rec, points, by, cause, impact); if (rec === record && taken > 0) hurts.push(taken); return taken; };
    const wall = h.reg.index.get("core:wall")!;
    for (let x = 34; x <= 112; x += 3) h.world.structs.add(wall, x, 1.5, 70, 0, 0, 10000);
    const v = ents.vrow[car]!;
    ents.vehicleYaw[v] = Math.fround(angle); ents.yaw[car] = Math.round(angle * 65536 / (Math.PI * 2)) & 65535;
    ents.vehicleQx[v] = ents.vehicleQz[v] = 0; ents.vehicleQy[v] = Math.fround(Math.sin(angle / 2)); ents.vehicleQw[v] = Math.fround(Math.cos(angle / 2));
    ents.vx[car] = Math.fround(Math.sin(angle) * speed); ents.vz[car] = Math.fround(Math.cos(angle) * speed);
    h.run(1800);
    expect(occupants()).toEqual(protectedHealth);
    const destroyed = record.dead || h.host.records.entOf.get(record.pid) !== car;
    expect(ents.seat[a.ent]).toBe(destroyed ? 0 : car + 1); expect(ents.seat[b.ent]).toBe(destroyed ? 0 : car + 1);
    expect(destroyed).toBe(false);
    expect(record.team).toBe(team);
    expect(record.inv!.total(cargo)).toBe(3);
    const health = hp(), hull = ents.vehicleHullCondition[v], engine = ents.vehicleEngineCondition[v], on = ents.vehicleEngineOn[v];
    if (hull === 0) {
      h.pilots[0]!.buttons = BTN_JUMP;
      for (let i = 0; i < 50 && !h.host.vehicles.stopped(car); i++) h.run(100);
      expect(h.host.vehicles.stopped(car)).toBe(true);
      h.host.urban.dismount(a);
      h.run(1300);
      ents.setPosition(a.ent, ents.x[car]! + 2, ents.y[car]!, ents.z[car]!);
      h.world.history.discontinuity(a.ent);
      for (const name of ["core:ingot", "core:polymer", "core:electronics"]) h.host.items.mint(actorA, h.reg.index.get(name)!, 100);
      expect(h.host.vehicles.repair(a, ents.handleOf(car))).toBe(RESULT_OK);
      expect(ents.vehicleHullCondition[v]).toBeGreaterThan(0);
      expect(ents.vehicleEngineCondition[v]).toBeGreaterThan(0);
      h.host.survival.hurt(record, 1e6, actorA.pid);
      expect(h.host.records.entOf.get(record.pid)).not.toBe(car);
    }
    return { health, hull, engine, on, damage: before - health, charges: hurts.length, destroyed, speed: Math.hypot(ents.vx[car]!, ents.vz[car]!) };
  } finally { h.host.shutdown(); }
}

test("car hull damage uses normal impact speed, charges a crash once and protects seated occupants", () => {
  const bump = crash(5, 0), headOn = crash(20, 0), scrape = crash(20, Math.PI * 5 / 12);
  expect(bump.damage).toBe(0); expect(bump.charges).toBe(0);
  expect(headOn.damage).toBeGreaterThan(50); expect(headOn.charges).toBe(1);
  expect(scrape.damage).toBeLessThan(headOn.damage * .2);
  expect(scrape.speed).toBeGreaterThan(5);
});

test("a lethal crash keeps the crew, cargo and repairable car at its health floor", () => {
  const result = crash(60, 0);
  expect(Math.floor(result.health)).toBe(80);
  expect([result.hull, result.engine, result.on]).toEqual([0, 0, 0]);
});

test("a crash below the floor disables the car without healing it", () => {
  const result = crash(20, 0, 50);
  expect(Math.floor(result.health)).toBe(50);
  expect([result.hull, result.engine, result.on]).toEqual([0, 0, 0]);
});

test("the server can turn road crash damage off", () => {
  const result = crash(60, 0, 800, 0);
  expect(result.damage).toBe(0);
  expect(result.engine).toBe(1);
});

for (const height of [1, 3, 8]) test(`a ${height}m car landing ${height < 4 ? "preserves normal-driving health" : "charges hard-landing damage"}`, () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
  try {
    const e = h.host.spawnVehicle("core:compact", 64, 64, 0), a = h.world.ents;
    const rec = h.host.records.byPid.get(a.pid[e]!)!, hurt = h.host.survival.hurt.bind(h.host.survival), charges: number[] = [];
    h.host.survival.hurt = (r, points, by, cause, impact) => { const taken = hurt(r, points, by, cause, impact); if (r === rec && taken > 0) charges.push(taken); return taken; };
    a.setPosition(e, 64, height, 64); a.flags[e] = a.flags[e]! & ~F_GROUNDED;
    h.run(3000);
    expect(a.y[e]!).toBeLessThan(.2);
    if (height < 4) expect(charges).toEqual([]);
    else { expect(charges.length).toBe(1); expect(charges[0]!).toBeGreaterThan(5); }
  } finally { h.host.shutdown(); }
});

for (const speed of [5, 15, 30]) test(`driving a 15cm kerb at ${speed}m/s causes no hull damage`, () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
  try {
    const s = h.join("kerb-driver"); h.run(400);
    const c = h.client(s)!, a = h.world.ents;
    a.setPosition(c.ent, 65.8, 0, 64.12); h.world.history.discontinuity(c.ent);
    const e = h.host.spawnVehicle("core:compact", 64, 64, 0), rec = h.host.records.byPid.get(a.pid[e]!)!;
    expect(h.host.urban.mount(c, e)).toBe(RESULT_OK); h.run(1300); expect(c.drive).toBe(e);
    const ceiling = h.reg.index.get("core:ceiling")!;
    h.world.structs.add(ceiling, 64, .15 - h.reg.halfY[ceiling]!, 68, 0, 0, 10000);
    const hurt = h.host.survival.hurt.bind(h.host.survival), charges: number[] = [];
    h.host.survival.hurt = (r, points, by, cause, impact) => { const taken = hurt(r, points, by, cause, impact); if (r === rec && taken > 0) charges.push(taken); return taken; };
    a.vz[e] = speed; h.pilots[0]!.moveZ = 1; h.run(1800);
    expect(a.z[e]!).toBeGreaterThan(71);
    expect(charges).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("queued crash damage cannot injure a replacement vehicle in a recycled recipient slot", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
  try {
    const a = h.world.ents, first = h.host.spawnVehicle("core:compact", 64, 60, 0), second = h.host.spawnVehicle("core:compact", 64, 65, 0, Math.PI);
    const other = h.host.records.byPid.get(a.pid[second]!)!, beforeOther = h.host.survival.value(other, V_HEALTH);
    a.vz[first] = 20; a.vz[second] = -20;
    const contacts = h.host.urban.contacts!;
    contacts.capture(first); contacts.capture(second);
    a.setPosition(first, 64, 0, 60 + 2 / 3); a.setPosition(second, 64, 0, 65 - 2 / 3);
    expect(contacts.step()).toContain(first);
    expect(h.host.survival.value(other, V_HEALTH)).toBe(beforeOther); // Still queued at the contact boundary.
    h.host.creatures.remove(first);
    // The entity store reuses slots FIFO. Cycle the other free slots through its public API.
    const fillerKind = h.reg.index.get("core:dodo")!;
    for (let i = 2; i < a.cap; i++) {
      const filler = a.create(fillerKind, 10, 0, 10, 0);
      expect(filler).not.toBe(first); a.destroy(filler);
    }
    const replacement = h.host.spawnVehicle("core:compact", 30, 30, 0);
    expect(replacement).toBe(first);
    const rec = h.host.records.byPid.get(a.pid[replacement]!)!, v = a.vrow[replacement]!;
    const health = h.host.survival.value(rec, V_HEALTH), engine = a.vehicleEngineCondition[v]!, hull = a.vehicleHullCondition[v]!;
    h.world.tick++; h.host.urban.beforeStep();
    expect(h.host.survival.value(other, V_HEALTH)).toBeLessThan(beforeOther); // The original other recipient is still charged.
    expect(h.host.survival.value(rec, V_HEALTH)).toBe(health);
    expect(a.vehicleEngineCondition[v]).toBe(engine); expect(a.vehicleHullCondition[v]).toBe(hull);
  } finally { h.host.shutdown(); }
});

test("an empty unowned wreck clears after WreckClearDays out of view, and a server at 0 keeps it", () => {
  for (const days of [0.0002, 0]) {
    const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(2)) });
    try {
      h.host.setSetting("WreckClearDays", String(days));
      const e = h.host.spawnVehicle("core:compact", 64, 64, 0), ents = h.world.ents, rec = h.host.records.byPid.get(ents.pid[e]!)!;
      h.run(1000);
      // The crash path's own damage: down to the floor, which disables the car where it stands.
      const urban = h.host.urban as unknown as { ctx: { damage(rec: unknown, points: number, by: number): number } };
      urban.ctx.damage(rec, 1e6, 0);
      const v = ents.vrow[e]!;
      expect([ents.vehicleHullCondition[v], ents.vehicleEngineCondition[v], rec.dead]).toEqual([0, 0, false]);
      h.run(5000);
      expect([days, h.host.records.entOf.get(rec.pid) === undefined]).toEqual([days, days > 0]);
    } finally { h.host.shutdown(); }
  }
});
