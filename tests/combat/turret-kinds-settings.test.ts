// Each turret's own rows (AutoTurret*, HeavyTurret*, TekTurret* in [Turrets]) default to the content's numbers and change
// the turret on the server and in a client's content while the server runs.

import { expect, test } from "bun:test";
import { rowOf } from "../../server/settings/catalog.ts";
import { TURRET_KINDS } from "../../server/settings/tune.ts";
import type { ItemDef, StructureDef } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { TURN_AT_ONCE } from "../../shared/content/tuning.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { creature, until } from "../kit/kit.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

const def = (reg: Registry, id: string): StructureDef => reg.defs[reg.index.get(id)!] as StructureDef;
/** What one round of the turret does: its gun's power over the round it fires. */
const damage = (reg: Registry, id: string): number => {
  const m = def(reg, id).mount!, gun = reg.index.get(m.weapon)!;
  const round = reg.index.get((reg.defs[gun] as ItemDef).weapon!.ammo![0]!)!;
  return reg.power[gun]! * reg.damage[round]!;
};

test("each turret's rows default to the content's own numbers, and a camp at the defaults tunes no turret", () => {
  const { h } = turretCamp();
  const reg = h.world.reg;
  for (const [id, rows] of TURRET_KINDS) {
    const d = def(reg, id), m = d.mount!, prefix = id;
    const defs = [rows.damage, rows.rate, rows.rounds, rows.slots, rows.hp, rows.turn].map((n) => rowOf(n)!.def as number);
    expect([prefix, defs[1], defs[2], defs[3], defs[4]]).toEqual([prefix, TICK_RATE / m.period, m.rounds, d.slots!, d.hp!]);
    expect(defs[0]!).toBeCloseTo(damage(reg, id), 3);
    // A head that turns as fast as a mount may is told as 0: at once.
    expect(defs[5]!).toBeCloseTo(m.turn >= TURN_AT_ONCE ? 0 : (m.turn * 180) / Math.PI, 6);
  }
  expect(rowOf("TekTurretBoltSpeed")!.def).toBe(reg.ammoSpeed[reg.index.get("core:bolt_tek_turret")!]);
  expect(rowOf("TekTurretBlastRadius")!.def).toBe(reg.ammoBlast[reg.index.get("core:bolt_tek_turret")!]);
  expect(reg.tuning).not.toContain("pieces");
});

test("a turret's rate, spending, slots, health, turn and the tek bolt follow their rows, on the server and in a client", () => {
  const { h, ada } = turretCamp();
  for (const [name, words] of [["AutoTurretShotsPerSecond", "6"], ["AutoTurretAmmoPerShot", "2"], ["AutoTurretAmmoSlots", "40"], ["HeavyTurretHealth", "50000"], ["TekTurretTurnDegreesPerSecond", "90"], ["TekTurretBoltSpeed", "400"], ["TekTurretBlastRadius", "6"], ["TekTurretDamage", "1000"]] as const) expect([name, h.host.setSetting(name, words)]).toEqual([name, ""]);
  h.run(300);
  for (const reg of [h.world.reg, ada.registry]) {
    const auto = def(reg, "core:turret_auto"), tek = def(reg, "core:turret_tek");
    expect([auto.mount!.period, auto.mount!.rounds, auto.slots]).toEqual([5, 2, 40]);
    expect(def(reg, "core:turret_heavy").hp).toBe(50000);
    expect(reg.maxHp[reg.index.get("core:turret_heavy")!]).toBe(50000);
    expect(tek.mount!.turn).toBeCloseTo(Math.PI / 2, 6);
    const bolt = reg.index.get("core:bolt_tek_turret")!;
    expect([reg.ammoSpeed[bolt], reg.ammoBlast[bolt]]).toEqual([400, 6]);
    expect(damage(reg, "core:turret_tek")).toBeCloseTo(1000, 3);
  }
  // A turret set down now holds the new slots.
  const t = turret(h, ada, 0, 3, 0);
  expect(h.host.items.inv(t.rec).bag).toBe(40);
});

