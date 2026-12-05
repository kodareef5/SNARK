// A boat its driver left adrift meets a stranger's shell as a car does: urban steps it with its riders' standing. A dry
// shell holds the water off a boat or a car inside it.

import { expect, test } from "bun:test";
import { ASPHALT, COMPACT } from "../../content/vehicles/compact.ts";
import { BOAT as spec } from "../../content/vehicles/boat-spec.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { boatRestY, createBoat, stepBoat } from "../../shared/sim/boat.ts";
import { BTN_USE } from "../../shared/sim/character.ts";
import { FIELD_DRY, OWNER_WORLD } from "../../shared/sim/field-flags.ts";
import { FIELD_LEAD, Fields, RULE_ALL } from "../../shared/sim/fields.ts";
import type { BoatVehicleDefinition } from "../../shared/sim/vehicle.ts";
import { createVehicle, stepVehicle } from "../../shared/sim/vehicle-chassis.ts";
import { StaticBoatWorld } from "../../shared/world/boat.ts";
import { Heightfield } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { StaticVehicleWorld } from "../../shared/world/vehicle.ts";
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

const boatDef: BoatVehicleDefinition = { id: "test:boat", movement: "boat", spec, seats: [], doors: [], wheels: [], actionTicks: 1, beltline: 1.36 };
const helm = { throttle: 0, steer: 0, neutral: false, pilot: true };

/** Sea at 0 over a seabed at -6, with a dry shell of 20 m standing on the seabed at (128, -6, 128) through the surface. */
function bubbleBay() {
  const dims = { chunksX: 4, chunksZ: 4 }, hf = new Heightfield(dims, 2, -64, 1 / 256);
  hf.heights.fill(Math.round((-6 + 64) * 256)); hf.seaLevel = 0;
  const f = new Fields(4, 4);
  f.add(128, -6, 128, 20, OWNER_WORLD, RULE_ALL, FIELD_DRY, -FIELD_LEAD);
  hf.dry = f;
  const raw = { hf, structs: new StructureStore(dims, new Float32Array([0]), new Float32Array([0]), new Float32Array([0])) };
  return { hf, boats: new StaticBoatWorld(raw), cars: new StaticVehicleWorld(raw, () => ASPHALT) };
}

test("a boat inside a dry shell has no buoyancy and rests on the floor as ashore", () => {
  const rest = (ashore: boolean) => {
    const { hf, boats } = bubbleBay(), s = createBoat(spec, 128, boatRestY(spec, 0), 128);
    if (ashore) { hf.dry = null; hf.seaLevel = -100; }
    let step = stepBoat(s, helm, boatDef, boats);
    for (let i = 0; i < 300; i++) step = stepBoat(s, helm, boatDef, boats);
    return { y: s.y, water: step.water, immersion: step.immersion, grounded: s.grounded };
  };
  const inside = rest(false), ashore = rest(true);
  expect([inside.water, inside.immersion, inside.grounded]).toEqual([false, 0, true]);
  expect(inside.y).toBeCloseTo(ashore.y, 1);
  expect(inside.y).toBeLessThan(-5.5);
});

test("a boat half through a dry wall floats only on its points outside", () => {
  const { hf, boats } = bubbleBay(), edge = 128 + Math.sqrt(20 * 20 - 6 * 6);
  const wet = (dry: boolean): number => {
    hf.dry = dry ? hf.dry : null;
    return stepBoat(createBoat(spec, 128, boatRestY(spec, 0), edge), helm, boatDef, boats).immersion;
  };
  const half = wet(true), whole = wet(false);
  expect(half).toBeGreaterThan(whole * .2);
  expect(half).toBeLessThan(whole * .8);
});

test("a car inside a dry shell rests on the floor, and its engine runs", () => {
  const { hf, cars } = bubbleBay(), car = createVehicle(COMPACT, 128, -6, 120);
  for (let i = 0; i < 30; i++) stepVehicle(car, { throttle: 0, steer: 0, brake: 0, handbrake: false }, COMPACT, cars);
  expect(car.y).toBeCloseTo(-6, 0);
  for (let i = 0; i < 45; i++) stepVehicle(car, { throttle: 1, steer: 0, brake: 0, handbrake: false }, COMPACT, cars);
  expect([car.engineCondition, car.engineOn, car.flooding]).toEqual([1, true, 0]);
  expect(car.vz).toBeGreaterThan(3);
  // The same place with the shell gone drowns the engine.
  hf.dry = null;
  stepVehicle(car, { throttle: 1, steer: 0, brake: 0, handbrake: false }, COMPACT, cars);
  expect([car.engineCondition, car.engineOn]).toEqual([0, false]);
});
