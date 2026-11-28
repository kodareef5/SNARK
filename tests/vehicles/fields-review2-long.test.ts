// Adversarial review of fields, round two: a vehicle meets a shell as a sphere as wide as its half length
// (shared/sim/vehicle-body.ts fieldHull), but the shells it is asked about are gathered by its body radius
// (shared/sim/fields.ts bodyFields). A long vehicle at a crawl is already across when the shell is first gathered.

import { expect, test } from "bun:test";
import { camp, pilot, pos, vehicle } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

function crawl(kind: string) {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  const car = vehicle(h, ada, kind, { at: { x: at.x, z: at.z }, yaw: 0, drive: true });
  const spec = h.reg.vehicle[h.world.ents.kind[car.e]!]!.spec as { halfLength: number };
  const p0 = pos(h, car.e);
  // The shell's near side 3 m beyond the hull's sphere.
  const centre = { x: p0.x, y: p0.y, z: p0.z + spec.halfLength + 3 + R };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  // Forward at walking pace, as one noses up to a wall.
  let nearest = Infinity;
  for (let k = 0; k < 300; k++) {
    const v = Math.hypot(h.world.ents.vx[car.e]!, h.world.ents.vz[car.e]!);
    pilot(h, ada).moveZ = v < 1.5 ? 1 : 0;
    h.run(100);
    const p = pos(h, car.e);
    nearest = Math.min(nearest, Math.hypot(p.x - centre.x, p.z - centre.z));
  }
  pilot(h, ada).moveZ = 0;
  h.run(1000);
  const end = pos(h, car.e);
  return { travelled: end.z - p0.z, nearest, hull: spec.halfLength };
}

test("a bus crawling at a stranger's shell stops outside it, not through it", () => {
  const t = crawl("bus");
  expect(t.travelled).toBeGreaterThan(1);
  expect(t.nearest).toBeGreaterThan(R + t.hull - 0.5);
});

test("a compact crawling at a stranger's shell stops outside it", () => {
  const t = crawl("compact");
  expect(t.travelled).toBeGreaterThan(1);
  expect(t.nearest).toBeGreaterThan(R + t.hull - 0.5);
});
