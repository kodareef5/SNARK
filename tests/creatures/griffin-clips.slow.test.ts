// The griffin's clips, every one and every frame: what tests/creatures/griffin-clips.test.ts tries on a few.

import { expect } from "bun:test";
import { kit } from "../../content/creatures/griffin.ts";
import { clearance, slides } from "../../tools/griffin/measure.ts";
import { GAITS, GROUND, apart, clip, joints, rig } from "../fixtures/griffin.ts";
import { test } from "../fixtures/needs-art.ts";

test("a planted foot holds in every gait", () => {
  for (const name of GAITS) {
    for (const s of slides(name)) expect([name, s.sole, s.planted >= 4, s.along < kit(0.025), s.across < kit(0.0125)]).toEqual([name, s.sole, true, true, true]);
  }
});

test("the wings stay clear of a rider and a passenger in every ground clip", () => {
  for (const name of GROUND) {
    expect([name, clearance(name, "seat").least > 0.2, clearance(name, "seat_2").least > 0.1]).toEqual([name, true, true]);
  }
});

test("no clip snaps: no joint goes farther in a tick than a wing's feathers do", () => {
  // The fastest thing it does is a wing's outer feathers as it pounces: 1.25 m a tick on the kit. The limit is 1.5 m.
  for (const [name, c] of rig.clips) {
    let step = 0, before = joints(name, 0);
    for (let f = 1; f < c.frames; f++) {
      const now = joints(name, f);
      step = Math.max(step, apart(before, now));
      before = now;
    }
    expect([name, step < kit(1.5)]).toEqual([name, true]);
    // A clip the body plays on the ground keeps its feet's bones within reach: nothing flies off.
    expect([name, clip(name).root.every((v) => Math.abs(v) < kit(3.75))]).toEqual([name, true]);
  }
});
