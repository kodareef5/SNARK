import { expect, test } from "bun:test";
import { COMPACT } from "../../content/vehicles/compact.ts";
import { crash, follow, gap, kerb, leaning, perched } from "../fixtures/car-crash-course.ts";

for (const [name, scenario, ticks] of [
  ["the tall wall at city speed", crash(20, 8), 120],
  ["the tall wall at highway speed", crash(35, 8), 120],
  ["the tall wall at sports-car speed", crash(60, 8), 150],
  ["a glancing hit at 30 degrees", crash(35, 8, 30), 200],
  ["a 20 cm kerb", crash(35, .2), 200],
  ["a 30 cm kerb", crash(35, .3), 200],
  ["a half-metre barrier", crash(35, .5), 200],
  ["a sideways hit on a kerb", crash(20, .3, 90, 0), 220],
  ["an 80 degree nose stand", leaning(-80, 0), 160],
  ["a 100 degree nose stand", leaning(-100, 0), 160],
  ["a 75 degree lean against a wall", leaning(0, 75), 100],
  ["a roof resting on a kerb edge", kerb(), 150],
] as const) test(name + " ends in a supported rest", () => {
  const result = follow(scenario, ticks);
  expect(result.longest).toBeLessThan(3);
  expect(result.restTick).toBeGreaterThanOrEqual(0);
  expect(result.face).toBe(true);
});

test("a car wedged across a narrow slot settles and moves when a wall goes", () => {
  const scenario = gap(-35), { b, world } = scenario;
  const freeFall = Math.sqrt(2 * (COMPACT.gravity ?? 18) * (b.y + COMPACT.height));
  const pinned = follow(scenario, 420);
  expect(pinned.peakSpeed).toBeLessThan(freeFall);
  expect(pinned.longest).toBeLessThan(3); expect(pinned.restTick).toBeGreaterThan(0);
  const before = [b.y, b.z, b.vehicleQx];
  world.structs.remove(world.walls[1]!);
  const after = follow(scenario, 250);
  expect(Math.hypot(b.y - before[0]!, b.z - before[1]!, b.vehicleQx - before[2]!)).toBeGreaterThan(.3);
  expect(after.face).toBe(true); expect(after.restTick).toBeGreaterThan(0);
});

for (const [name, scenario] of [
  ["opposing wall tops", gap(0)], ["a steep slot", gap(-70, 2.5)],
  ["a wall under the belly", perched(false)], ["front wheels up a wall", perched(true)],
] as const) test("removing support wakes the car on " + name, () => {
  const { b, world } = scenario, before = follow(scenario, 180);
  expect(before.restTick).toBeGreaterThanOrEqual(0);
  const y = b.y;
  for (const wall of world.walls) world.structs.remove(wall);
  const after = follow(scenario, 220);
  expect(b.y).toBeLessThan(y - .15);
  expect(after.restTick).toBeGreaterThan(0); expect(after.face).toBe(true);
});
