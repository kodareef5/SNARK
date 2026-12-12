// TekShieldUnbreakable and TekShieldGeneratorHealth: a shield whose pool never runs out, and its generator's health,
// both changed while the server runs.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import type { Source } from "../../server/combat.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { ROW_NUMBER, ROW_TEXT } from "../../shared/net/panel.ts";
import { DMG_EXPLOSIVE } from "../../shared/sim/damage.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import type { Harness } from "../fixtures/net.ts";
import { panelOf } from "../fixtures/teleport.ts";
import { camp, put, restart } from "../kit/kit.ts";

const FAST = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldElementPerHourMin: 360, TekShieldElementPerHourMax: 720 } as const;

function standing(fuel = 5, module = tekshield) {
  const c = camp({ items: { piece_tek_shield: 1 }, rules: FAST, host: { modules: [module] } });
  const ref = setDown(c.h, c.ada, "core:piece_tek_shield", 0, 4);
  c.h.host.items.mint(c.h.host.fixtures.ensure(ref), c.h.reg.index.get("core:element")!, fuel);
  c.h.run(11000);
  return { ...c, ref };
}

function fieldAt(h: Harness, ref: number): FieldView | null {
  const id = h.host.devices.at(ref)!.id;
  return h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!).find((f) => f.device === id) ?? null;
}

const blast = (points: number): Source => ({ by: null, x: 0, z: 0, item: 0, base: points, type: DMG_EXPLOSIVE, quality: 0, draw: 1, attack: 0, torporInstant: 0, torporOver: 0 }) as unknown as Source;

test("an unbreakable shield takes any blast and stands; made breakable again it starts full", () => {
  const { h, ref } = standing();
  expect(fieldAt(h, ref)!.state).toBe("up");
  expect(h.host.setSetting("TekShieldUnbreakable", "True")).toBe("");
  h.run(300);
  const f = fieldAt(h, ref)!;
  expect(f.pool).toBe(Infinity);
  expect(h.host.fieldEngine.strike(f.id, blast(1e12), 1, true, 0, 0, 0).killed).toBe(false);
  h.run(300);
  expect(fieldAt(h, ref)!.state).toBe("up");
  expect(h.host.setSetting("TekShieldUnbreakable", "False")).toBe("");
  h.run(300);
  expect([fieldAt(h, ref)!.pool, fieldAt(h, ref)!.left]).toEqual([250000, 250000]);
  expect(h.host.fieldEngine.strike(f.id, blast(300000), 1, true, 0, 0, 0).killed).toBe(true);
});

test("TekShieldGeneratorHealth is the generator's health, lit or not", () => {
  const { h } = standing();
  expect(h.host.setSetting("TekShieldGeneratorHealth", "40000")).toBe("");
  h.run(300);
  for (const id of ["core:tek_shield", "core:tek_shield_on"]) expect([id, h.world.reg.maxHp[h.world.reg.index.get(id)!]]).toEqual([id, 40000]);
});

test("TekShieldBreaksGenerator turned on reaches a shield already standing", () => {
  const { h, ref } = standing();
  expect(h.host.setSetting("TekShieldBreaksGenerator", "True")).toBe("");
  h.run(300);
  h.host.fieldEngine.breakRow(fieldAt(h, ref)!.id, 0);
  h.run(300);
  expect(h.host.devices.at(ref) ?? null).toBeNull();
});

test("a generator standing keeps its share of its health under a new TekShieldGeneratorHealth", () => {
  const { h, ref } = standing();
  const hp = (): number => h.world.structs.chunks[Math.floor(ref / 65536)]!.hp[ref & 65535]!;
  const full = hp();
  expect(h.host.setSetting("TekShieldGeneratorHealth", "2500")).toBe("");
  h.run(300);
  expect(hp()).toBe(full / 2);
});

test("requiring or waiving power takes effect at an unpowered generator", () => {
  const { h, ref } = standing();
  expect(h.host.devices.at(ref)!.powered).toBe(false);
  expect(h.host.setSetting("TekShieldRequiresPower", "True")).toBe("");
  h.run(500);
  expect(fieldAt(h, ref)).toBeNull();
  expect(h.host.setSetting("TekShieldRequiresPower", "False")).toBe("");
  h.run(500);
  expect(fieldAt(h, ref)?.state).toBe("up");
});

test("changing the regen delay preserves earned health and grants no back pay", () => {
  const { h, ref } = standing();
  const field = () => fieldAt(h, ref)!;
  expect(h.host.setSetting("TekShieldRegenPerSecond", "30")).toBe("");
  h.run(300);
  h.host.fieldEngine.hit(field().id, 1000, 0);
  const hurt = field().left;
  h.run(2000);
  expect(field().left).toBe(hurt);
  expect(h.host.setSetting("ShieldRegenDelayInSeconds", "0")).toBe("");
  h.run(1000);
  const healed = field().left;
  expect(healed - hurt).toBeGreaterThan(25);
  expect(healed - hurt).toBeLessThanOrEqual(31);
  expect(h.host.setSetting("ShieldRegenDelayInSeconds", "300")).toBe("");
  h.run(1000);
  expect(field().left).toBeGreaterThanOrEqual(healed);
  expect(field().left).toBeLessThanOrEqual(healed + 3);
});

