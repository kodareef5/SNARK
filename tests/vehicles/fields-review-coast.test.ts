// Adversarial review of fields: a car is held to the shells only while someone drives it (server/players.ts sets the
// shells round a driven body's step). One its driver has left coasts on through server/urban.ts, which never asks them,
// and carries whoever sits in it.

import { expect, test } from "bun:test";
import { BTN_USE } from "../../shared/sim/character.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { camp, pilot, pos, press, put, ride, survivor, until, vehicle } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

const R = 12;

test("a car left by its driver short of a stranger's shell does not coast into it with its passenger", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  const car = vehicle(h, ada, "compact", { at: { x: at.x, z: at.z }, yaw: 0, drive: true });
  // Bob, of another tribe than the shell's, sits beside her.
  const bob = survivor(h, "bob", { god: true });
  const def = h.reg.vehicle[h.world.ents.kind[car.e]!]!;
  const door = [0, 0, 0];
  h.host.urban.door(car.e, def.seats.find((s) => !s.driver)!, h.reg.move[h.reg.index.get("core:survivor")!]!.radius, door);
  put(h, bob, { x: door[0]!, z: door[2]! });
  ride(h, bob, car.e);
  const centre = { x: at.x, y: at.y + 1, z: at.z + 70 + R };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  // She drives at the shell and gets out 30 m short of it, at speed.
  pilot(h, ada).moveZ = 1;
  expect(until(h, () => centre.z - R - pos(h, car.e).z < 30, 20)).toBe(true);
  pilot(h, ada).moveZ = 0;
  pilot(h, ada).buttons |= BTN_USE;
  h.run((1000 / TICK_RATE) * 3);
  pilot(h, ada).buttons &= ~BTN_USE;
  expect(until(h, () => ada.driving === -1, 3)).toBe(true);
  const speed = Math.hypot(h.world.ents.vx[car.e]!, h.world.ents.vz[car.e]!);
  expect(speed).toBeGreaterThan(8);
  h.run(8000);
  // Bob gets out where the car came to rest.
  press(h, bob, BTN_USE);
  expect(until(h, () => h.world.ents.seat[h.ent(bob)] === 0, 5)).toBe(true);
  const c = pos(h, car.e), b = pos(h, bob);
  expect(Math.hypot(b.x - centre.x, b.z - centre.z)).toBeGreaterThan(R);
  expect(Math.hypot(c.x - centre.x, c.z - centre.z)).toBeGreaterThan(R);
});
