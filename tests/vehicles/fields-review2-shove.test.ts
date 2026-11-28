// Adversarial review of fields, round two: a car nobody drives is stepped against the shells (server/urban.ts), but the
// contact between two vehicles (server/vehicle-contacts.ts) sets both where it resolves them and never asks the shells.

import { expect, test } from "bun:test";
import { camp, pilot, pos, vehicle } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

test("a parked car shoved by another is not pushed into a stranger's shell", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  const parked = vehicle(h, ada, "compact", { at: { x: at.x, z: at.z + 12 }, yaw: 0 });
  const p = pos(h, parked.e);
  const hull = (h.reg.vehicle[h.world.ents.kind[parked.e]!]!.spec as { halfLength: number }).halfLength;
  // The parked car's sphere half a metre short of the shell.
  const centre = { x: p.x, y: p.y, z: p.z + hull + 0.5 + R };
  vehicle(h, ada, "compact", { at: { x: at.x, z: at.z }, yaw: 0, drive: true });
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  pilot(h, ada).moveZ = 1;
  let nearest = Infinity;
  for (let k = 0; k < 80; k++) {
    h.run(100);
    const q = pos(h, parked.e);
    nearest = Math.min(nearest, Math.hypot(q.x - centre.x, q.z - centre.z));
  }
  pilot(h, ada).moveZ = 0;
  expect(pos(h, parked.e).z).toBeGreaterThan(p.z + 0.2);
  expect(nearest).toBeGreaterThan(R + hull - 0.5);
});
