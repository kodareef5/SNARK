// Cross review of the device features: a restart with them in use. Meant to fail on the code under review.

import { expect, test } from "bun:test";
import { MOUNT } from "../../server/mounts.ts";
import { held, turret, turretCamp, type Turret } from "../fixtures/turrets.ts";
import type { Harness } from "../fixtures/net.ts";
import { id, put, restart, survivor, until } from "../kit/kit.ts";

/** Rounds a turret holds as its record says: its magazine and its inventory. */
const rounds = (h: Harness, t: Turret): number => {
  const rec = h.host.fixtures.find(t.ref)!;
  return (rec.part(MOUNT)?.magazine ?? 0) + h.host.items.inv(rec).total(id("core:round_advanced_rifle"));
};

test("a turret stopped mid-fight comes back with the rounds it had", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", save: true });
  const bob = survivor(h, "bob", { at: { x: at.x + 100, z: at.z }, tribe: "Blues", god: true });
  const t = turret(h, ada, 0, 3);
  put(h, bob, { x: at.x + 12, z: at.z + 3 });
  expect(until(h, () => h.host.mounts.api().get(t.id)?.state === "firing", 5)).toBe(true);
  h.run(2400);
  const before = held(h, t).magazine + held(h, t).stored;
  expect(before).toBeLessThan(200);
  const next = restart(h);
  next.run(500);
  expect(rounds(next, { ...t, rec: next.host.fixtures.find(t.ref)! })).toBe(before);
  next.host.shutdown();
});
