// The tek shield module (modules/tekshield.ts): a generator raises its tribe's dome while powered and fed, burns element
// by its size on a lazy clock, keeps through a restart, and is held to the caps, the spacing and its panel.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import { loadModules } from "../../server/events/load.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { FIELD_BAR_OUT } from "../../shared/sim/field-flags.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { camp, count, put, restart, survivor, type CampOptions } from "../kit/kit.ts";
import type { Harness } from "../fixtures/net.ts";

const ELEMENT = "core:element";
const FAST = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldElementPerHourMin: 360, TekShieldElementPerHourMax: 720 } as const;

function shieldCamp(o: CampOptions = {}) {
  return camp({ items: { piece_tek_shield: 3 }, ...o, rules: { ...FAST, ...o.rules }, host: { ...o.host, modules: [tekshield] } });
}

/** The one field of a device at `ref`, as the engine holds it. */
function fieldAt(h: Harness, ref: number): FieldView | null {
  const id = h.host.devices.at(ref)!.id;
  return h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!).find((f) => f.device === id) ?? null;
}

const feed = (h: Harness, ref: number, n: number): void => void h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get(ELEMENT)!, n);
const held = (h: Harness, ref: number): number => h.host.items.inv(h.host.fixtures.ensure(ref)).total(h.reg.index.get(ELEMENT)!);

test("a shield with no element stays down, and rises once fed", () => {
  const { h, ada } = shieldCamp();
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.run(500);
  expect(fieldAt(h, ref)?.state).toBe("down");
  feed(h, ref, 2);
  h.run(11000);
  expect(fieldAt(h, ref)?.state).toBe("up");
  expect(held(h, ref)).toBe(1);
});

test("element burns on the lazy clock as a tick by tick count would", () => {
  const { h, ada } = shieldCamp();
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 6);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  expect(f.state).toBe("up");
  // A count stepped every tick from the same start: a piece burns down by a tick's share, and the next is taken at 0.
  const per = 10 * TICK_RATE;
  let stock = held(h, ref);
  let piece = (f.fuel * TICK_RATE) / per - stock;
  let most = 0;
  for (let s = 0; s < 35; s++) {
    for (let k = 0; k < TICK_RATE; k++) {
      h.server.tick();
      piece -= 1 / per;
      if (piece <= 1e-9 && stock > 0) {
        stock--;
        piece += 1;
      }
    }
    most = Math.max(most, Math.abs(held(h, ref) - stock));
  }
  expect(most).toBeLessThanOrEqual(1);
  expect(held(h, ref)).toBe(stock);
  expect(held(h, ref)).toBeLessThan(5);
});

test("a resize re-times the burn: a larger shield eats faster", () => {
  const { h, ada } = shieldCamp();
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 20);
  h.run(11000);
  const small = fieldAt(h, ref)!.fuel;
  expect(useDevice(h, ada, ref, 2, 375)).toBe(RESULT_OK);
  h.run(500);
  const big = fieldAt(h, ref)!;
  expect(big.radius).toBe(37.5);
  expect(big.fuel).toBeLessThan(small * 0.6);
});

test("a shield keeps its pool and fuel through a restart", () => {
  const { h, ada } = shieldCamp({ save: true });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 5);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  h.host.fieldEngine.hit(f.id, 1000, 0);
  h.run(6000);
  const left = fieldAt(h, ref)!;
  const next = restart(h);
  survivor(next, "ada");
  next.run(200);
  const after = fieldAt(next, ref)!;
  expect([after.id, after.state, after.left, after.radius]).toEqual([left.id, "up", left.left, left.radius]);
  expect(Math.abs(after.fuel - left.fuel)).toBeLessThan(15);
  next.host.shutdown();
});

test("tribe cap and spacing refuse a second shield", () => {
  const { h, ada, at } = shieldCamp({ rules: { TekShieldsPerTribe: 1 } });
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
  put(h, ada, { x: at.x + 40, z: at.z });
  expect(() => setDown(h, ada, "core:piece_tek_shield", 0, 4)).toThrow();
  expect(count(h, ada, "piece_tek_shield")).toBe(2);
});

test("shields closer than the spacing are refused", () => {
  const { h, ada, at } = shieldCamp();
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
  expect(() => setDown(h, ada, "core:piece_tek_shield", 4, 0)).toThrow();
  put(h, ada, { x: at.x + 30, z: at.z });
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
});

