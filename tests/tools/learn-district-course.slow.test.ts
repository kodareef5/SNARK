import { expect, test } from "bun:test";
import { nativeSurface } from "../../shared/flight/suit-native.ts";
import { MIAMI_CUT } from "../fixtures/cityslice.ts";
import { DISTRICT_EXPANDED, DISTRICT_FAMILIES, DISTRICT_TRAIN, DISTRICT_WIDE, DistrictCourse } from "../../tools/learn/district-course.ts";

test("each expanded training window supplies supported local flight missions", () => {
  const c = new DistrictCourse();
  for (const family of DISTRICT_FAMILIES) {
    const seen = new Set<string>();
    for (let i = 0; i < 96; i++) {
      const seed = 1_500_001 + i, difficulty = (i % 9) / 8;
      c.reset(family, seed, difficulty, "expanded");
      seen.add(c.slice);
      const distance = Math.hypot(c.start.x - c.goal.x, c.start.z - c.goal.z);
      expect(distance).toBeGreaterThanOrEqual(15);
      expect(distance).toBeLessThanOrEqual(65);
      if (family === "district-roof") {
        expect(c.sourceRoof || c.targetRoof).toBe(true);
        expect(Math.abs(nativeSurface(c.world, c.goal.x, c.goal.z) - c.goal.y)).toBeLessThan(.23);
      }
      c.reset(family, seed, difficulty, "train");
      expect(DISTRICT_TRAIN.some(name => name === c.slice)).toBe(true);
    }
    expect(seen).toEqual(new Set(DISTRICT_EXPANDED));
  }
});

test("wide training windows are balanced by city and do not overlap", () => {
  const counts = new Map<string, number>();
  const origins = DISTRICT_WIDE.map(name => {
    if (name === "miami-slice") return { city: "miami", ...MIAMI_CUT };
    const match = /^(.+)-(\d+)-(\d+)$/.exec(name);
    if (!match) throw Error("Missing fixture chunk origin");
    return { city: match[1]!, cx: Number(match[2]), cz: Number(match[3]), side: 9 };
  });
  expect(DISTRICT_WIDE.slice(0, DISTRICT_EXPANDED.length)).toEqual([...DISTRICT_EXPANDED]);
  for (const [i, origin] of origins.entries()) {
    counts.set(origin.city, (counts.get(origin.city) ?? 0) + 1);
    for (const other of origins.slice(0, i)) {
      if (origin.city === other.city) {
        const separated = Math.abs(origin.cx - other.cx) >= origin.side || Math.abs(origin.cz - other.cz) >= origin.side;
        expect(separated, `windows at ${origin.cx},${origin.cz} and ${other.cx},${other.cz}`).toBe(true);
      }
    }
  }
  expect(new Set(counts.keys())).toEqual(new Set(["miami", "tampa", "los-angeles"]));
  expect(counts.get("miami")).toBe(counts.get("tampa"));
  expect(counts.get("tampa")).toBe(counts.get("los-angeles"));
});

test("each wide training window supplies airborne, rooftop and street starts", () => {
  const c = new DistrictCourse();
  for (const family of DISTRICT_FAMILIES) {
    const seen = new Set<string>();
    for (let i = 0; i < 384; i++) {
      c.reset(family, 20_000_001 + i, (i % 17) / 16, "wide");
      seen.add(c.slice);
      expect(c.world.structs.count).toBeGreaterThan(0);
      expect(c.body.grounded).toBe(family === "district-roof");
      if (c.body.grounded) {
        expect(c.sourceRoof || c.targetRoof).toBe(true);
        expect(Math.abs(nativeSurface(c.world, c.goal.x, c.goal.z) - c.goal.y)).toBeLessThan(.23);
      } else expect(c.goal.y).toBeGreaterThan(nativeSurface(c.world, c.goal.x, c.goal.z) + 1);
    }
    expect(seen).toEqual(new Set(DISTRICT_WIDE));
  }
});
