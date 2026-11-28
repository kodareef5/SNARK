// A vehicle against a shell that bars it: it meets the shell as a sphere about it, stops outside, says it was blocked,
// and its driver's client predicts it; its own tribe drives through.

import { expect, test } from "bun:test";
import { camp, pilot, pos, record, vehicle } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

function drive(own: boolean) {
  const mod = fieldsModule();
  const c = camp({ host: { modules: [mod.def] } });
  const car = vehicle(c.h, c.ada, "compact", { drive: true, yaw: 0 });
  const at = pos(c.h, car.e);
  const centre = { x: at.x, y: at.y, z: at.z + 30 };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, 12, own ? { owner: record(c.h, c.ada).team } : {}));
  c.h.run(1000);
  const before = c.ada.stats.corrections;
  pilot(c.h, c.ada).moveZ = 1;
  c.h.run(6000);
  pilot(c.h, c.ada).moveZ = 0;
  c.h.run(500);
  const end = pos(c.h, car.e);
  return { ...c, car, centre, end, corrections: c.ada.stats.corrections - before, d: Math.hypot(end.x - centre.x, end.z - centre.z) };
}

test("a car driven at a stranger's shell stops outside it, predicted", () => {
  const t = drive(false);
  expect(t.end.z).toBeLessThan(t.centre.z - 12);
  expect(t.d).toBeGreaterThan(12);
  expect(t.corrections).toBe(0);
});

test("a car of the shell's own tribe drives through it", () => {
  const t = drive(true);
  expect(t.end.z).toBeGreaterThan(t.centre.z + 12);
});
