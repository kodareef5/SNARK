import { expect, test } from "bun:test";
import { CAUSES, CAUSE_OTHER, CAUSE_OUTSIDE, EV_HITCH, EV_LONG, EV_STALL, EV_TASK, EV_UPLOAD, EV_CORRECTION, EVENTS_KEPT, LagEvents, MERGE_MS, Rises, causeWords, causesOf, type FrameFacts } from "../../client/core/debug/events.ts";

const TARGET = 1000 / 60;

/** Runs `intervals` through the events as frames of a page on a 60 Hz display, numbering frames on from the last run. */
const f: FrameFacts = { at: 0, interval: 0, target: TARGET, upload: 0, frame: 0, shot: false };
function run(e: LagEvents, intervals: readonly number[], start = 0): number {
  if (start === 0) f.frame = 0;
  f.at = start;
  for (const ms of intervals) {
    f.at += ms;
    f.interval = ms;
    f.frame++;
    e.frame(f, () => `frame ${f.frame}`);
  }
  return f.at;
}

test("a steady game makes no events, at full rate or at half", () => {
  const full = new LagEvents(), half = new LagEvents();
  run(full, Array(600).fill(TARGET));
  run(half, Array(600).fill(TARGET * 2));
  expect(full.list).toEqual([]);
  expect(half.list).toEqual([]);
});

test("a frame that stands out is a hitch, a long frame or a stall", () => {
  const e = new LagEvents();
  let at = run(e, Array(60).fill(TARGET));
  at = run(e, [30], at);
  at = run(e, Array(60).fill(TARGET), at);
  at = run(e, [80], at);
  at = run(e, Array(60).fill(TARGET), at);
  run(e, [400], at);
  expect(e.list.map((x) => x.kind)).toEqual([EV_HITCH, EV_LONG, EV_STALL]);
  expect(e.list.map((x) => x.size)).toEqual([30, 80, 400]);
  expect(e.list[1]!.cause).toBe("frame 122");
});

test("frames late in a burst join one event that keeps its worst", () => {
  const e = new LagEvents();
  const at = run(e, Array(60).fill(TARGET));
  run(e, [30, TARGET, 45, TARGET, 70, TARGET], at);
  expect(e.list.length).toBe(1);
  const burst = e.list[0]!;
  expect([burst.kind, burst.size, burst.count]).toEqual([EV_LONG, 70, 3]);
  expect(burst.cause).toBe("frame 65");
});

test("a long task beside a long frame is its own event and leaves the frame's cause", () => {
  const e = new LagEvents();
  let at = run(e, Array(60).fill(TARGET));
  at = run(e, [70], at);
  e.note(at + 100, EV_TASK, 90, "script 90 ms");
  expect(e.list.map((x) => x.kind)).toEqual([EV_LONG, EV_TASK]);
  expect([e.list[0]!.count, e.list[0]!.size, e.list[0]!.cause]).toEqual([1, 70, "frame 61"]);
  // And a frame after the task joins the frame's event, not the task's.
  run(e, [80], at + 200);
  expect(e.list.map((x) => [x.kind, x.count])).toEqual([[EV_LONG, 2], [EV_TASK, 1]]);
});

test("a frame with a picture being taken is not an event", () => {
  const e = new LagEvents();
  const at = run(e, Array(60).fill(TARGET));
  e.frame({ at: at + 40, interval: 40, target: TARGET, upload: 0, frame: 61, shot: true }, () => "");
  expect(e.list).toEqual([]);
});

test("slow uploads and other notes join by kind within the merge time", () => {
  const e = new LagEvents();
  e.frame({ at: 10, interval: TARGET, target: TARGET, upload: 12, frame: 1, shot: false }, () => "");
  e.note(100, EV_CORRECTION, 1, "");
  e.note(100 + MERGE_MS - 1, EV_CORRECTION, 1, "");
  e.note(100 + 3 * MERGE_MS, EV_CORRECTION, 2, "big");
  expect(e.list.map((x) => [x.kind, x.count, x.size])).toEqual([[EV_UPLOAD, 1, 12], [EV_CORRECTION, 2, 1], [EV_CORRECTION, 1, 2]]);
});

test("the list keeps the newest events and counts the fresh ones", () => {
  const e = new LagEvents();
  for (let i = 0; i < EVENTS_KEPT + 10; i++) e.note(i * MERGE_MS * 2, EV_CORRECTION, 1, "");
  expect(e.list.length).toBe(EVENTS_KEPT);
  expect(e.list[0]!.at).toBe(10 * MERGE_MS * 2);
  expect(e.fresh).toBe(EVENTS_KEPT + 10);
  expect(e.between(0, 30 * MERGE_MS, []).length).toBe(6);
});

