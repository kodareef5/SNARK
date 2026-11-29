// The lab may leave a body wholly to today's code (Decide.spared) while the decider steers the rest.
import { expect, test } from "bun:test";
import { SCENES, decideBy, hashes } from "../fixtures/decide-scenes.ts";

function play(name: string, way: string, spare: boolean): number[] {
  const s = SCENES[name]!(1);
  try {
    decideBy(s.w, way);
    if (spare) s.w.host.decide.spared = new Set(s.movers);
    return hashes(s);
  } finally {
    s.w.host.shutdown();
  }
}

test("a spared mover under the rule plays as under today's code, to the bit", () => {
  // deadEnd: the rule gets this raptor out of the U, today's code leaves it at the wall.
  const off = play("deadEnd", "off", false), rule = play("deadEnd", "nav.snag=rule,nav.ring=rule", false);
  expect(rule).not.toEqual(off);
  expect(play("deadEnd", "nav.snag=rule,nav.ring=rule", true)).toEqual(off);
});
