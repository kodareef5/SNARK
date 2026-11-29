// TekShieldUnbreakable and TekShieldGeneratorHealth: a shield whose pool never runs out, and its generator's health,
// both changed while the server runs.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import type { Source } from "../../server/combat.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { DMG_EXPLOSIVE } from "../../shared/sim/damage.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp } from "../kit/kit.ts";

const FAST = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldElementPerHourMin: 360, TekShieldElementPerHourMax: 720 } as const;

function standing() {
  const c = camp({ items: { piece_tek_shield: 1 }, rules: FAST, host: { modules: [tekshield] } });
  const ref = setDown(c.h, c.ada, "core:piece_tek_shield", 0, 4);
  c.h.host.items.mint(c.h.host.fixtures.ensure(ref), c.h.reg.index.get("core:element")!, 5);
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
