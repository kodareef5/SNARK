// The water a view ray crosses round dry shells (client/core/render/dry-path.ts): the twin's metres against a brute walk
// along the ray, for the eye over the water, inside a bubble and in the water, two bubbles at once, and the dome's rays.

import { expect, test } from "bun:test";
import { DRY_COUNT, DRY_GLSL, DRY_LEVEL, DRY_SHELLS, DRY_SKY, dryFog, dryHolds, drySkyFog, waterAlong } from "../../client/core/render/dry-path.ts";
import { FRAME_FLOATS } from "../../client/core/render/packet.ts";
import { UNDERWATER_VIEW } from "../../client/core/render/shading.ts";

type Shell = readonly [number, number, number, number];

/** A frame block holding the water's level `level` metres from the eye and `shells`, each centre from the eye and radius. */
function frame(level: number, shells: readonly Shell[]): Float32Array {
  const f = new Float32Array(FRAME_FLOATS);
  f[DRY_LEVEL] = level;
  f[DRY_COUNT] = shells.length;
  shells.forEach((s, k) => f.set(s, DRY_SHELLS + 4 * k));
  return f;
}

const inside = (shells: readonly Shell[], x: number, y: number, z: number): boolean => shells.some(([cx, cy, cz, r]) => (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 < r * r);

/**
 * The same by walking the ray in steps: a point is water outside every shell, under the level where the ray reached the
 * level in a hole or the eye is under it, and over the level where the eye is under it and the ray met the level outside
 * every shell.
 */
function walked(level: number, shells: readonly Shell[], d: readonly number[], end: number, step = 0.002): number {
  const under = level > 0, ts = Math.abs(d[1]!) > 1e-6 ? level / d[1]! : -1;
  const hole = ts > 0 && ts < end && inside(shells, d[0]! * ts, d[1]! * ts, d[2]! * ts);
  let wet = 0;
  for (let t = step / 2; t < end; t += step) {
    const [x, y, z] = [d[0]! * t, d[1]! * t, d[2]! * t];
    if (inside(shells, x, y, z)) continue;
    if (y < level ? under || hole : under && !hole) wet += step;
  }
  return wet;
}

const unit = (x: number, y: number, z: number): number[] => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};
const along = (f: Float32Array, d: readonly number[], end: number): number => waterAlong(f, d[0]!, d[1]!, d[2]!, end);

test("over the water, a ray through a bubble's hole meets water past its wall", () => {
  // The eye 4 m over the sea; a bubble of 10 m whose middle is 6 m down, 12 m ahead, breaks the surface.
  const shells: Shell[] = [[0, -10, 12, 10]];
  const f = frame(-4, shells);
  const down = unit(0, -1, 1.6);
  expect(along(f, down, 40)).toBeCloseTo(walked(-4, shells, down, 40), 1);
  expect(along(f, down, 40)).toBeGreaterThan(5);
  // Past the hole the sea's own surface stands for the water: nothing is fogged.
  const past = unit(0, -1, 0.15);
  expect([along(f, past, 60), walked(-4, shells, past, 60)]).toEqual([0, 0]);
  expect(along(f, unit(0, 0.3, 1), 60)).toBe(0);
});

test("inside a bubble under the sea, water starts at the wall", () => {
  // The eye 3 m inside a 12 m bubble whose top is 2 m under the surface.
  const shells: Shell[] = [[0, 0, 3, 12]];
  const f = frame(14, shells);
  for (const d of [unit(0, 0, 1), unit(1, 0.2, 0.3), unit(0, -0.5, -1), unit(0.2, 1, 0.1)]) {
    expect(along(f, d, 50)).toBeCloseTo(walked(14, shells, d, 50), 1);
  }
  // Ahead the wall is 15 m off: 25 m of a 40 m ray are water.
  expect(along(f, [0, 0, 1], 40)).toBeCloseTo(25, 4);
  // A pillar half inside: its near half is clear, its far half fogged by the water up to it.
  expect(dryFog(f, 0, 0, 14)).toBe(0);
  expect(dryFog(f, 0, 0, 20)).toBeCloseTo((5 / UNDERWATER_VIEW) ** 2, 5);
});

test("in the water outside, a bubble's inside is clear but for the water before it", () => {
  const shells: Shell[] = [[0, -2, 30, 8]];
  const f = frame(10, shells);
  // Straight ahead the ray passes 2 m from its middle: a chord of twice the root of 60 m is air.
  expect(along(f, [0, 0, 1], 44)).toBeCloseTo(44 - 2 * Math.sqrt(60), 3);
  for (const d of [unit(0.1, 0, 1), unit(-0.15, -0.1, 1), unit(0, 0.3, 1)]) expect(along(f, d, 60)).toBeCloseTo(walked(10, shells, d, 60), 1);
});

test("with no shell on the ray, the fog under water is the old fog by distance", () => {
  const f = frame(5, [[50, 0, 0, 3]]);
  for (const dist of [4, 20, 44, 80]) expect(dryFog(f, 0, 0, dist)).toBeCloseTo(Math.min(1, dist / UNDERWATER_VIEW) ** 2, 5);
  // Over the water with no hole on the way, no water fog at all.
  expect(dryFog(frame(-2, [[50, 0, 0, 3]]), 0, -10, 30)).toBe(0);
});

test("two bubbles that overlap hold out their union once", () => {
  const shells: Shell[] = [[0, 0, 10, 4], [0, 0, 14, 4]];
  const f = frame(20, shells);
  // Air from 6 m to 18 m: 12 of 30 m, not the 16 the two spans add to.
  expect(along(f, [0, 0, 1], 30)).toBeCloseTo(18, 4);
  expect(along(f, [0, 0, 1], 30)).toBeCloseTo(walked(20, shells, [0, 0, 1], 30), 1);
});

test("random rays and four bubbles agree with the walk", () => {
  let seed = 7;
  const rand = (): number => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let n = 0; n < 60; n++) {
    const level = (rand() - 0.4) * 20;
    const shells: Shell[] = Array.from({ length: 4 }, () => [(rand() - 0.5) * 30, (rand() - 0.5) * 20, rand() * 30, 2 + rand() * 10] as const);
    const d = unit(rand() - 0.5, rand() - 0.5, rand());
    const end = 5 + rand() * 40;
    expect(Math.abs(along(frame(level, shells), d, end) - walked(level, shells, d, end))).toBeLessThan(0.02);
  }
});

test("a frame of two shells reads no third lane, as medium's GLSL", () => {
  const f = frame(10, [[0, 0, 40, 3], [0, 0, 50, 3]]);
  f.set([0, 0, 10, 4], DRY_SHELLS + 8);
  expect(along(f, [0, 0, 1], 30)).toBeCloseTo(30, 4);
  expect(dryHolds(f, 0, 0, 10)).toBe(false);
  expect(dryHolds(f, 0, 0, 40)).toBe(true);
  expect(DRY_GLSL).toContain("if (fDry[0].y > 2.5)");
});

test("the dome's rays end nowhere: clear up through a hole, whole fog else", () => {
  const f = frame(6, [[0, 4, 0, 5]]);
  // Straight up from inside a bubble that breaks the surface: the sky.
  expect(drySkyFog(f, 0, 1, 0)).toBe(0);
  // Up and out through the wall under the surface, then up through the water to the surface and past it.
  expect(drySkyFog(f, 1, 0.05, 0)).toBe(1);
  expect(along(f, [1, 0, 0], DRY_SKY)).toBeGreaterThan(DRY_SKY / 2);
});
