// The Rex's sword play clips, every clip, side and height: tests/creatures/creature-clips.test.ts has one case of each.

import { expect } from "bun:test";
import { REX_SWEEP, SWEEP_TURN } from "../../content/creatures/rex-sword.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { CHAINS, CUTS, FROM_REST, SIDES, SWORD_CLIPS, TO_REST, heightsOf, swordPlay, timing } from "../fixtures/rex-sword.ts";

const play = fromArt(swordPlay);

test("every Rex sword clip keeps the sword 2.5 m off its rider, at every height", () => {
  for (const name of SWORD_CLIPS) {
    for (const side of SIDES) {
      for (const height of heightsOf(name)) expect([name, side, height, play.riderGap(name, side, height) > 2.5]).toEqual([name, side, height, true]);
    }
  }
});

test("each cut leads with its edge through its hit window", () => {
  for (const name of CUTS) {
    for (const side of SIDES) {
      for (const height of heightsOf(name)) expect([name, side, height, play.edgeLead(name, side, height) > 0.8]).toEqual([name, side, height, true]);
    }
  }
});

test("each cut carries the blade to the Rex's other side", () => {
  for (const name of SWORD_CLIPS.filter((n) => timing(n).crosses)) {
    for (const side of SIDES) {
      const c = play.crossing(name, side);
      expect([name, side, c.start > 0.5, c.cut < 0, c.end < -0.5, c.degrees < 2, c.metres < 0.3]).toEqual([name, side, true, true, true, true, true]);
    }
  }
});

test("a right clip mirrors the left at the jaw, with its feet on the idle's stance", () => {
  for (const name of SWORD_CLIPS) {
    const gap = play.mirrorGap(name);
    expect([name, gap.jaw < 0.005, gap.jawTurn < 0.05, gap.grip < 0.005, gap.blade < 0.05]).toEqual([name, true, true, true, true]);
    for (const side of SIDES) {
      const stance = play.stanceGap(name, side);
      if (FROM_REST.includes(name)) expect([name, side, "first", stance.first < 0.03]).toEqual([name, side, "first", true]);
      if (TO_REST.includes(name)) expect([name, side, "last", stance.last < 0.03]).toEqual([name, side, "last", true]);
    }
  }
});

test("a chained slice from either side starts in the pose the one before left it in", () => {
  for (const [first, next] of CHAINS) {
    for (const side of SIDES) {
      const gap = play.chainGap(first, next, side);
      expect([first, side, gap.bones < 0.005, gap.grip < 0.005, gap.blade < 0.05]).toEqual([first, side, true, true, true]);
    }
  }
});

test("a sword out of the jaws is defined each tick and joins them at both ends", () => {
  for (const name of SWORD_CLIPS.filter((n) => timing(n).regrip)) {
    for (const side of SIDES) {
      const f = play.flight(name, side);
      expect([name, side, f.defined, f.from, f.to, f.turn < 30, f.step < 1.5, f.top > 2]).toEqual([name, side, true, 0, 0, true, true, true]);
    }
  }
});

test("the sweep from the right passes at its three heights, level and off the ground", () => {
  for (const height of ["low", "middle", "high"] as const) {
    const s = play.sweep("r", height, SWEEP_TURN), grip = REX_SWEEP[height].grip;
    expect([height, s.turnLow > grip - 0.2, s.turnHigh < grip + 0.2, s.blowLow > grip - 0.45, s.blowHigh < grip + 0.2]).toEqual([height, true, true, true, true]);
    expect([height, s.slope < 3, s.lowest > 0.5, s.feet < 0.001, s.jawTurn < 0.001]).toEqual([height, true, true, true, true]);
  }
});
