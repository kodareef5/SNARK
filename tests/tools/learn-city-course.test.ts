import { expect, test } from "bun:test";
import { BodyKeys } from "../../shared/flight/body.ts";
import { nativeSurface } from "../../shared/flight/suit-native.ts";
import { BTN_JUMP, Body } from "../../shared/sim/character.ts";
import { CityCourse } from "../../tools/learn/city-course.ts";
import { CourseControls } from "../../tools/learn/native-course.ts";

test("reset reproduces the supported goals, occupied map and moving start", () => {
  const c = new CityCourse();
  c.reset("rooftops", 51_000_023);
  const g = { ...c.goal }, start = structuredClone(c.body), buildings = structuredClone(c.buildings);
  expect(nativeSurface(c.world, g.x, g.z)).toBeCloseTo(g.y);
  c.reset("streets", 51_000_007);
  c.reset("rooftops", 51_000_023);
  expect(c.goal).toEqual(g);
  expect(c.body).toEqual(start);
  expect(c.buildings).toEqual(buildings);
  expect(c.world.structs.count).toBe(buildings.length);
  expect(Math.hypot(c.body.vx, c.body.vz)).toBeGreaterThan(0);
});

test("a settled roof delivery changes the target and preserves the whole body", () => {
  const c = new CityCourse(), keys = new BodyKeys();
  c.reset("courier", 51_000_010, 1);
  expect(c.legCount).toBe(4);
  keys.buttons = BTN_JUMP;
  c.step(keys);
  Object.assign(c.body, c.goal, { y: c.goal.y + .01, vx: .4, vy: -1, vz: 0, jetSpent: 30000 });
  keys.buttons = 0;
  for (let i = 0; i < 3; i++) c.step(keys);
  expect(c.leg).toBe(0);
  const expected = new Body(), oldGoal = { ...c.goal };
  expected.copy(c.body);
  new CourseControls().step(c.world, expected, keys);
  c.step(keys);
  expect(c.body).toEqual(expected);
  expect(c.completedLegs).toBe(1);
  expect(c.leg).toBe(1);
  expect(c.goal).not.toEqual(oldGoal);
  expect(c.goalKind).toBe("fly");
  expect(c.success).toBe(false);
});

test("an airborne crossing over the first street roof fails", () => {
  const c = new CityCourse();
  c.reset("streets", 51_000_085, 1);
  const tower = c.buildings[0]!;
  c.body.x = tower.x + .02 * Math.sign(c.goal.x - c.start.x);
  c.body.z = tower.z + .02 * Math.sign(c.goal.z - c.start.z);
  c.body.y = tower.top + 1;
  c.body.vx = c.body.vy = c.body.vz = 0;
  c.step(new BodyKeys());
  expect(c.reason).toBe("over building");
  expect(c.clearances).toBe(0);
});

test("a missed landing ends a route before the next objective", () => {
  const c = new CityCourse(), keys = new BodyKeys();
  c.reset("courier", 51_000_010);
  keys.buttons = BTN_JUMP;
  c.step(keys);
  Object.assign(c.body, c.start, { y: c.start.y + .02, vy: -1 });
  keys.buttons = 0;
  c.step(keys);
  expect(c.reason).toBe("missed landing");
  expect(c.completedLegs).toBe(0);
});
