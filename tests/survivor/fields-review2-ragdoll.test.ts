// Adversarial review of fields, round two: a ragdoll's bones are held to the shells as balls of their own small radii
// (shared/anim/ragdoll.ts shells), and the body gets up where its ragdoll lay. A walker is held a capsule's radius out.

import { expect, test } from "bun:test";
import { camp, pilot, pos, record, until } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

test("a survivor thrown against a stranger's shell cannot then walk into it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  const e = h.ent(ada);
  const centre = { x: at.x, y: at.y + 1, z: at.z + 1.5 + R };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  expect(record(h, ada).team).not.toBe(7);
  expect(h.host.falls.knock(e, 0, 1, 8, 3, 0, 0, 0)).toBe(true);
  expect(until(h, () => !h.host.falls.isDown(e), 10)).toBe(true);
  h.run(500);
  // Up again, she walks on at the middle.
  const p = pilot(h, ada);
  const here = pos(h, ada);
  expect(Math.hypot(here.x - centre.x, here.z - centre.z)).toBeGreaterThan(R);
  p.yaw = Math.atan2(centre.x - here.x, centre.z - here.z);
  p.pitch = 0;
  p.moveZ = 1;
  let nearest = Infinity;
  for (let k = 0; k < 40; k++) {
    h.run(100);
    const q = pos(h, ada);
    nearest = Math.min(nearest, Math.hypot(q.x - centre.x, q.z - centre.z));
  }
  p.moveZ = 0;
  expect(nearest).toBeGreaterThan(R);
});
