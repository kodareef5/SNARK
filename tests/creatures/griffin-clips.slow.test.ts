// The griffin's clips, every one and every frame: what tests/creatures/griffin-clips.test.ts tries on a few.

import { expect } from "bun:test";
import { clearance, slides } from "../../tools/griffin/measure.ts";
import { GAITS, GROUND, apart, clip, joints, rig } from "../fixtures/griffin.ts";
import { test } from "../fixtures/needs-art.ts";

test("a planted foot holds in every gait", () => {
  for (const name of GAITS) {
    for (const s of slides(name)) expect([name, s.sole, s.planted >= 4, s.along < 0.02, s.across < 0.01]).toEqual([name, s.sole, true, true, true]);
  }
});

test("the wings stay clear of a rider and a passenger in every ground clip", () => {
  for (const name of GROUND) {
    expect([name, clearance(name, "seat").least > 0.25, clearance(name, "seat_2").least > 0.15]).toEqual([name, true, true]);
  }
});

test("no clip snaps: no joint goes farther in a tick than a wing tip does in the pounce", () => {
  // The fastest thing it does is a wing's outer feathers as it pounces, about a metre a tick.
  for (const [name, c] of rig.clips) {
    let step = 0, before = joints(name, 0);
    for (let f = 1; f < c.frames; f++) {
      const now = joints(name, f);
      step = Math.max(step, apart(before, now));
      before = now;
    }
    expect([name, step < 1.2]).toEqual([name, true]);
    // A clip the body plays on the ground keeps its feet's bones within reach: nothing flies off.
    expect([name, clip(name).root.every((v) => Math.abs(v) < 3)]).toEqual([name, true]);
  }
});
