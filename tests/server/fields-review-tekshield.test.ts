// Adversarial review of the tek shield module (modules/tekshield.ts): its rules against its own panel.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { DMG_ENERGY, DMG_EXPLOSIVE } from "../../shared/sim/damage.ts";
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
