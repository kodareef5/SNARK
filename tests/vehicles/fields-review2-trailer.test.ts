// Adversarial review of fields, round two: a trailer on a fifth wheel is held to the shells gathered round its tractor
// (shared/sim/vehicle-body.ts stepHitchedBodies), not round itself, so one backed into a shell meets none of them.

import { expect, test } from "bun:test";
import { camp, pilot, pos, vehicle } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

test("a trailer backed at a stranger's shell is held outside it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  const semi = vehicle(h, ada, "semi", { at: { x: at.x, z: at.z }, yaw: 0, drive: true });
  const trailer = h.host.spawnVehicle("core:air_trailer", at.x, at.z - 2.6 - 3.75 - 1.2, 0, 0);
  h.run(500);
  pilot(h, ada).moveZ = -0.4;
  for (let i = 0; i < 60 && h.host.hitches.trailerOf(semi.e) < 0; i++) h.run(100);
  pilot(h, ada).moveZ = 0;
  expect(h.host.hitches.trailerOf(semi.e)).toBe(trailer);
  h.run(2000);
  const hull = (h.reg.vehicle[h.world.ents.kind[trailer]!]!.spec as { halfLength: number }).halfLength;
  const t0 = pos(h, trailer);
  // The shell's near side a metre behind the trailer's sphere.
  const centre = { x: t0.x, y: t0.y, z: t0.z - hull - 1 - R };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  let nearest = Infinity;
  for (let k = 0; k < 200; k++) {
    const v = Math.hypot(h.world.ents.vx[semi.e]!, h.world.ents.vz[semi.e]!);
    pilot(h, ada).moveZ = v < 1.5 ? -0.6 : 0;
    h.run(100);
    const p = pos(h, trailer);
    nearest = Math.min(nearest, Math.hypot(p.x - centre.x, p.z - centre.z));
  }
  pilot(h, ada).moveZ = 0;
  expect(t0.z - pos(h, trailer).z).toBeGreaterThan(0.5);
  expect(nearest).toBeGreaterThan(R + hull - 0.5);
});
