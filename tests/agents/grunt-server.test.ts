// grunt/server.ts: the server's settings as plain lines for the Director.

import { expect, test } from "bun:test";
import { serverFacts } from "../../grunt/server.ts";

test("a plain server says plain rates; a boosted one says how boosted and what it means", () => {
  expect(serverFacts(undefined)).toBeNull();
  const plain = serverFacts({})!.join(" ");
  expect(plain).toContain("gives the plain amount");
  expect(plain).toContain("levels and the tiers they unlock come slowly");
  const boosted = serverFacts({ HarvestAmountMultiplier: 50, XPMultiplier: 50, TamingSpeedMultiplier: 50, ItemStackSizeMultiplier: 10, OverrideOfficialDifficulty: 5 })!.join(" ");
  expect(boosted).toContain("50 times the plain amount");
  expect(boosted).toContain("fill a new survivor's bag");
  expect(boosted).toContain("Taming: 50 times as fast");
  expect(boosted).toContain("OverrideOfficialDifficulty=5");
});
