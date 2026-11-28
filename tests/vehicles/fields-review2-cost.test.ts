// Adversarial review of fields, round two: with no rows a question is one compare at its caller (shared/sim/fields.ts),
// but a vehicle nobody drives works out its riders, and with any row anywhere its standing over every row, each step.

import { expect, test } from "bun:test";
import { BTN_USE } from "../../shared/sim/character.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { camp, pilot, until, vehicle } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

/** Calls made while a car its driver left coasts for 3 s, with one shell `far` metres off, or none. */
function coast(far: number | null): { riders: number; standing: number } {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] }, god: true });
  const car = vehicle(h, ada, "compact", { at: { x: at.x, z: at.z }, yaw: 0, drive: true });
  if (far !== null) mod.heard.m!.fields.raise(strangerShell(at.x + far, at.y, at.z, 12));
  h.run(1000);
  pilot(h, ada).moveZ = 1;
  h.run(3000);
  pilot(h, ada).moveZ = 0;
  pilot(h, ada).buttons |= BTN_USE;
  h.run((1000 / TICK_RATE) * 3);
  pilot(h, ada).buttons &= ~BTN_USE;
  expect(until(h, () => ada.driving === -1, 3)).toBe(true);
  expect(Math.hypot(h.world.ents.vx[car.e]!, h.world.ents.vz[car.e]!)).toBeGreaterThan(2);
  const urban = h.host.urban, engine = h.host.fieldEngine;
  const count = { riders: 0, standing: 0 };
  const riders = urban.riders.bind(urban), standing = engine.riddenStanding.bind(engine);
  urban.riders = (e) => (count.riders++, riders(e));
  engine.riddenStanding = (team, r) => (count.standing++, standing(team, r));
  h.run(3000);
  return count;
}

test("a coasting car asks nothing of the fields on a map with none", () => {
  expect(coast(null).riders).toBe(0);
});

test("a coasting car works out no standing for a shell 100 m off", () => {
  expect(coast(-100).standing).toBe(0);
});
