// Adversarial review of fields, round two: a driven body's standing takes in its riders (server/fields.ts restand), but
// it is worked out again only when the table, the body, the driver's team, the permissions or the riders' pids change.
// A passenger who leaves the tribe in the back seat changes none of them.

import { expect, test } from "bun:test";
import { camp, pilot, pos, put, record, ride, survivor, vehicle } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

/** Nearest the car's middle came to the shell's, Ada driving at her tribe's shell with Bob in the back. */
function run(leaves: boolean): number {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true, tribe: "Reef" });
  const bob = survivor(h, "bob", { god: true, at: { x: at.x + 2, z: at.z }, ...(leaves ? { tribe: "Reef" } : {}) });
  expect(record(h, bob).team === record(h, ada).team).toBe(leaves);
  const car = vehicle(h, ada, "compact", { at: { x: at.x, z: at.z + 4 }, yaw: 0, drive: true });
  const def = h.reg.vehicle[h.world.ents.kind[car.e]!]!;
  const door = [0, 0, 0];
  h.host.urban.door(car.e, def.seats.find((s) => !s.driver)!, h.reg.move[h.reg.index.get("core:survivor")!]!.radius, door);
  put(h, bob, { x: door[0]!, z: door[2]! });
  ride(h, bob, car.e);
  expect(h.world.ents.seat[h.ent(bob)]).not.toBe(0);
  const p0 = pos(h, car.e);
  const centre = { x: p0.x, y: p0.y, z: p0.z + 30 };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R, { owner: record(h, ada).team }));
  h.run(1000);
  // Bob leaves Reef where he sits, and is a stranger to its shell.
  if (leaves) h.say(bob, "tribe leave");
  h.run(500);
  expect(record(h, bob).team).not.toBe(record(h, ada).team);
  expect(h.world.ents.seat[h.ent(bob)]).not.toBe(0);
  pilot(h, ada).moveZ = 1;
  let nearest = Infinity;
  for (let k = 0; k < 60; k++) {
    h.run(100);
    const p = pos(h, car.e);
    nearest = Math.min(nearest, Math.hypot(p.x - centre.x, p.z - centre.z));
  }
  pilot(h, ada).moveZ = 0;
  return nearest;
}

test("a car with a stranger in the back is held at its tribe's shell", () => {
  expect(run(false)).toBeGreaterThan(R);
});

test("a car is held at its tribe's shell once its passenger has left the tribe", () => {
  expect(run(true)).toBeGreaterThan(R);
});
