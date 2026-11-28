// Cross review of the device features: what a tribe merge does to a shield, a pad and a turret together. Meant to fail
// on the code under review.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, pos, put, record, survivor, walk } from "../kit/kit.ts";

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
