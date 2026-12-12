// Adversarial review of the tek shield module (modules/tekshield.ts): its rules against its own panel.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { DMG_ENERGY, DMG_EXPLOSIVE } from "../../shared/sim/damage.ts";
import { FIELD_LEAD } from "../../shared/sim/fields.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { camp, pos, record, restart, survivor, type CampOptions } from "../kit/kit.ts";
import type { Harness } from "../fixtures/net.ts";

const FAST = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldElementPerHourMin: 360, TekShieldElementPerHourMax: 720 } as const;

function shieldCamp(o: CampOptions = {}) {
  return camp({ items: { piece_tek_shield: 3 }, ...o, rules: { ...FAST, ...o.rules }, host: { ...o.host, modules: [tekshield] } });
}

function fieldAt(h: Harness, ref: number): FieldView | null {
  const id = h.host.devices.at(ref)!.id;
  return h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!).find((f) => f.device === id) ?? null;
}

const feed = (h: Harness, ref: number, n: number): void => void h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, n);

test("a broken shield waits out ShieldRespawnDelayInSeconds, its switch flicked or not", () => {
  const { h, ada } = shieldCamp({ rules: { ShieldRespawnDelayInSeconds: 3600 } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  h.host.fieldEngine.breakRow(fieldAt(h, ref)!.id, 0);
  h.run(500);
  expect(fieldAt(h, ref)!.state).toBe("down");
  // Fed again, its switch off and on.
  feed(h, ref, 3);
  expect(useDevice(h, ada, ref, 1)).toBe(RESULT_OK);
  h.run(300);
  expect(useDevice(h, ada, ref, 1)).toBe(RESULT_OK);
  h.run(15000);
  expect(fieldAt(h, ref)?.state).not.toBe("up");
});

test("a stranger's beam and blast meet the shell but only drain it in PvP", () => {
  const { h, ada } = shieldCamp({ rules: { serverPVE: true } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  const x = f.x + f.radius + 0.5;
  const by = record(h, survivor(h, "bob", { at: { x: x + 5, z: f.z } }));
  const combat = h.host.combat;
  const src = { by, x, z: f.z, item: 0, base: 100, type: DMG_ENERGY, quality: 0, draw: 1, attack: 0, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 };
  const strike = () => {
    const t = combat.fields.table;
    expect(t.ray(by.team, x, f.y, f.z, -1, 0, 0, 2, h.world.tick)).toBeCloseTo(0.5);
    const got = combat.strikeField(t.hit, src, 1, false, x - 0.5, f.y, f.z);
    combat.blast({ ...src, type: DMG_EXPLOSIVE }, x, f.y, f.z, 2);
    return [got.blocked, got.taken, fieldAt(h, ref)!.left];
  };
  expect(strike()).toEqual([true, 0, f.pool]);
  expect(h.host.rules.assign("serverPVE", "False", "console")).toBe("");
  expect(strike()).toEqual([true, 100, f.pool - 200]);
  h.host.shutdown();
});

test("a stranger leaving ghost mode stays inside only when the door is open", () => {
  const { h, ada } = shieldCamp();
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  const bob = survivor(h, "bob", { at: { x: f.x + 3, z: f.z } });
  const leaveGhost = () => {
    expect(h.say(bob, "ghost")).toEqual(["ghost on"]);
    expect(h.say(bob, "walk")).toEqual(["ghost off"]);
    const p = pos(h, bob);
    return Math.hypot(p.x - f.x, p.z - f.z);
  };
  expect(useDevice(h, ada, ref, 3)).toBe(RESULT_OK);
  h.run(500);
  expect(leaveGhost()).toBeLessThan(f.radius);
  expect(useDevice(h, ada, ref, 3)).toBe(RESULT_OK);
  h.run(500);
  expect(leaveGhost()).toBeGreaterThan(f.radius);
  h.host.shutdown();
});

test("a restart keeps the time left before a wounded shield heals", () => {
  const { h, ada } = shieldCamp({ save: true, rules: { ShieldRegenDelayInSeconds: 5, TekShieldRegenPerSecond: 100 } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 4);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  const healAt = h.world.tick + 5 * TICK_RATE;
  h.host.fieldEngine.hit(f.id, 500, 0);
  h.run(2000);
  const next = restart(h);
  next.run(2000);
  expect(fieldAt(next, ref)!.left).toBe(f.pool - 500);
  next.run(2000);
  expect(next.world.tick).toBeGreaterThan(healAt);
  expect(fieldAt(next, ref)!.left).toBeCloseTo(f.pool - 500 + 100 * (next.world.tick - healAt) / TICK_RATE);
  next.host.shutdown();
});

function vacuum() {
  const { h, ada } = shieldCamp({ rules: { ShieldPowerUpTimeInSeconds: 1, ShieldRespawnDelayInSeconds: 10, TekShieldRegenPerSecond: 10, ShieldRegenDelayInSeconds: 1 } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 5);
  h.run(12000);
  expect(useDevice(h, ada, ref, 4, 1)).toBe(RESULT_OK);
  h.run(500);
  const f = fieldAt(h, ref)!;
  const engine = h.host.fieldEngine;
  expect(engine.table.dryAt(f.x, f.y, f.z, h.world.tick)).toBe(true);
  const toggle = () => expect(useDevice(h, ada, ref, 1)).toBe(RESULT_OK);
  const hit = (points: number) => {
    const src = { by: null, x: f.x, z: f.z, item: 0, base: points, type: DMG_ENERGY, quality: 0, draw: 1, attack: 0, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 };
    return h.host.combat.strikeField(f.id, src, 1, false, f.x + f.radius, f.y, f.z);
  };
  return { h, ada, ref, f, engine, toggle, hit };
}

test("a brief vacuum outage keeps damage, fuel credit and the next charge", () => {
  const { h, ref, f, engine, toggle, hit } = vacuum();
  hit(1000);
  h.run(1500);
  const tick = h.world.tick;
  const before = fieldAt(h, ref)!;
  toggle();
  const stoppedAt = engine.table.since[f.id]! - FIELD_LEAD;
  const left = before.left + (stoppedAt - tick) * f.regen / TICK_RATE;
  expect(engine.view(f.id)).toBeNull();
  expect(hit(200).taken).toBe(200);
  toggle();
  const after = fieldAt(h, ref)!;
  expect([after.id, after.state, after.charge]).toEqual([f.id, "up", 1]);
  expect(after.left).toBeCloseTo(left - 200);
  expect(after.fuel).toBeCloseTo(before.fuel - (h.world.tick - tick) / TICK_RATE);
  h.run(800);
  expect(fieldAt(h, ref)!.left).toBeCloseTo(after.left);
  expect(engine.table.dryAt(f.x, f.y, f.z, h.world.tick)).toBe(true);
  h.host.shutdown();
});

test("a lethal hit while draining keeps the flood tick and the break wait", () => {
  const { h, ref, f, engine, toggle, hit } = vacuum();
  toggle();
  const at = engine.table.since[f.id]!;
  expect(hit(f.pool).killed).toBe(true);
  expect(engine.table.since[f.id]).toBe(at);
  expect(engine.table.dryAt(f.x, f.y, f.z, at - 1)).toBe(true);
  expect(engine.table.dryAt(f.x, f.y, f.z, at)).toBe(false);
  h.run(1000);
  expect(engine.table.used[f.id]).toBe(0);
  expect(h.host.items.inv(h.host.fixtures.ensure(ref)).total(h.reg.index.get("core:element")!)).toBe(0);
  feed(h, ref, 5);
  toggle();
  h.run(2500);
  expect(fieldAt(h, ref)).toBeNull();
  h.host.shutdown();
});

test("a brief outage preserves the share left under new health and fuel rules", () => {
  const { h, ref, f, toggle, hit } = vacuum();
  hit(f.pool / 4);
  const tick = h.world.tick;
  toggle();
  expect(h.host.setSetting("TekShieldHealth", "80000")).toBe("");
  expect(h.host.setSetting("TekShieldVacuumBurn", "4")).toBe("");
  toggle();
  const after = fieldAt(h, ref)!;
  expect([after.id, after.pool, after.left]).toEqual([f.id, 80000, 60000]);
  expect(after.fuel).toBeCloseTo((f.fuel - (h.world.tick - tick) / TICK_RATE) / 2, 1);
  h.host.shutdown();
});

test("a removed generator leaves only a draining shell until the water returns", () => {
  const { h, ref, f, engine, hit } = vacuum();
  expect(h.host.devices.at(ref)!.remove()).toBe(true);
  h.server.tick();
  expect(h.host.devices.at(ref)).toBeNull();
  expect(engine.view(f.id)).toBeNull();
  expect(engine.table.dryAt(f.x, f.y, f.z, h.world.tick)).toBe(true);
  expect(hit(f.pool).taken).toBe(0);
  h.run(1000);
  expect(engine.table.used[f.id]).toBe(0);
  expect(engine.threw).toBe(0);
  h.host.shutdown();
});

test("editing a broken dome cannot postpone its drop", () => {
  const { h, ada, ref, f, engine, hit } = vacuum();
  expect(hit(f.pool).killed).toBe(true);
  const drop = h.world.tick + FIELD_LEAD;
  expect(useDevice(h, ada, ref, 3)).toBe(RESULT_OK);
  expect(useDevice(h, ada, ref, 2, 90)).toBe(RESULT_OK);
  expect(h.world.tick).toBeLessThan(drop);
  expect(engine.table.since[f.id]).toBe(drop);
  expect(engine.table.solid(f.id, drop - 1)).toBe(true);
  expect(engine.table.solid(f.id, drop)).toBe(false);
  h.host.shutdown();
});

test("water floods on time when a growing shield breaks", () => {
  const { h, ada, ref, f, engine, hit } = vacuum();
  expect(useDevice(h, ada, ref, 2, 300)).toBe(RESULT_OK);
  h.run(1000);
  const drop = h.world.tick + FIELD_LEAD;
  expect(engine.table.t1[f.id]).toBeGreaterThan(drop);
  const floods: number[] = [];
  engine.onEbb = () => floods.push(h.world.tick);
  expect(hit(f.pool).killed).toBe(true);
  h.run(500);
  expect(floods).toContain(drop);
  h.host.shutdown();
});

test("a door edit skips the water check and changing type still floods", () => {
  const { h, ada, ref, f, engine } = vacuum();
  const floods: number[] = [];
  engine.onEbb = () => floods.push(h.world.tick);
  expect(useDevice(h, ada, ref, 3)).toBe(RESULT_OK);
  h.run(500);
  expect(floods).toEqual([]);
  expect(useDevice(h, ada, ref, 4, 0)).toBe(RESULT_OK);
  const at = engine.table.since[f.id]!;
  h.run(500);
  expect(floods).toEqual([at]);
  h.host.shutdown();
});
