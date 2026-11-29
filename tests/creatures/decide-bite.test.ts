// A hunter stops to bite once its prey is within reach along the bite's slant from its eye, not on the flat: a tall
// hunter that stopped on the flat pressed bite at a small prey its bite never reached.
import { expect, test } from "bun:test";
import { draw } from "../../tools/decide/random.ts";
import { build, play } from "../../tools/decide/setups.ts";

test("a parasaur after a running dodo bites it, today's code and the rule alike", () => {
  // chaseLine 3: it used to trail the dodo 4.3 to 4.7 m behind for the whole hunt, pressing bite.
  for (const policy of ["off", "rule"] as const) {
    const b = build(draw("chaseLine", 3));
    const t = play(b, { point: "nav.ring", policy });
    b.lab.host.shutdown();
    expect(t.arrivedAt).toBeGreaterThan(0);
  }
});

test("a rex bites a dodo standing at the end of a U, where it pressed bite 26 times", () => {
  const b = build(draw("intentU", 23));
  const t = play(b, { point: "nav.ring", policy: "off" });
  b.lab.host.shutdown();
  expect(t.arrivedAt).toBeGreaterThan(0);
});
