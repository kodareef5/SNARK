// The debug bar's performance record: written in place with nothing made a frame, its rows by the frame and by the
// second, and its summary that leaves a picture's frames out.

import { expect, test } from "bun:test";
import type { App } from "../../client/core/app.ts";
import { FrameRing } from "../../client/core/assets/frames.ts";
import { C, CAPTURE_MS, CELLS, FLAG_AFTER_SHOT, FLAG_GPU, FLAG_SHOT, FRAME_FIELDS, FRAME_SLOTS, PerfRing, SECOND_FIELDS, T } from "../../client/core/debug/ring.ts";
import { FrameSampler, type FrameExtra } from "../../client/core/debug/sample.ts";
import { SpanRing } from "../../client/core/debug/spans.ts";
import { FramePacket } from "../../client/core/render/packet.ts";
import { stripComments } from "../../tools/policy.ts";

/**
 * Where a function's code would make something each time it runs: an array or record written out, `new`, a closure, a
 * template, a spread, or a call that hands back a new array or string. Indexing (`a[k]`) and blocks are not.
 */
function makes(fn: (...args: never[]) => unknown): string[] {
  const src = stripComments(fn.toString(), true).replace(/^[^{]*\{/, "");
  const found: string[] = [];
  for (const [what, re] of [
    ["an array", /(^|[=(,:?&|!]|\breturn)\s*\[/m],
    ["a record", /(^|[=(,:?]|\breturn)\s*\{/m],
    ["new", /\bnew\s/],
    ["a closure", /=>|\bfunction\b/],
    ["a template", /`/],
    ["a spread", /\.\.\./],
    ["a new array or string", /\.(map|filter|slice|concat|subarray|join|split|toFixed|flat|flatMap)\(|\bArray\.(from|of)\(|\bString\(|\bJSON\./],
  ] as const) if (re.test(src)) found.push(what);
  return found;
}

/** A frame as the sampler is handed it. */
const extra = (over: Partial<FrameExtra> = {}): FrameExtra => ({ build: 0, scene: 0, gpu: -1, glDraws: 0, longMs: 0, longTasks: 0, shotMs: 0, flags: 0, heap: 0, ...over });

/** An app as far as the sampler reads it: a session, a governor, the data utility's ring, no scene. */
interface Fake { frames: FrameRing | null; session: { stats: { rttTicks: number; margin: number; bytesIn: number; snapshots: number; corrections: number }; own: { x: number; y: number; z: number } }; scene: null; governor: { level: number }; interval: number; nowMs: number }
function app(frames: FrameRing | null): Fake {
  return { frames, session: { stats: { rttTicks: 3, margin: 2, bytesIn: 0, snapshots: 0, corrections: 0 }, own: { x: 10, y: 2, z: 30 } }, scene: null, governor: { level: 1 }, interval: 16, nowMs: 0 };
}

test("a frame's row is written in place: the sampler and the ring make nothing a frame, and it costs a few microseconds", () => {
  expect(makes(PerfRing.prototype.record)).toEqual([]);
  expect(makes(FrameSampler.prototype.sample)).toEqual([]);
  // The check sees what it looks for.
  expect(makes(function (this: { a: number[] }) { this.a = [1, 2]; })).toEqual(["an array"]);
  expect(makes(function (this: { a: object }) { this.a = { b: 1 }; })).toEqual(["a record"]);
  const ring = new PerfRing(), sampler = new FrameSampler(), a = app(new FrameRing()), p = new FramePacket(), e = extra();
  const t0 = performance.now(), n = 200_000;
  for (let i = 0; i < n; i++) {
    a.nowMs = i * 16.6;
    a.frames!.record(a.nowMs, 16.6, 4, 0, null, null);
    sampler.sample(ring, a as unknown as App, p, 4, 0, e);
  }
  const each = ((performance.now() - t0) * 1000) / n;
  expect(each).toBeLessThan(20);
  expect(ring.rows).toBe(n);
});

test("frames are rows of the data utility's frames, row for row, and the seconds keep where the survivor was", () => {
  const frames = new FrameRing(), ring = new PerfRing(), sampler = new FrameSampler(), a = app(frames), p = new FramePacket();
  p.drawCount = 900;
  p.triangles = 2_000_000;
  for (let i = 0; i < 300; i++) {
    a.nowMs = 1000 + i * 10;
    a.interval = i === 150 ? 80 : 10;
    a.session.own.x = 10 + i;
    a.session.stats.bytesIn += 100;
    frames.record(a.nowMs, a.interval, 4, 0, null, null);
    sampler.sample(ring, a as unknown as App, p, 4, 1, extra({ flags: i === 200 ? FLAG_SHOT : i === 201 ? FLAG_AFTER_SHOT : 0, gpu: i < 100 ? 5 : -1, heap: 300, shotMs: i === 200 ? 3 : 0 }));
  }
  expect(FRAME_FIELDS.length).toBe(CELLS + 1);
  for (const back of [0, 1, 99]) expect(ring.at[ring.row(back)]).toBe(frames.at[frames.row(back)]!);
  const rows = ring.frames(1000, 4000);
  expect(rows.length).toBe(300);
  expect([rows[150]![0], rows[150]![1 + C.interval], rows[150]![1 + C.draws], rows[150]![1 + C.triangles], rows[5]![1 + C.bytesIn], rows[0]![1 + C.rttMs]]).toEqual([1500, 80, 900, 2_000_000, 100, 100]);
  expect(rows[99]![1 + C.flags]! & FLAG_GPU).toBe(FLAG_GPU);
  // Three seconds, the last whole; each knows where the survivor was at its end.
  const seconds = ring.secondRows(1000);
  expect(seconds.map((s) => [s[0], s[1], s[SECOND_FIELDS.indexOf("x")]])).toEqual([[0, 100, 109], [1, 100, 209], [2, 100, 309]]);
  expect(seconds[1]![SECOND_FIELDS.indexOf("over50")]).toBe(1);
  expect(seconds[0]![SECOND_FIELDS.indexOf("gpuMs")]).toBe(5);
  expect(seconds[2]![SECOND_FIELDS.indexOf("gpuMs")]).toBe(-1);
  // The picture's frame and the one after are left out of the summary, and named so.
  const sum = ring.summary(1000, 4000);
  expect([sum.frames, sum.left, sum.middle, sum.worst, sum.gpu?.frames, sum.gpu?.middle, sum.heap]).toEqual([298, 2, 10, 80, 100, 5, 300]);
  expect(sum.over50).toBeCloseTo(1 / 298, 3);
  expect(ring.worst(1000, 4000, 3).map((r) => r[1 + C.interval])).toEqual([80, 10, 10]);
});

test("a second includes its first frame’s changes and every long task", () => {
  const ring = new PerfRing();
  ring.totals[T.requests] = 42;
  ring.totals[T.cityMade] = 4;
  ring.record(990);
  ring.totals[T.requests] = 47;
  ring.longTasks = 3;
  ring.sample[C.longMs] = 190;
  ring.record(1005);
  ring.sample[C.longMs] = 0;
  ring.record(1020);
  const seconds = ring.secondRows(0);
  expect(seconds.map(s => s[SECOND_FIELDS.indexOf("requests")])).toEqual([0, 5]);
  expect(seconds.map(s => s[SECOND_FIELDS.indexOf("cityMade")])).toEqual([4, 0]);
  expect(seconds[1]![SECOND_FIELDS.indexOf("longTasks")]).toBe(3);
  expect(ring.summary(1000, 1020)).toMatchObject({ longTasks: 3, longMs: 190 });
  expect(ring.summary(1020, 1020)).toMatchObject({ longTasks: 0, longMs: 0 });
});

test("the ring holds its last frames and seconds, and a second no frame was drawn in is empty", () => {
  const ring = new PerfRing();
  for (let i = 0; i < FRAME_SLOTS + 10; i++) {
    ring.sample[C.interval] = 16;
    ring.totals[T.requests] = i;
    ring.record(i < 100 ? i * 10 : 5000 + i * 10);
  }
  expect(ring.row(FRAME_SLOTS)).toBe(-1);
  expect(ring.frames(0, Infinity).length).toBe(FRAME_SLOTS);
  const seconds = ring.secondRows(0);
  // Seconds 1 to 4 had no frame, so they are not rows.
  expect(seconds[0]![0]).toBe(0);
  expect(seconds[1]![0]).toBe(6);
  expect(seconds[0]![SECOND_FIELDS.indexOf("requests")]).toBe(99);
});

test("the seconds a capture takes are those of its window, not every second held", () => {
  const ring = new PerfRing();
  // Ten minutes at 10 frames a second.
  for (let f = 0; f < 6000; f++) {
    ring.sample[C.interval] = 100;
    ring.record(f * 100);
  }
  const to = 600_000, from = to - 180_000;
  const rows = ring.secondRows(from, from, to), second = SECOND_FIELDS.indexOf("second");
  expect(rows.length).toBe(180);
  expect([rows[0]![second], rows.at(-1)![second]]).toEqual([0, 179]);
});

test("the frame ring holds a whole capture at 120 fps and at 144 fps", () => {
  for (const fps of [120, 144]) {
    const ring = new PerfRing(), step = 1000 / fps, frames = Math.round((CAPTURE_MS / 1000 + 20) * fps);
    for (let i = 0; i < frames; i++) {
      ring.sample[C.interval] = step;
      ring.record(i * step);
    }
    const to = (frames - 1) * step, from = to - CAPTURE_MS, rows = ring.frames(from, to, from);
    // The first row kept is the first frame of the capture, not a later one.
    expect(rows[0]![0], `${fps} fps`).toBeLessThan(step + 0.01);
    expect(rows.length, `${fps} fps`).toBeGreaterThanOrEqual(Math.floor((CAPTURE_MS / 1000) * fps));
  }
});

test("the frame ring and the span ring together stay under 24 MB", () => {
  let bytes = 0;
  for (const ring of [new PerfRing(), new SpanRing()]) {
    for (const field of Object.values(ring)) if (ArrayBuffer.isView(field)) bytes += field.byteLength;
  }
  expect(bytes).toBeLessThan(24e6);
});

test("the frames since a time are counted by binary search, also after the ring wraps", () => {
  const ring = new PerfRing();
  expect(ring.since(0)).toBe(0);
  for (let i = 0; i < FRAME_SLOTS + 500; i++) ring.record(i * 10);
  const latest = (FRAME_SLOTS + 499) * 10;
  expect([ring.since(latest + 1), ring.since(latest), ring.since(latest - 95), ring.since(-1)]).toEqual([0, 1, 10, FRAME_SLOTS]);
  // The count agrees with a walk back through the rows.
  for (const at of [latest - 12_345, latest - 100_000]) {
    let n = 0;
    while (ring.row(n) >= 0 && ring.at[ring.row(n)]! >= at) n++;
    expect(ring.since(at)).toBe(n);
  }
});
