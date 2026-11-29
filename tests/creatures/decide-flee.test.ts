// A fleer the decider steers turns the long way round rather than sweep its facing across what it flees, where the long
// way is open. Off, it turns the short way, as today.
import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { draw } from "../../tools/decide/random.ts";
import { build, play } from "../../tools/decide/setups.ts";

function escape(seed: number, policy: "off" | "rule"): { caught: boolean; arrived: boolean; seconds: number } {
  const b = build(draw("intentU", seed));
  const t = play(b, { point: "nav.ring", policy });
  b.lab.host.shutdown();
  return { caught: b.caught, arrived: t.arrivedAt >= 0, seconds: t.arrivedAt / TICK_RATE };
}

test("a parasaur turning from a threat in a U turns away from it and gets clear", () => {
  // Layout 10's escape: the short turn to its way would face it across the threat at its mouth.
  expect(escape(30, "off").caught).toBe(true);
  expect(escape(30, "rule")).toMatchObject({ caught: false, arrived: true });
});

test("a trike backed against a wall still turns the short way and gets clear soon", () => {
  // Layout 18's escape: the long way round is into the U's closed end, where it would stand pressed for seconds.
  const rule = escape(54, "rule");
  expect(rule).toMatchObject({ caught: false, arrived: true });
  expect(rule.seconds).toBeLessThan(40);
});
