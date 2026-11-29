// Where the decider steers, a mover heading straight tries the line for its whole body, not an eye's ray: a gap narrower
// than it, or water it would swim, sends it to search first. Off, it walks the ray's line, as today.
import { expect, test } from "bun:test";
import { draw, type Family } from "../../tools/decide/random.ts";
import { build, play } from "../../tools/decide/setups.ts";

function walk(family: Family, seed: number, policy: "off" | "rule"): { arrived: number; round: boolean } {
  const b = build(draw(family, seed));
  const t = play(b, { point: "nav.ring", policy });
  b.lab.host.shutdown();
  return { arrived: t.arrivedAt, round: t.round };
}

test("a rex sent at a gap narrower than its body goes round and arrives", () => {
  // Gap pair 4's rex side: the line through the gap is open to the eye; today it walks in and wedges.
  expect(walk("gap", 8, "off").arrived).toBe(-1);
  expect(walk("gap", 8, "rule")).toMatchObject({ round: true });
  expect(walk("gap", 8, "rule").arrived).toBeGreaterThan(0);
});

test("a parasaur in the city no longer walks through an opening its search calls shut", () => {
  // Miami 500005: an entry piece the body squeezes through into a room its search cannot leave.
  expect(walk("miami", 500005, "off").arrived).toBe(-1);
  expect(walk("miami", 500005, "rule").arrived).toBeGreaterThan(0);
});
