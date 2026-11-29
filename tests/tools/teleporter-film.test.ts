import { expect, test } from "bun:test";
import { shownFrame } from "../../tools/snap/teleporter-film-cut.ts";

test("the cut aligns each camera to the tick its own client showed", () => {
  const departure = [-2.2, -1.1, -0.000000005, 0.99, 2];
  const traveller = [-0.97, 0.06, 1.02, 2.05];
  expect(shownFrame(departure, 0)).toBe(2);
  expect(shownFrame(traveller, 0)).toBe(1);
});

test("a camera that stopped before its cut refuses the edit", () => {
  expect(() => shownFrame([-3, -2, -1], 0)).toThrow("camera ended");
});