test("a custom radius limit can be reached and caps a running shield", () => {
  const { h, ada, ref } = standing(20);
  useDevice(h, ada, ref, 0);
  h.run(300);
  expect(panelOf(ada)).not.toBeNull();
  expect(h.host.setSetting("TekShieldMaxRadius", "20")).toBe("");
  h.run(300);
  const row = panelOf(ada)?.rows.find((r) => r.type === ROW_NUMBER);
  expect(row?.type === ROW_NUMBER ? row.max : null).toBe(200);
  useDevice(h, ada, ref, 2, 200);
  h.run(15000);
  const field = () => fieldAt(h, ref)!;
  expect(field().now).toBe(20);
  expect(h.host.setSetting("TekShieldMaxRadius", "10")).toBe("");
  h.run(1000);
  expect(field().radius).toBe(10);
  expect(field().now).toBeGreaterThan(18);
  expect(field().now).toBeLessThan(20);
  expect(h.host.devices.at(ref)!.bag.radius).toBe(10);
  useDevice(h, ada, ref, 2, 200);
  h.run(11000);
  expect([field().now, field().state]).toEqual([10, "up"]);
  expect(h.host.setSetting("TekShieldMinRadius", "15")).toBe("");
  h.run(1500);
  expect(field().radius).toBe(10);
});

test("a shrinking dome reserves its space until its wall clears it", () => {
  const { h, ada, at } = camp({ items: { piece_tek_shield: 2 }, rules: FAST, host: { modules: [tekshield] } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 20);
  h.run(11000);
  useDevice(h, ada, ref, 2, 300);
  h.run(25000);
  expect(fieldAt(h, ref)?.now).toBe(30);
  expect(h.host.setSetting("TekShieldMaxRadius", "9")).toBe("");
  h.run(600);
  put(h, ada, { x: at.x + 26, z: at.z });
  expect(() => setDown(h, ada, "core:piece_tek_shield", 0, 4)).toThrow();
  h.run(14000);
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
});

test("a broken shield shows its cooldown before asking for element", () => {
  const { h, ada, ref } = standing();
  h.host.fieldEngine.breakRow(fieldAt(h, ref)!.id, 0);
  h.run(500);
  useDevice(h, ada, ref, 0);
  h.run(300);
  const row = panelOf(ada)?.rows[0];
  expect(row?.type === ROW_TEXT ? row.text : "").toContain("Broken");
});

test("a lower radius limit reaches a saved dome when the server resumes", () => {
  const { h, ada } = camp({ save: true, items: { piece_tek_shield: 1 }, rules: FAST, host: { modules: [tekshield] } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 5);
  h.run(11000);
  useDevice(h, ada, ref, 2, 90);
  h.run(4000);
  expect(fieldAt(h, ref)?.now).toBe(9);
  expect(h.host.setSetting("TekShieldMaxRadius", "7")).toBe("");
  const next = restart(h);
  next.run(3000);
  expect(fieldAt(next, ref)?.now).toBe(7);
  expect(next.host.devices.at(ref)!.bag.radius).toBe(7);
  next.host.shutdown();
});

test("a switch on the break tick cannot replace a shield during its cooldown", () => {
  const { h, me, ref } = standing();
  const { fieldEngine, devices } = h.host;
  fieldEngine.breakRow(fieldAt(h, ref)!.id, 0);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 5);
  devices.act(me, ref, 1, 0, "");
  devices.act(me, ref, 1, 0, "");
  devices.step();
  fieldEngine.step();
  h.run(1000);
  expect(h.host.devices.at(ref)!.bag.downUntil).toBeGreaterThan(h.world.tick);
  expect(fieldAt(h, ref)?.state).not.toBe("up");
});

test("panel changes share one timer while a shield waits to rise", () => {
  let timers = 0;
  const { h, ada, ref } = standing(5, {
    ...tekshield,
    setup(m) {
      tekshield.setup({ ...m, after(ticks, fn) {
        timers++;
        return m.after(ticks, fn);
      } });
    },
  });
  h.host.fieldEngine.breakRow(fieldAt(h, ref)!.id, 0);
  h.run(300);
  useDevice(h, ada, ref, 2, 90);
  useDevice(h, ada, ref, 3);
  useDevice(h, ada, ref, 4, 1);
  h.run(300);
  expect(fieldAt(h, ref)?.radius).toBe(9);
  expect(timers).toBe(1);
});