test("the heavy and tek turrets' own rows, and the auto turret's turn, reach each turret on the server and in a client", () => {
  const { h, ada } = turretCamp();
  const rows: [string, string][] = [
    ["AutoTurretTurnDegreesPerSecond", "180"],
    ["HeavyTurretDamage", "600"], ["HeavyTurretShotsPerSecond", "5"], ["HeavyTurretAmmoPerShot", "3"], ["HeavyTurretAmmoSlots", "30"], ["HeavyTurretTurnDegreesPerSecond", "45"],
    ["TekTurretShotsPerSecond", "2"], ["TekTurretAmmoPerShot", "5"], ["TekTurretAmmoSlots", "9"], ["TekTurretHealth", "12000"],
  ];
  for (const [name, words] of rows) expect([name, h.host.setSetting(name, words)]).toEqual([name, ""]);
  h.run(300);
  for (const reg of [h.world.reg, ada.registry]) {
    const auto = def(reg, "core:turret_auto"), heavy = def(reg, "core:turret_heavy"), tek = def(reg, "core:turret_tek");
    expect(auto.mount!.turn).toBeCloseTo(Math.PI, 6);
    expect(damage(reg, "core:turret_heavy")).toBeCloseTo(600, 3);
    expect([heavy.mount!.period, heavy.mount!.rounds, heavy.slots]).toEqual([TICK_RATE / 5, 3, 30]);
    expect(heavy.mount!.turn).toBeCloseTo(Math.PI / 4, 6);
    expect([tek.mount!.period, tek.mount!.rounds, tek.slots, tek.hp]).toEqual([TICK_RATE / 2, 5, 9, 12000]);
    // What was left alone stays the content's.
    expect([auto.hp, auto.slots, heavy.hp]).toEqual([3000, 24, 20000]);
  }
});

test("AutoTurretDamage sets what one round does to a body, at once", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  turret(h, ada, 0, 3);
  // A dummy takes many rounds, so no blow is cut short by the health it has left.
  const dummy = creature(h, "dummy", { x: at.x + 14, z: at.z + 3 });
  const pid = h.world.ents.pid[dummy.e]!;
  expect(until(h, () => h.host.combat.last.victim === pid, 10)).toBe(true);
  const base = h.host.combat.last.damage;
  expect(base).toBeGreaterThan(0);
  expect(h.host.setSetting("AutoTurretDamage", String(77 * 3))).toBe("");
  h.host.combat.last.victim = 0;
  expect(until(h, () => h.host.combat.last.victim === pid, 10)).toBe(true);
  expect(h.host.combat.last.damage).toBeCloseTo(base * 3, 3);
});

test("a firing turret takes a new rate at once", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  turret(h, ada, 0, 3, 2000);
  const dummy = creature(h, "dummy", { x: at.x + 14, z: at.z + 3 });
  const pid = h.world.ents.pid[dummy.e]!;
  expect(until(h, () => h.host.combat.last.victim === pid, 10)).toBe(true);
  const rate = (): number => {
    const was = h.host.mounts.shots;
    h.run(3000);
    return (h.host.mounts.shots - was) / 3;
  };
  const slow = rate();
  expect(h.host.setSetting("AutoTurretShotsPerSecond", "10")).toBe("");
  h.run(200);
  const fast = rate();
  expect(slow).toBeCloseTo(30 / 10.5, 0);
  expect(fast).toBeGreaterThan(slow * 2.5);
});

test("a turret standing keeps its share of its health under a new AutoTurretHealth", () => {
  const { h, ada } = turretCamp();
  const t = turret(h, ada, 0, 3, 0);
  const hp = (): number => {
    const tab = h.world.structs.chunks[Math.floor(t.ref / 65536)]!;
    return tab.hp[t.ref & 65535]!;
  };
  expect(hp()).toBe(3000);
  expect(h.host.setSetting("AutoTurretHealth", "1000")).toBe("");
  h.run(300);
  expect(hp()).toBe(1000);
  expect(h.host.setSetting("AutoTurretHealth", "6000")).toBe("");
  h.run(300);
  expect(hp()).toBe(6000);
});

test("a turret standing takes new ammo slots, never fewer than reach what it holds", () => {
  const { h, ada } = turretCamp();
  const t = turret(h, ada, 0, 3, 200);
  expect(h.host.items.inv(t.rec).cap).toBe(24);
  expect(h.host.setSetting("AutoTurretAmmoSlots", "60")).toBe("");
  h.run(300);
  const inv = h.host.items.inv(t.rec);
  expect(inv.cap).toBe(60);
  expect(inv.total(h.reg.index.get("core:round_advanced_rifle")!) + (h.host.mounts.api().get(t.id)?.ammo ?? 0)).toBe(200);
  // Two hundred rounds fill two slots at their stack of 100: it goes down to two at the least.
  expect(h.host.setSetting("AutoTurretAmmoSlots", "1")).toBe("");
  h.run(300);
  expect(h.host.items.inv(t.rec).cap).toBeGreaterThanOrEqual(1);
  expect(h.host.items.inv(t.rec).total(h.reg.index.get("core:round_advanced_rifle")!) + (h.host.mounts.api().get(t.id)?.ammo ?? 0)).toBe(200);
});