test("a counter's rise is what it gained since it was last read", () => {
  const r = new Rises();
  expect([r.rise(0, 5), r.rise(0, 5), r.rise(0, 9), r.rise(1, 3)]).toEqual([0, 0, 4, 0]);
});

test("a frame's check makes nothing", () => {
  const e = new LagEvents();
  const g: FrameFacts = { at: 0, interval: TARGET, target: TARGET, upload: 0, frame: 0, shot: false };
  const cause = (): string => "";
  for (let i = 0; i < 200; i++) e.frame(g, cause);
  Bun.gc(true);
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 20000; i++) {
    g.at += TARGET;
    e.frame(g, cause);
  }
  expect(process.memoryUsage().heapUsed - before).toBeLessThan(200_000);
});

/** Sixty frames on time, then `n` slow frames of `ms(i)` with five frames on time after each, so slow frames stay unusual and merge. */
function burst(e: LagEvents, g: FrameFacts, n: number, ms: (i: number) => number, cause: () => string, slot: (i: number, out: Float64Array) => void): void {
  let i = -1;
  const told = (out: Float64Array): void => slot(i, out);
  const step = (interval: number): void => {
    g.at += interval;
    g.interval = interval;
    g.frame++;
    e.frame(g, cause, told);
  };
  for (let k = 0; k < 60; k++) step(TARGET);
  for (i = 0; i < n; i++) {
    step(ms(i));
    for (let k = 0; k < 5; k++) step(TARGET);
  }
}

test("a merged frame event counts its frames by cause, with the worst ms of each", () => {
  const e = new LagEvents(), g: FrameFacts = { at: 0, interval: TARGET, target: TARGET, upload: 0, frame: 0, shot: false };
  // 30 slow frames: slot 7 in two of three, most of the interval outside the page's code in the third.
  burst(e, g, 30, (i) => (i === 12 ? 90 : 40 + (i % 3)), () => `frame ${g.frame}`, (i, out) => ((out[0] = i % 3 === 2 ? CAUSE_OUTSIDE : 7), (out[1] = i % 3 === 2 ? 30 : 10 + i)));
  expect(e.list.length).toBe(1);
  const merged = e.list[0]!;
  expect([merged.count, merged.size, merged.cause]).toEqual([30, 90, `frame ${60 + 12 * 6 + 1}`]);
  expect(causesOf(merged)).toEqual([{ cause: 7, count: 20, ms: 38, frame: 90 }, { cause: CAUSE_OUTSIDE, count: 10, ms: 30, frame: 42 }]);
  expect(causeWords(merged, (c) => (c === 7 ? "app › build" : "outside the page's code"))).toBe("20× app › build 38.0 ms, 10× outside the page's code 30.0 ms");
  // A note of another kind has no count by cause.
  expect(e.note(g.at, EV_TASK, 80, "busy").causes).toBeNull();
});

test("causes past the ones counted one by one are counted together", () => {
  const e = new LagEvents(), g: FrameFacts = { at: 0, interval: TARGET, target: TARGET, upload: 0, frame: 0, shot: false };
  burst(e, g, CAUSES + 4, (i) => 60 + i, () => "", (i, out) => ((out[0] = 20 + i), (out[1] = 5)));
  const rows = causesOf(e.list[0]!);
  expect(rows.length).toBe(CAUSES + 1);
  expect(rows[0]).toEqual({ cause: CAUSE_OTHER, count: 4, ms: 5, frame: 60 + CAUSES + 3 });
  expect(rows.reduce((sum, r) => sum + r.count, 0)).toBe(e.list[0]!.count);
});

test("counting a joined frame's cause makes nothing", () => {
  const e = new LagEvents(), g: FrameFacts = { at: 0, interval: TARGET, target: TARGET, upload: 0, frame: 0, shot: false };
  const cause = (): string => "", slot = (i: number, out: Float64Array): void => void ((out[0] = i % 9), (out[1] = 3));
  burst(e, g, 200, () => 60, cause, slot);
  Bun.gc(true);
  const before = process.memoryUsage().heapUsed;
  burst(e, g, 20_000, () => 60, cause, slot);
  expect(process.memoryUsage().heapUsed - before).toBeLessThan(200_000);
  // Each burst starts with a second of frames on time, so it is its own event.
  expect(e.list.map((x) => x.count)).toEqual([200, 20_000]);
});
