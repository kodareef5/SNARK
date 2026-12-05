import { expect } from "bun:test";
import { test } from "../fixtures/needs-art.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { Body, BTN_JUMP, MODE_SWIM, MODE_WALK, stepBody, stepOut } from "../../shared/sim/character.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { riddenShark } from "../fixtures/shark-breach.ts";

test("a breaching nose strikes a boat while its trunk is still clear", () => {
  const { h, e, a, air } = riddenShark();
  try {
    const boat = h.host.spawnVehicle("core:jon_boat", 96, 104, 16384, 0);
    expect(boat).toBeGreaterThanOrEqual(0);
    const y = a.y[boat]!, z = a.z[boat]!;
    const before = new Body(), after = new Body(), p = h.reg.tamedMove[a.kind[e]!]!;
    air(y + 4, z - 4, 0, 18);
    a.loadBody(e, before); after.copy(before); after.z += .6;
    expect(h.server.players.feet.meet(e, before, after, p)).toBe(-1);
    expect(after.z).toBe(before.z + .6);

    let struck = -1;
    air(y - 1, z - 4, 0, 18);
    a.loadBody(e, before);
    for (let i = 0; i < 7 && struck < 0; i++) {
      after.copy(before); after.z += .6;
      stepOut.breachHit = 0;
      struck = h.server.players.feet.meet(e, before, after, p);
      before.copy(after);
    }
    expect(struck).toBe(boat);
    expect(after.z).toBeLessThan(z - 1.5);
    expect(after.rollWait).toBeGreaterThan(0);
    expect(stepOut.breachNz).toBeLessThan(-.3);
    expect(a.z[boat]).toBe(z);
  } finally { h.host.shutdown(); }
});

test("a nose resting across a boat rail slips back into the water", () => {
  const { h, a, e, air } = riddenShark();
  try {
    const boat = h.host.spawnVehicle("core:boat", 96, 110, 1, Math.PI / 2);
    const def = h.reg.vehicle[a.kind[boat]!];
    if (def?.movement !== "boat") throw new Error("expected the utility launch");
    const rail = a.z[boat]! + Math.min(...def.spec.hullBoxes.map(box => box.at[0] - box.half[0]));
    air(12.45, rail - 1.2, -1, 0);
    const before = new Body(), b = new Body(), p = h.reg.tamedMove[a.kind[e]!]!;
    a.loadBody(e, b);
    let touched = false;
    for (let tick = 0; tick < 90; tick++) {
      before.copy(b);
      stepBody(h.world, b, 0, 0, 0, 0, 0, p, TICK_DT);
      h.server.players.feet.meet(e, before, b, p);
      if (stepOut.breachHit) {
        expect(stepOut.breachHit).toBeLessThan(p.breach!.raw.hitSafe);
        expect(b.grounded).toBe(false);
        touched = true;
      }
      if (b.mode === MODE_SWIM) break;
    }
    expect(touched).toBe(true);
    expect(b.mode).toBe(MODE_SWIM);
    expect(b.z).toBeLessThan(rail - 1.2);
  } finally { h.host.shutdown(); }
});

test("a supported shark rests on a deck and can hop on either tick", () => {
  const { h, a, e, air } = riddenShark();
  try {
    const boat = h.host.spawnVehicle("core:boat", 96, 110, 1, Math.PI / 2);
    const p = h.reg.tamedMove[a.kind[e]!]!, before = new Body(), b = new Body();
    air(a.y[boat]! + 4, a.z[boat]!, -1, 0);
    a.loadBody(e, b);
    const advance = (buttons: number) => {
      before.copy(b);
      stepBody(h.world, b, 0, 0, 0, 0, buttons, p, TICK_DT);
      h.server.players.feet.meet(e, before, b, p);
    };
    for (let tick = 0; tick < 90; tick++) {
      advance(0);
      if (tick >= 80) expect(b.grounded).toBe(true);
    }
    const settled = new Body();
    settled.copy(b);
    for (const wait of [false, true]) {
      b.copy(settled);
      if (wait) advance(0);
      advance(BTN_JUMP);
      expect(b.grounded).toBe(false);
      expect(b.vy).toBeGreaterThan(2);
    }
  } finally { h.host.shutdown(); }
});

