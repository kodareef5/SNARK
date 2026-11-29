// The streak a struck round is drawn as (client/core/tracer.ts): where its head and tail are by its age.

import { expect, test } from "bun:test";
import { TRACER_MS, crossMs, streak, streakWide } from "../../client/core/tracer.ts";

const at = (length: number, ageMs: number): [number, number] | null => {
  const out = [0, 0];
  return streak(length, ageMs, out) ? [out[0]!, out[1]!] : null;
};

test("a streak's first frame is a short tongue with its tail on the muzzle", () => {
  expect(at(120, 0)).toEqual([0, 1.5]);
});

test("the head reaches the end of a 60 m line in a tenth of a second", () => {
  expect(crossMs(60)).toBeCloseTo(100, 6);
  expect(at(60, 100)![1]).toBeCloseTo(60, 6);
  expect(at(60, 50)![1]).toBeCloseTo(30, 6);
});

test("a crossing takes no less than two frames and no more than 150 ms", () => {
  expect(crossMs(3)).toBe(34);
  expect(crossMs(600)).toBe(150);
  expect(at(600, 150)![1]).toBeCloseTo(600, 6);
});

test("a streak is a quarter of its line, from 2 m to 14 m long", () => {
  const mid = (length: number): number => {
    const [tail, head] = at(length, crossMs(length) * 0.9)!;
    return head - tail;
  };
  expect(mid(40)).toBeCloseTo(10, 6);
  expect(mid(5)).toBeCloseTo(2, 6);
  expect(mid(300)).toBeCloseTo(14, 6);
});

test("a line shorter than its streak is drawn whole and shrinks into its end", () => {
  expect(at(1, 0)).toEqual([0, 1]);
  expect(at(1, 34)).toEqual([0, 1]);
  const [tail, head] = at(1, 51)!;
  expect(head).toBe(1);
  expect(tail).toBeCloseTo(0.5, 6);
  expect(at(1, 68)).toBeNull();
});

test("a streak is over once its tail reaches the end, and a line of no length draws nothing", () => {
  expect(at(60, 100 * (1 + 14 / 60) - 0.01)).not.toBeNull();
  expect(at(60, 100 * (1 + 14 / 60))).toBeNull();
  expect(at(0, 0)).toBeNull();
});

test("no streak outlives TRACER_MS, and the longest comes close to it", () => {
  let longest = 0;
  for (let length = 0.25; length <= 600; length += 0.25) {
    expect(at(length, TRACER_MS)).toBeNull();
    let lo = 0, hi = TRACER_MS;
    for (let k = 0; k < 20; k++) {
      const mid = (lo + hi) / 2;
      if (at(length, mid)) lo = mid;
      else hi = mid;
    }
    if (hi > longest) longest = hi;
  }
  expect(longest).toBeGreaterThan(TRACER_MS - 5);
});

test("head and tail only go forward, and the tail stays behind the head", () => {
  for (const length of [0.4, 3, 17, 90, 480]) {
    let was: [number, number] = [0, 0];
    for (let age = 0; age <= TRACER_MS; age += 4) {
      const now = at(length, age);
      if (!now) break;
      expect(now[0]).toBeGreaterThanOrEqual(was[0]);
      expect(now[1]).toBeGreaterThanOrEqual(was[1]);
      expect(now[0]).toBeLessThan(now[1]);
      expect(now[1]).toBeLessThanOrEqual(length);
      was = now;
    }
  }
});

test("a far streak is drawn at least a pixel and a half wide, and never wider than a metre", () => {
  // A pixel one metre off, on a view 1,080 high with a 70 degree field.
  const pixel = (2 * Math.tan((70 * Math.PI) / 360)) / 1080;
  expect(streakWide(0.025, 5, pixel)).toBe(0.025);
  expect(streakWide(0.025, 200, pixel)).toBeCloseTo(1.5 * 200 * pixel, 9);
  expect(streakWide(0.025, 5000, pixel)).toBe(1);
});
