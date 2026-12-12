// Every link a player's own led body is watched over, straight and round a wall (tests/fixtures/led-watch.ts).

import { expect, test } from "bun:test";
import { BACK_MS } from "../../client/core/led-late.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { LinkOptions } from "../../shared/net/loopback.ts";
import { watchLed } from "../fixtures/led-watch.ts";
import { BAD_LINK, field, yard } from "../kit/kit.ts";

/** A link, and the round trip in milliseconds its hand-back is held to. */
const LINKS: readonly (readonly [name: string, link: LinkOptions, rtt: number])[] = [
  ["no delay", {}, 0],
  ["100 ms", { latencyMs: 50 }, 100],
  ["300 ms", { latencyMs: 150 }, 300],
  ["a lossy line", BAD_LINK, 280],
];

for (const [name, link, rtt] of LINKS) {
  for (const [way, place, to] of [["straight", field(), { x: 30, z: 40 }], ["round a wall", yard(), { x: 0, z: 14 }]] as const) {
    test(`led ${way} over ${name}: drawn in even steps and handed back`, () => {
      // The key comes while it still runs: round the wall it is there in under three seconds.
      const r = watchLed(link, to, way === "straight" ? 5 : 2, place), ticks = (rtt * TICK_RATE) / 1000;
      expect(r.moved).toBeGreaterThan(way === "straight" ? 25 : 8);
      expect(r.most).toBeLessThan((r.speed * 1.5) / 60);
      expect([r.back, r.corrections, r.led]).toEqual([0, 0, false]);
      expect([r.chip, r.orbit]).toEqual([["Sir. EE is leading · W A S D or Space takes over", null], [true, false]]);
      expect(r.resumed).toBeGreaterThan(0);
      expect(r.resumed).toBeLessThanOrEqual(ticks + 4);
      expect(r.offset).toBeLessThan((r.speed * (ticks + 5)) / TICK_RATE);
      expect(r.faded).toBeLessThanOrEqual(BACK_MS + 50);
    });
  }
}
