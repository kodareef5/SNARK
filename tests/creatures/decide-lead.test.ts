// A hunter the decider steers, off the ladder, aims where its prey will be when it gets there; off, it aims where the prey
// stands, as today.
import { expect, test } from "bun:test";
import { draw } from "../../tools/decide/random.ts";
import { build, play } from "../../tools/decide/setups.ts";

function chase(seed: number, policy: "off" | "rule"): number {
  const b = build(draw("chaseLine", seed));
  const t = play(b, { point: "nav.ring", policy });
  b.lab.host.shutdown();
  return t.arrivedAt;
}

test("a stego leading prey that walks across its path bites; aiming at it does not", () => {
  // Layout 12 in the open: a dodo runs a line across the hunter's front.
  expect(chase(34, "off")).toBe(-1);
  expect(chase(34, "rule")).toBeGreaterThan(0);
});
