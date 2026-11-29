import { expect, test } from "bun:test";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { fired, turret, turretCamp } from "../fixtures/turrets.ts";
import { put, survivor, until } from "../kit/kit.ts";

test("switching off a firing turret releases its target and stops its shots", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 100, z: at.z }, tribe: "Blues", god: true });
  const t = turret(h, ada, 0, 3);
  put(h, bob, { x: at.x + 12, z: at.z + 3 });
  expect(until(h, () => fired(h, t) > 0, 5)).toBe(true);
  expect(useDevice(h, ada, t.ref, 8, 0)).toBe(RESULT_OK);
  expect(until(h, () => h.host.mounts.view(t.id)?.enabled === false, 2)).toBe(true);
  const spent = fired(h, t);
  h.run(2000);
  expect(h.host.mounts.hotCount).toBe(0);
  expect(h.host.mounts.view(t.id)?.target).toBe(-1);
  expect(fired(h, t)).toBe(spent);
  expect(useDevice(h, ada, t.ref, 8, 1)).toBe(RESULT_OK);
  expect(until(h, () => fired(h, t) > spent, 5)).toBe(true);
});
