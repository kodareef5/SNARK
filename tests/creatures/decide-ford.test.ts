// At a ford, under the rule every search may swim, priced at the body's walk over its swim, and a straight line over
// water deep enough to swim is searched first: a mover takes the quicker way at real pace. Off keeps today's dry way.
import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { draw } from "../../tools/decide/random.ts";
import { build, play } from "../../tools/decide/setups.ts";

function ford(seed: number, policy: "off" | "rule"): { round: boolean; seconds: number; oracle: number } {
  const b = build(draw("ford", seed));
  const t = play(b, { point: "nav.ring", policy });
  b.lab.host.shutdown();
  return { round: t.round, seconds: t.arrivedAt < 0 ? Infinity : t.arrivedAt / TICK_RATE, oracle: b.oracle!.seconds };
}

test("a raptor swims a short ford rather than walk a dry way twice as long", () => {
  const rule = ford(6, "rule"), off = ford(6, "off");
  expect(off.round).toBe(true);
  expect(rule.round).toBe(false);
  expect(rule.seconds).toBeLessThan(1.1 * rule.oracle);
  expect(off.seconds).toBeGreaterThan(2 * rule.seconds);
});

test("a stego, which swims faster than it walks, crosses where today it goes round", () => {
  const rule = ford(32, "rule"), off = ford(32, "off");
  expect(off.round).toBe(true);
  expect(rule.round).toBe(false);
  expect(rule.seconds).toBeLessThan(1.1 * rule.oracle);
});

test("a raptor whose dry way is short still goes round under the rule", () => {
  // Pair 3's other side: the same U and water, the dry way short.
  const rule = ford(5, "rule");
  expect(rule.round).toBe(true);
  expect(rule.seconds).toBeLessThan(1.1 * rule.oracle);
});
