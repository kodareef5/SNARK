// A boat its driver left adrift meets a stranger's shell as a car does: urban steps it with its riders' standing.

import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_USE } from "../../shared/sim/character.ts";
import { camp, pilot, pos, until, vehicle } from "../kit/kit.ts";
import { pond } from "../kit/places.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

test("a boat left moving by its driver does not drift into a stranger's shell", () => {
  const mod = fieldsModule();
  const place = pond();
  const { h, ada } = camp({ place, host: { modules: [mod.def] }, god: true });
  const boat = vehicle(h, ada, "jon_boat", { at: { x: place.water.x, z: place.water.z }, yaw: 0, drive: true });
  const start = pos(h, boat.e);
  const R = 10;
  const centre = { x: start.x, y: 0, z: start.z + 45 + R };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, R));
  h.run(1000);
  pilot(h, ada).moveZ = 1;
  until(h, () => centre.z - R - pos(h, boat.e).z < 25, 20);
  pilot(h, ada).moveZ = 0;
  pilot(h, ada).buttons |= BTN_USE;
  h.run((1000 / TICK_RATE) * 3);
  pilot(h, ada).buttons &= ~BTN_USE;
  until(h, () => ada.driving === -1, 3);
  h.run(12000);
  const b = pos(h, boat.e);
  expect(Math.hypot(b.x - centre.x, b.z - centre.z)).toBeGreaterThan(R);
});
