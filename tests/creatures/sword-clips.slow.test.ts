// The Rex's sword play clips, every clip, side and height: tests/creatures/creature-clips.test.ts has one case of each.

import { expect } from "bun:test";
import { CRESCENT_TICK, REX_SWEEP, SWEEP_TURN } from "../../content/creatures/rex-sword.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { CHAINS, CUTS, ENDS_ON, FLIGHTS, FROM_REST, SIDES, SWORD_CLIPS, TO_REST, heightsOf, swordPlay, timing } from "../fixtures/rex-sword.ts";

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
    expect([height, s.turnLow > grip - 0.2, s.turnHigh < grip + 0.2, s.blowLow > grip - 0.2, s.blowHigh < grip + 0.2]).toEqual([height, true, true, true, true]);
    expect([height, s.slope < 3, s.lowest > 0.5, s.feet < 0.001, s.jawTurn < 0.001]).toEqual([height, true, true, true, true]);
  }
});

test("a sword out of the jaws stays out of the Rex's own head, in every flight from either side", () => {
  for (const name of FLIGHTS) {
    for (const side of SIDES) expect([name, side, play.headCuts(name, side)]).toEqual([name, side, []]);
  }
});

test("every blow is on a moving blade, which stops the tick after", () => {
  for (const name of CUTS) {
    const [from, to] = timing(name).hit!;
    for (const side of SIDES) {
      for (const height of heightsOf(name)) {
        const steps = Array.from({ length: to - from + 1 }, (_, k) => play.tipStep(name, side, from + k, height));
        expect([name, side, height, Math.min(...steps) > 1.5, play.tipStep(name, side, to + 1, height) < 0.7]).toEqual([name, side, height, true, true]);
        // A slice and the finisher hold their coil until the blow. The sweep is already turning when its edge first leads.
        if (name !== "sword_sweep") expect([name, side, play.tipStep(name, side, from - 1, height) < 1.6]).toEqual([name, side, true]);
      }
    }
  }
});

test("the sweep's pass across the front is its fastest part, and the crescent leaves on it", () => {
  const [from, to] = timing("sword_sweep").hit!;
  for (const side of SIDES) {
    for (const height of heightsOf("sword_sweep")) {
      let turn = 0;
      for (let tick = from; tick <= SWEEP_TURN[1]; tick++) turn = Math.max(turn, play.tipStep("sword_sweep", side, tick, height));
      expect([side, height, play.tipStep("sword_sweep", side, CRESCENT_TICK, height) > turn, play.tipStep("sword_sweep", side, to, height) > turn]).toEqual([side, height, true, true]);
    }
  }
});

test("each clip starts and ends on the pose the clips around it have", () => {
  for (const side of SIDES) {
    for (const name of SWORD_CLIPS.filter((n) => !timing(n).loop && (TO_REST.includes(n) || ENDS_ON[n]))) expect([name, side, "end", play.endGap(name, side) < 0.01]).toEqual([name, side, "end", true]);
    for (const name of FROM_REST.filter((n) => n !== "sword_guard" && n !== "sword_parry")) expect([name, side, "start", play.startGap(name, side) < 0.01]).toEqual([name, side, "start", true]);
    // The sweep starts on the wound hold's first tick, and the parry on the guard's.
    expect([side, play.apart(play.at("sword_sweep", side, 0), play.at("sword_wound", side, 0)) < 0.01, play.apart(play.at("sword_parry", side, 0), play.at("sword_guard", side, 0)) < 0.01]).toEqual([side, true, true]);
  }
});

test("a recoil and a stagger throw the blade over several ticks, not one", () => {
  for (const name of ["sword_recoil", "sword_stagger"] as const) {
    for (const side of SIDES) {
      let most = 0;
      for (let tick = 1; tick < timing(name).frames; tick++) most = Math.max(most, play.tipStep(name, side, tick));
      expect([name, side, most < 3.2, play.tipStep(name, side, 1) > 1, play.tipStep(name, side, 2) > 1]).toEqual([name, side, true, true, true]);
    }
  }
});

test("the guard and the wound hold move a little on every turn of their loops", () => {
  for (const name of ["sword_guard", "sword_wound"] as const) {
    for (const side of SIDES) {
      const steps = Array.from({ length: timing(name).frames }, (_, tick) => play.tipStep(name, side, tick + 1));
      // The tip moves 2 cm or more in its fastest tick, and under 20 cm in any: a held pose that breathes.
      expect([name, side, Math.max(...steps) > 0.02, Math.max(...steps) < 0.2]).toEqual([name, side, true, true]);
    }
  }
});

test("the sweep's lean leaves the tail as level as the middle height has it", () => {
  for (const name of ["sword_wind", "sword_wound", "sword_sweep"] as const) {
    for (const height of ["low", "high"] as const) {
      let off = 0;
      for (let tick = 0; tick < timing(name).frames; tick++) off = Math.max(off, Math.abs(play.tailPitch(name, "l", tick, height) - play.tailPitch(name, "l", tick, "middle")));
      expect([name, height, off < 8]).toEqual([name, height, true]);
    }
  }
});