test("a hard landing damages the boat for the rider and knocks the shark down", () => {
  const { h, e, c, a, air } = riddenShark();
  try {
    const boat = h.host.spawnVehicle("core:jon_boat", 96, 108, 16384, 0);
    const driver = h.join("boat-driver");
    h.run(600);
    const boatClient = h.client(driver)!;
    a.setPosition(boatClient.ent, a.x[boat]! + 1, a.y[boat]!, a.z[boat]!);
    expect(h.host.urban.mount(boatClient, boat)).toBe(RESULT_OK);
    h.run(1000);
    expect(boatClient.drive).toBe(boat);
    const corrections = driver.stats.corrections;
    const rec = h.host.records.byPid.get(a.pid[boat]!)!;
    const hp = h.host.survival.value(rec, V_HEALTH), z = a.z[boat]!, x = a.x[boat]!;
    const hurt = h.host.combat.vehicleHurt.bind(h.host.combat);
    let by = 0;
    h.host.combat.vehicleHurt = (victim, points, blamed, charge) => {
      if (victim === rec) by = blamed.pid;
      return hurt(victim, points, blamed, charge);
    };
    air(a.y[boat]! + 3, z, -14, 0);
    h.run(350);
    expect([by, h.host.falls.isDown(e)]).toEqual([c.pid, true]);
    expect(driver.stats.corrections).toBe(corrections);
    expect(h.host.survival.value(rec, V_HEALTH)).toBeLessThan(hp);
    expect(Math.hypot(a.x[boat]! - x, a.z[boat]! - z)).toBeLessThan(.01);
  } finally { h.host.shutdown(); }
});

test("a hull intercepted before water entry keeps the tangential impact speed", () => {
  const { h, e, a, air } = riddenShark();
  try {
    const boat = h.host.spawnVehicle("core:jon_boat", 96, 104, 16384, 0);
    air(a.y[boat]! - 1.1, a.z[boat]! - 4, -7, 18);
    a.vx[e] = 4;
    const from = new Body(), to = new Body(), p = h.reg.tamedMove[a.kind[e]!]!;
    a.loadBody(e, from); to.copy(from);
    stepBody(h.world, to, 0, 0, 0, 0, 0, p, TICK_DT);
    expect(to.mode).toBe(MODE_SWIM);
    expect(h.server.players.feet.meet(e, from, to, p)).toBe(boat);
    expect(to.mode).toBe(MODE_WALK);
    expect(to.vx).toBeCloseTo(from.vx * p.breach!.raw.hitKeep, 5);
    expect(stepOut.waterEntrySpeed).toBe(0);
    expect(to.regenWait).toBe(from.regenWait);
  } finally { h.host.shutdown(); }
});

test("a wall and a boat in one flight tick leave only the earlier blow", () => {
  const { h, e, a, air } = riddenShark();
  try {
    const boat = h.host.spawnVehicle("core:jon_boat", 96, 104, 16384, 0), wall = h.reg.index.get("core:wall")!;
    const y = a.y[boat]!, z = a.z[boat]!, p = h.reg.tamedMove[a.kind[e]!]!, from = new Body(), to = new Body();
    for (const [gap, wallFirst] of [[.03, true], [.095, false]] as const) {
      const ref = h.world.structs.add(wall, 96 + p.radius + h.reg.halfZ[wall]! + gap, y + 1.6, z, 16384, 0, 1000);
      air(y + .5, z, -14, 3); a.vx[e] = 4;
      a.loadBody(e, from); to.copy(from);
      stepBody(h.world, to, 0, 0, 0, 0, 0, p, TICK_DT);
      expect(stepOut.breachRef).toBe(ref);
      const wallTime = stepOut.breachTime;
      expect(h.server.players.feet.meet(e, from, to, p)).toBe(wallFirst ? -1 : boat);
      expect(stepOut.breachRef).toBe(wallFirst ? ref : -1);
      if (wallFirst) expect(stepOut.breachTime).toBe(wallTime);
      else expect(stepOut.breachTime).toBeLessThan(wallTime);
      expect(stepOut.breachHit).toBeCloseTo(wallFirst ? 4 : 14 + p.breach!.raw.gravity * TICK_DT, 3);
      expect(to.vz).toBeCloseTo(from.vz * p.breach!.raw.hitKeep, 5);
      h.world.structs.remove(ref);
    }
  } finally { h.host.shutdown(); }
});

test("an unmounted tame strikes a boat with its descending speed", () => {
  const { h, e, a, c, air } = riddenShark();
  try {
    const boat = h.host.spawnVehicle("core:jon_boat", 96, 104, 16384, 0);
    h.host.riding.dismount(c);
    h.run(600);
    expect(c.drive).toBeLessThan(0);
    air(a.y[boat]! + 2, a.z[boat]!, -14, 0);
    let speed = 0;
    h.host.creatures.onBreachHit.on((entity, vehicle) => { if (entity === e && vehicle === boat) speed = stepOut.breachHit; });
    h.run(350);
    expect(speed).toBeGreaterThanOrEqual(14);
    expect(speed).toBeLessThan(18);
    expect(h.host.falls.isDown(e)).toBe(true);
  } finally { h.host.shutdown(); }
});
