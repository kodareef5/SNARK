import { expect, test } from "bun:test";
import { BodyKeys } from "../../shared/flight/body.ts";
import { nativeSurface } from "../../shared/flight/suit-native.ts";
import { Body, BTN_JUMP } from "../../shared/sim/character.ts";
import { DistrictRelay } from "../../tools/learn/district-course.ts";
import { CourseControls } from "../../tools/learn/native-course.ts";

function approach(c: DistrictRelay, keys: BodyKeys, vy = -1): void {
  keys.buttons = BTN_JUMP;
  c.step(keys);
  expect(c.body.grounded).toBe(false);
  Object.assign(c.body, c.goal, { y: c.goal.y + .015, vy, vx: .4, vz: -.3 });
  keys.buttons = 0;
}

test("four settled ticks advance the destination with the same live body", () => {
  const c = new DistrictRelay(), k = new BodyKeys();
  c.reset(31_382_603, .8, "expanded", 2);
  const originalStart = { ...c.start }, first = { ...c.goal }, body = c.body;
  c.body.stamina = 63_000;
  approach(c, k);
  for (let i = 0; i < 3; i++) c.step(k);
  expect(c.leg).toBe(0);
  expect(c.body.grounded).toBe(true);
  const expected = new Body();
  expected.copy(c.body);
  new CourseControls().step(c.world, expected, k);
  c.step(k);
  expect(c.body).toBe(body);
  expect(c.body).toEqual(expected);
  expect(c.start).toEqual(originalStart);
  expect(c.goal).not.toEqual(first);
  expect(c.completedLegs).toBe(1);
  expect(c.done).toBe(false);
  c.step(k);
  expect(c.done).toBe(false);
  approach(c, k);
  for (let i = 0; i < 4; i++) c.step(k);
  expect(c.success).toBe(true);
  expect(c.completedLegs).toBe(2);
  expect(c.contacts + c.hardLandings).toBe(0);
});

test("a hard second landing ends a relay and keeps the first delivery", () => {
  const c = new DistrictRelay(), k = new BodyKeys();
  c.reset(31_382_603, .8, "expanded", 4);
  approach(c, k);
  for (let i = 0; i < 4; i++) c.step(k);
  approach(c, k, -10);
  c.step(k);
  expect(c.reason).toBe("hard landing");
  expect(c.completedLegs).toBe(1);
  expect(c.hardLandings).toBe(1);
  expect(c.success).toBe(false);
});

test("a seeded relay sets supported stops and keeps development separate", () => {
  const c = new DistrictRelay(), b = new DistrictRelay();
  c.reset(31_382_603, 1, "expanded");
  b.reset(31_382_603, 1, "expanded");
  expect(c.start).toEqual(b.start);
  expect(c.goal).toEqual(b.goal);
  expect(c.body).toEqual(b.body);
  expect(c.world).toBe(b.world);
  expect(c.goalKind).toBe("land");
  expect(Math.abs(c.goal.y - nativeSurface(c.world, c.goal.x, c.goal.z))).toBeLessThan(.23);
  expect(() => c.reset(55_000_001)).toThrow("training seed");
  expect(() => c.reset(2_187_401)).toThrow("Reserved host relay seed");
  expect(() => c.resetDevelopment(55_000_257)).toThrow("development seed");
  expect(() => c.resetDevelopment(31_382_603)).toThrow("development seed");
  expect(() => c.reset(31_382_603, 1, "expanded", 1)).toThrow("Invalid relay");
});
