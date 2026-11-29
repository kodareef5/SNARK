// Adversarial review of fields, round two: VEHICLE_INSPECT opens a vehicle's storage by reach and sight alone
// (server/vehicle-service.ts target), so a car parked inside a tribe's shell is opened from outside it.

import { expect, test } from "bun:test";
import { makeHandle } from "../../shared/ids.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, CMD_VEHICLE, VEHICLE_INSPECT } from "../../shared/net/protocol.ts";
import { camp, count, id, pos, put, record, send, survivor, vehicle } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

test("a car parked inside a tribe's shell is not opened from outside it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] } });
  const car = vehicle(h, ada, "compact", { at: { x: at.x, z: at.z + 10 }, yaw: 0 });
  h.host.items.mint(car.rec, id("stone"), 10);
  const p = pos(h, car.e);
  // Her tribe's shell, its edge a metre behind the car's middle.
  const centre = { x: p.x, y: p.y, z: p.z + R - 1 };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R, { owner: record(h, ada).team }));
  put(h, ada, { x: at.x + 40, z: at.z });
  h.run(1000);
  // Bob, a stranger, stands outside the shell 4 m behind the car.
  const bob = survivor(h, "bob", { at: { x: p.x, z: p.z - 4 } });
  h.run(500);
  const b = pos(h, bob);
  expect(Math.hypot(b.x - centre.x, b.z - centre.z)).toBeGreaterThan(R);
  send(h, bob, CMD_VEHICLE, (w) => (w.u8(VEHICLE_INSPECT), w.u32(makeHandle(car.e, h.world.ents.gen[car.e]!))));
  const c = h.client(bob)!;
  if (c.open !== 0) send(h, bob, CMD_MOVE, (w) => (w.bits(BOX_OPEN, 1), w.varint(0), w.bits(BOX_SELF, 1), w.varint(10), w.u16(0), w.u16(id("stone"))));
  expect([c.open !== 0, count(h, bob, "stone")]).toEqual([false, 0]);
});
