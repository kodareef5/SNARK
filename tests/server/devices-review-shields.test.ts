// Cross review of the device features: a shield through a tribe merge, and through live and restarted settings. Meant
// to fail on the code under review.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, pos, put, record, restart, survivor, walk } from "../kit/kit.ts";

const FAST = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0 } as const;

function fieldAt(h: Harness, ref: number): FieldView | null {
  const id = h.host.devices.at(ref)!.id;
  return h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!).find((f) => f.device === id) ?? null;
}

test("a shield's dome passes its owner after she joins a tribe", () => {
  const { h, ada, at } = camp({ items: { piece_tek_shield: 1 }, rules: FAST, host: { modules: [tekshield] } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 5);
  h.run(11000);
  const mid = h.host.devices.at(ref)!;
  expect(fieldAt(h, ref)?.state).toBe("up");
  // Bob founds a tribe and ada joins it: her generator becomes the tribe's.
  const bob = survivor(h, "bob", { at: { x: at.x + 2, z: at.z } });
  expect(h.say(bob, 'tribe create "Blues"')[0]).toContain("You founded");
  h.say(bob, "tribe invite ada");
  expect(h.say(ada, "tribe accept")[0]).toContain("You joined");
  h.run(500);
  expect(h.host.devices.at(ref)!.team).toBe(record(h, ada).team);
  // She walks home from 20 m out and is let in.
  put(h, ada, { x: mid.x, z: mid.z - 20 });
  walk(h, ada, { x: mid.x, z: mid.z - 2.5 }, 6);
  expect(Math.hypot(pos(h, ada).x - mid.x, pos(h, ada).z - mid.z)).toBeLessThan(6);
  expect(fieldAt(h, ref)!.owner).toBe(record(h, ada).team);
});

test("control: with no merge she walks into her own dome", () => {
  const { h, ada } = camp({ items: { piece_tek_shield: 1 }, rules: FAST, host: { modules: [tekshield] } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 5);
  h.run(11000);
  const mid = h.host.devices.at(ref)!;
  put(h, ada, { x: mid.x, z: mid.z - 20 });
  walk(h, ada, { x: mid.x, z: mid.z - 2.5 }, 6);
  expect(Math.hypot(pos(h, ada).x - mid.x, pos(h, ada).z - mid.z)).toBeLessThan(6);
});

test("a live change to TekShieldTakes and TekShieldHealth reaches a standing shield", () => {
  const { h, ada } = camp({ items: { piece_tek_shield: 1 }, rules: FAST, host: { modules: [tekshield] } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 5);
  h.run(11000);
  expect(fieldAt(h, ref)?.takes).toEqual([0, 0, 0, 1, 1, 1]);
  h.say(ada, "setting TekShieldTakes 0,0,1,1,1,1");
  h.say(ada, "setting TekShieldHealth 5000");
  h.run(1000);
  expect([h.host.rules.words("TekShieldTakes"), h.host.rules.num("TekShieldHealth")]).toEqual([["0", "0", "1", "1", "1", "1"], 5000]);
  expect([fieldAt(h, ref)!.takes, fieldAt(h, ref)!.pool]).toEqual([[0, 0, 1, 1, 1, 1], 5000]);
});

test("a changed TekShieldHealth reaches a shield that stood before it, at least by the next start", () => {
  const { h, ada } = camp({ save: true, items: { piece_tek_shield: 1 }, rules: FAST, host: { modules: [tekshield] } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 5);
  h.run(11000);
  h.say(ada, "setting TekShieldHealth 5000");
  const next = restart(h);
  next.run(1000);
  expect(next.host.rules.num("TekShieldHealth")).toBe(5000);
  expect(fieldAt(next, ref)!.pool).toBe(5000);
  next.host.shutdown();
});
