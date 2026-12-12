// A whole server and whole clients with a round trip between them. The benchmark's probe at a size a test can afford.

import { expect, test } from "bun:test";
import { BACK_MS } from "../../client/core/led-late.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { watch } from "../../tools/bench/latency.ts";
import { watchLed } from "../fixtures/led-watch.ts";
import { field } from "../kit/kit.ts";

test("clients a round trip from the server, among more walking creatures than a snapshot carries, see none step back and none blink out", () => {
  // 300 bytes a snapshot carries about a third of the herd's moves.
  for (const rtt of [100, 200]) {
    const r = watch({ rtt, clients: 2, species: "core:grazer", herd: 80, settle: 0, seconds: 4, game: { snapshotBytes: 300 } });
    expect(r.moves).toBeGreaterThan(2000);
    expect([r.back, r.blinks, r.undecodable]).toEqual([0, 0, 0]);
    // The herd is all there in the time its creates take to send, however far the client is.
    expect(r.filled).toBeLessThan(1.2);
    expect(r.shown).toBeGreaterThan(70);
    expect(r.bytes).toBeLessThan(300 * 30);
  }
});

test("a client 200 ms from the server sees its led body run smoothly and has it back", () => {
  // The slow file walks every link and a way with a turn in it.
  const rtt = 200, ticks = (rtt * TICK_RATE) / 1000;
  const r = watchLed({ latencyMs: rtt / 2 }, { x: 20, z: 30 }, 3);
  expect(r.moved).toBeGreaterThan(15);
  // No drawn step is over what its speed covers in a frame and a half, and none turns back.
  expect(r.most).toBeLessThan((r.speed * 1.5) / 60);
  expect([r.back, r.corrections]).toEqual([0, 0]);
  expect([r.chip, r.orbit]).toEqual([["Sir. EE is leading · W A S D or Space takes over", null], [true, false]]);
  // W reaches the server, its tick is stepped, and the snapshot comes back: a round trip, the input's margin and a frame.
  expect(r.led).toBe(false);
  expect(r.resumed).toBeGreaterThan(0);
  expect(r.resumed).toBeLessThanOrEqual(ticks + 4);
  // The drawn body was behind by the ticks the page predicts ahead of what it draws of others; that fades in BACK_MS.
  expect(r.offset).toBeGreaterThan(0.3);
  expect(r.offset).toBeLessThan((r.speed * (ticks + 5)) / TICK_RATE);
  expect(r.faded).toBeLessThanOrEqual(BACK_MS + 50);
});

test("a client 200 ms from the server sees its led flight drawn in even steps, and takes it back in the air", () => {
  // The slow file flies it over every link.
  const r = watchLed({ latencyMs: 100 }, { x: 0, z: 110 }, 4, field(), true);
  expect(r.top).toBeGreaterThan(15);
  expect(r.moved).toBeGreaterThan(30);
  expect(r.aloft).toBeGreaterThan(120);
  // No drawn step is over what its top speed covers in a frame and a half, none turns back, and nothing was predicted or corrected.
  expect(r.most).toBeLessThan((r.top * 1.5) / 60);
  expect([r.back, r.corrections, r.led]).toEqual([0, 0, false]);
  // Taken back in a boost, its page predicts from the snapshot a round trip on, and what is between the two fades.
  expect(r.resumed).toBeGreaterThan(0);
  expect(r.resumed).toBeLessThanOrEqual((200 * TICK_RATE) / 1000 + 4);
  expect(r.faded).toBeLessThanOrEqual(BACK_MS + 50);
});
