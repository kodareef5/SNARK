import { expect, test } from "bun:test";
import { BodyKeys } from "../../shared/flight/body.ts";
import { CITY_PLAYER_INPUTS, CITY_TOPS, observeCityPlayer } from "../../shared/flight/suit-city-player.ts";
import { DistrictCourse } from "../../tools/learn/district-course.ts";
import { isDifficultDistrict } from "../../tools/learn/district-practice.ts";

test("roof practice selects height changes in the destination footprint", () => {
  const c = new DistrictCourse(), obs = new Float32Array(CITY_PLAYER_INPUTS), tops = CITY_TOPS.on;
  // The selector reads surfaces exactly; the player's view is compared on the same reads.
  CITY_TOPS.on = false;
  try {
    for (const [seed, hard] of [[32_000_001, true], [32_000_002, false]] as const) {
      c.reset("district-roof", seed, 1, "expanded");
      observeCityPlayer(c.world, c.body, c.goal, obs);
      const support = obs.subarray(115, 119);
      expect((Math.max(...support) - Math.min(...support)) * 32 >= 2).toBe(hard);
      expect(isDifficultDistrict(c)).toBe(hard);
    }
  } finally {
    CITY_TOPS.on = tops;
  }
});

test("street practice selects clutter on both sides and preserves the flight", () => {
  const c = new DistrictCourse(), reference = new DistrictCourse(), keys = new BodyKeys();
  for (const [seed, hard] of [[32_000_001, false], [32_000_004, true]] as const) {
    c.reset("district-street", seed, 1, "expanded");
    reference.reset("district-street", seed, 1, "expanded");
    expect(isDifficultDistrict(c)).toBe(hard);
    expect(c.step(keys)).toBe(reference.step(keys));
    expect(c.body).toEqual(reference.body);
  }
  c.reset("district-air", 32_000_004, 1, "expanded");
  expect(isDifficultDistrict(c)).toBe(false);
});