test("the panel switch takes the dome down and puts it up again", () => {
  const { h, ada } = shieldCamp();
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 5);
  h.run(11000);
  expect(useDevice(h, ada, ref, 0)).toBe(RESULT_OK);
  h.run(300);
  expect(h.host.devices.openFor(h.client(ada)!.pid)).toBe(h.host.devices.at(ref)!.id);
  expect(useDevice(h, ada, ref, 1)).toBe(RESULT_OK);
  h.run(300);
  expect(fieldAt(h, ref)).toBeNull();
  expect(useDevice(h, ada, ref, 1)).toBe(RESULT_OK);
  h.run(300);
  expect(fieldAt(h, ref)?.state).toBe("up");
});

test("ModulesOff leaves the tek shield module out", async () => {
  const on = (await loadModules([], "")).map((d) => d.name);
  const off = (await loadModules([], "", "tekshield")).map((d) => d.name);
  expect(on).toContain("tekshield");
  expect(off).not.toContain("tekshield");
});

test("the [TekShields] rows reach the field a shield raises", () => {
  const { h, ada } = shieldCamp({
    rules: { TekShieldHealth: 5000, TekShieldTakes: "0,0,1,1,1,1", ShieldRegenDelayInSeconds: 20, TekShieldRegenPerSecond: 7, TekShieldMinRadius: 9, TekShieldMaxRadius: 30, TekShieldTrapsEnemies: true, TekShieldEjectsOnLogin: false, TekShieldResizeMetresPerSecond: 3 },
  });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  expect([f.pool, f.takes, f.regenDelay, f.regen, f.radius, f.eject]).toEqual([5000, [0, 0, 1, 1, 1, 1], 20, 7, 9, false]);
  expect(f.flags & FIELD_BAR_OUT).toBe(FIELD_BAR_OUT);
  // Grown to the largest at 3 m a second.
  expect(useDevice(h, ada, ref, 2, 300)).toBe(RESULT_OK);
  h.run(3000);
  const t = h.host.combat.fields.table;
  expect(t.radiusAt(f.id, h.world.tick)).toBeGreaterThan(14);
  expect(t.radiusAt(f.id, h.world.tick)).toBeLessThan(20);
});

test("a broken shield rises after ShieldRespawnDelayInSeconds, its generator wounded", () => {
  const { h, ada } = shieldCamp({ rules: { ShieldRespawnDelayInSeconds: 5 } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  h.host.fieldEngine.breakRow(f.id, 0);
  h.run(500);
  expect(fieldAt(h, ref)!.state).toBe("down");
  const t = h.world.structs.chunks[ref >>> 16]!;
  expect(t.hp[ref & 65535]).toBe(Math.floor(h.reg.maxHp[t.kind[ref & 65535]!]! * 0.1));
  // Its element went with the break: it rises again once fed.
  expect(held(h, ref)).toBe(0);
  feed(h, ref, 2);
  h.run(16000);
  expect(fieldAt(h, ref)!.state).toBe("up");
});

test("TekShieldBreaksGenerator takes the generator with the shield", () => {
  const { h, ada } = shieldCamp({ rules: { TekShieldBreaksGenerator: true } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  h.host.fieldEngine.breakRow(fieldAt(h, ref)!.id, 0);
  h.run(500);
  expect(h.host.devices.at(ref)).toBeNull();
  expect(h.host.fieldEngine.rows()).toEqual([]);
});

test("MaxTekShields holds the map's count, MinShieldPlacementDistanceInFoundations the spacing", () => {
  const { h, ada, at } = shieldCamp({ rules: { MaxTekShields: 1, MinShieldPlacementDistanceInFoundations: 2 } });
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
  put(h, ada, { x: at.x + 12, z: at.z });
  expect(() => setDown(h, ada, "core:piece_tek_shield", 0, 4)).toThrow();
});

test("a tek shield whose field would overlap another's is refused", () => {
  const { h, ada, at } = shieldCamp({ rules: { MinShieldPlacementDistanceInFoundations: 0 } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  expect(useDevice(h, ada, ref, 2, 300)).toBe(RESULT_OK);
  h.run(30000);
  put(h, ada, { x: at.x + 32, z: at.z });
  expect(() => setDown(h, ada, "core:piece_tek_shield", 0, 4)).toThrow();
  put(h, ada, { x: at.x + 40, z: at.z });
  setDown(h, ada, "core:piece_tek_shield", 0, 4);
});
