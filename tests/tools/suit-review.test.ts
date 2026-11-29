// The flight suit's review table (tools/suit/review.ts): flown on a real server with its settings, without pictures.

import { expect, test } from "bun:test";
import { printTable, suitGus, suitMeasures, suitTable } from "../../tools/suit/review.ts";

test("the default suit's flight measures sanely and prints every row", () => {
  const m = suitMeasures();
  expect(m.toTopSeconds).toBeGreaterThan(0);
  expect(m.toTopSeconds).toBeLessThan(3);
  expect(m.turnSeconds).toBeGreaterThan(0);
  expect(m.turnDrift).toBeGreaterThan(0);
  for (let i = 1; i < m.coast.length; i++) expect(m.coast[i]!.distance).toBeGreaterThan(m.coast[i - 1]!.distance);
  expect(m.coast[0]!.drop).toBeGreaterThan(0);
  expect(Number.isFinite(m.stopDistance)).toBe(true);
  expect(m.stopDistance).toBeGreaterThan(0);
  expect(m.stopDistance).toBeLessThan(m.topSpeed * 3);
  expect(m.range).toBeGreaterThan(m.topSpeed);
  const rows = suitTable(m);
  expect(rows.every((r) => Number.isFinite(r.value))).toBe(true);
  expect(printTable(rows, "").split("\n")).toHaveLength(rows.length + 1);
}, 60000);

test("a faster boost setting reaches a higher top speed", () => {
  const plain = suitMeasures(), quick = suitMeasures({ rows: "SuitBoostSpeed=26" });
  expect(quick.topSpeed).toBeGreaterThan(plain.topSpeed + 3);
}, 60000);

test("a setting the suit does not have is refused", () => {
  expect(suitGus("SuitBoostSpeed=26, SuitCoastDrag=0.2")).toBe("[SnarkSettings]\nSuitBoostSpeed=26\nSuitCoastDrag=0.2\n");
  expect(() => suitGus("SuitWarpSpeed=9")).toThrow("SuitWarpSpeed");
});
