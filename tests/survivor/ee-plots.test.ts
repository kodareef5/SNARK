import { expect, test } from "bun:test";
import { seek } from "../../server/ee/plots.ts";

test("He checks nearby plots first and resumes the search where he stopped", () => {
  const middle = { x: 100, z: 200 }, band = { near: 4, far: 10, step: 2 };
  // Every place of the band, judged once each, none nearer than the one before and none outside the band.
  const seen: number[] = [], places = new Set<string>(), cursor = { at: 0 };
  let turns = 0, got: string | null | undefined;
  do {
    got = seek(cursor, middle, band, 7, (x, z) => {
      seen.push(Math.hypot(x - middle.x, z - middle.z));
      places.add(`${x},${z}`);
      return undefined;
    });
    turns++;
  } while (got === undefined && turns < 100);
  expect(got).toBeNull();
  expect(seen.length).toBeGreaterThan(30);
  expect(turns).toBe(Math.ceil(seen.length / 7) + (seen.length % 7 ? 0 : 1));
  expect(seen.every((r, i) => r >= 4 - 1e-6 && r <= 10 + 1e-6 && (i === 0 || r >= seen[i - 1]! - 1e-6))).toBe(true);
  expect(places.size).toBe(seen.length);

  // The first that will do is what he takes; the next look goes on past it, to the next one that will.
  const far = { at: 0 }, fits = (x: number, z: number) => Math.hypot(x - middle.x, z - middle.z) >= 8 ? `${x},${z}` : undefined;
  const first = seek(far, middle, band, 1000, fits), second = seek(far, middle, band, 1000, fits);
  expect(typeof first).toBe("string");
  expect(typeof second).toBe("string");
  expect(second).not.toBe(first);
  const r = (s: string) => Math.hypot(+s.split(",")[0]! - middle.x, +s.split(",")[1]! - middle.z);
  expect(r(first as string)).toBeGreaterThanOrEqual(8);
  expect(r(second as string)).toBeGreaterThanOrEqual(r(first as string) - 1e-6);
  // The same ground gives the same place.
  expect(seek({ at: 0 }, middle, band, 1000, fits)).toBe(first);
});
