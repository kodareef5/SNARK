import { expect } from "bun:test";
import { breachCourse } from "../../tools/shark/course.ts";
import { artTest } from "../fixtures/needs-art.ts";

artTest("the deep pool course crosses a floating launch and spends three shards", () => {
  const params = { depth: 8, angle: 60 };
  const open = breachCourse(params), jump = breachCourse({ ...params, hull: { kind: "core:boat", z: open.apexZ } });
  expect(jump.hullCleared).toBe(true);
  expect(jump.hullContacts).toBe(0);
  expect(jump.pulseTicks.length).toBeGreaterThanOrEqual(3);
  expect(jump.pulseTicks.at(-1)!).toBeLessThan(jump.seconds! * 30);
  expect(jump.staminaSpent / jump.staminaBar).toBeGreaterThan(.6);
  expect(jump.reentered && jump.seated).toBe(true);
});

artTest("the same approach rises higher when the server lowers breach gravity", () => {
  const course = { depth: 8, angle: 60 };
  const normal = breachCourse(course), low = breachCourse({ ...course, rows: "BreachGravity=10" });
  expect(low.apexAboveWater!).toBeGreaterThan(normal.apexAboveWater! + 1);
  expect(low.seconds!).toBeGreaterThan(normal.seconds!);
  expect(low.exitSpeed).toBe(normal.exitSpeed);
  expect(low.corrections).toBe(0);
});

artTest("cargo lost on a lethal hull strike does not count as paid shots", () => {
  const course = { depth: 3, angle: 45 };
  const open = breachCourse(course);
  const hit = breachCourse({ ...course, hull: { kind: "core:sovereign", z: open.apexZ } });
  expect(hit.died && hit.hit).toBe(true);
  expect(hit.hullCleared).toBe(false);
  expect(hit.pulseTicks).toHaveLength(0);
});
