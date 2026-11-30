// grunt/limiter.ts: spacing and merging of model wakes.

import { expect, test } from "bun:test";
import { WakeLimiter } from "../../grunt/limiter.ts";
import type { Report } from "../../grunt/runtime.ts";

const r = (kind: Report["kind"], text: string): Report => ({ kind, text, t: 0 });

test("reports between wakes are merged into the next wake", () => {
  const l = new WakeLimiter({ gapMs: 30_000 });
  l.offer(r("goal", "a"));
  expect(l.take(0, false)?.map((x) => x.text)).toEqual(["a"]);
  l.offer(r("goal", "b"));
  l.offer(r("goal", "c"));
  l.offer(r("goal", "c"));
  expect(l.take(10_000, false)).toBeNull();
  expect(l.take(30_000, false)?.map((x) => x.text)).toEqual(["b", "c"]);
});

test("speech uses the short gap, and nothing is sent while the model is busy", () => {
  const l = new WakeLimiter({ gapMs: 30_000, urgentGapMs: 5_000 });
  l.offer(r("goal", "a"));
  l.take(0, false);
  l.offer(r("addressed", "Ana: come here"));
  expect(l.take(3_000, false)).toBeNull();
  expect(l.take(6_000, true)).toBeNull();
  expect(l.take(6_000, false)?.[0]?.text).toBe("Ana: come here");
});

test("a flood of reports gives at most perHour wakes in an hour", () => {
  const l = new WakeLimiter({ gapMs: 0, urgentGapMs: 0, perHour: 10, maxPending: 3 });
  let wakes = 0;
  for (let t = 0; t < 3_600_000; t += 100) {
    l.offer(r("goal", `stuck ${t}`));
    if (l.take(t, false)) wakes++;
  }
  expect(wakes).toBe(10);
  expect(l.lastHour(3_599_900)).toBe(10);
});
