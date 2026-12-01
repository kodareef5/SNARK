import { expect, test } from "bun:test";
import { crash, follow } from "../fixtures/car-crash-course.ts";

test("a fast hit on a low wall rebounds, charges a crash and settles", () => {
  const result = follow(crash(60, .3), 130);
  expect(result.impact).toBeGreaterThan(40);
  expect(result.rebound).toBeGreaterThan(6);
  expect(result.farthest).toBeLessThan(90.5);
  expect(result.peak).toBeLessThan(1.5);
  expect(result.restTick).toBeGreaterThan(0);
  expect(result.longest).toBeLessThan(3);
  expect(result.face).toBe(true);
});
