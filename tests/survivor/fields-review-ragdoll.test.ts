// Adversarial review of fields: a body knocked down and thrown as its ragdoll (server/falls.ts) is moved where the
// ragdoll goes, and nothing there asks the shells. It gets up where it came to rest.

import { expect, test } from "bun:test";
import { camp, pilot, pos, record, survivor, until, vehicle } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

test("a survivor thrown at a stranger's shell as a ragdoll stays outside it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  const e = h.ent(ada);
  // The shell's near side 1.5 m ahead of her.
  const centre = { x: at.x, y: at.y + 1, z: at.z + 1.5 + R };
  const id = mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  expect(typeof id).toBe("number");
  h.run(1000);
  expect(record(h, ada).team).not.toBe(7);
  // Knocked toward the shell at 8 m/s, as a car or a blast throws her.
  expect(h.host.falls.knock(e, 0, 1, 8, 3, 0, 0, 0)).toBe(true);
  expect(until(h, () => !h.host.falls.isDown(e), 10)).toBe(true);
  h.run(500);
  const p = pos(h, ada);
  const d = Math.hypot(p.x - centre.x, p.z - centre.z);
  expect(d).toBeGreaterThan(R);
});

test("a survivor run down by a car beside a stranger's shell gets up outside it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  const bob = survivor(h, "bob", { at: { x: at.x + 30, z: at.z - 40 } });
  const car = vehicle(h, bob, "compact", { at: { x: at.x, z: at.z - 40 }, yaw: 0, drive: true });
  // Ada stands 2.5 m short of the shell, in the car's path.
  const centre = { x: at.x, y: at.y + 1, z: at.z + 2.5 + R };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  let down = false;
  pilot(h, bob).moveZ = 1;
  h.run(8000, () => void (h.host.falls.isDown(h.ent(ada)) && (down = true)));
  pilot(h, bob).moveZ = 0;
  expect(until(h, () => !h.host.falls.isDown(h.ent(ada)), 10)).toBe(true);
  h.run(500);
  const p = pos(h, ada), c = pos(h, car.e);
  expect(down).toBe(true);
  // The car is held outside; she should be too.
  expect(Math.hypot(c.x - centre.x, c.z - centre.z)).toBeGreaterThan(R);
  expect(Math.hypot(p.x - centre.x, p.z - centre.z)).toBeGreaterThan(R);
});
