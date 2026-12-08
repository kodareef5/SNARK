// How a creature whose wield has moves is posed (shared/anim/wielded.ts, reached from creaturePose through SWORD): at
// rest in its sword idle, in each act by that move's clip for the side its blade is on, in and out of the rest between
// them, with its jaw as the clip has it and the sweep's lean. The moves are the Rex's as a later lane will give them
// (tests/fixtures/sword-moves.ts): the game's Rex has none. tests/creatures/wield-pose.slow.test.ts walks every tick.

import { expect } from "bun:test";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { FADE, SWORD, idleOf } from "../../shared/anim/creature.ts";
import { Gait } from "../../shared/anim/gait.ts";
import { LAYER_EAT, LAYER_FLINCH } from "../../shared/anim/pose.ts";
import { FADE_IN, playing } from "../../shared/anim/wielded.ts";
import { PI } from "../../shared/math/scalar.ts";
import { ACT_COOL, ACT_DRAW, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { HEIGHT_HIGH, HEIGHT_LOW, HEIGHT_MIDDLE, LOWER_GUARD, POWER_HEIGHT_SHIFT, RECOVER_LOWER } from "../../shared/sim/wield.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { REX_MOVES, REX_SLICES } from "../fixtures/sword-moves.ts";
import { JOINED, LEFT, PLAYED, RIGHT, SEED, SIDES, START, apart, crosses, eased, swordPose } from "../fixtures/sword-pose.ts";

const rex = fromArt(swordPose);
/** The jaw is left out where a fade is checked: it is never faded. */
const JAW: ReadonlySet<number> = new Set(rex ? [rex.jaw] : []);
const SLICE = REX_SWORD.sword_slice_1, BACK = REX_SWORD.sword_slice_2, FINISH = REX_SWORD.sword_finish, WIND = REX_SWORD.sword_wind;

test("each act of a wielder with moves is posed from its move's clip, on both sides", () => {
  expect(SWORD.pose).not.toBeNull();
  for (const side of SIDES) {
    for (const p of PLAYED) {
      // A tick past its way in and short of its way out: the game's pose is the clip's, jaw and all.
      const s = p.from + 7, state = rex.wielder(p.act, side, p.power);
      expect([p.clip, p.power, side, apart(rex.drawn(state, START + s), rex.clipped(p.clip, side, s - p.from))]).toEqual([p.clip, p.power, side, 0]);
      expect(playing(rex.anim, state, START + s).clip).toBe(rex.clipOf(p.clip, side));
    }
  }
  // A clip for the right is not the left's: the blade is out the other side.
  expect(apart(rex.clipped("sword_slice_1", LEFT, 10), rex.clipped("sword_slice_1", RIGHT, 10))).toBeGreaterThan(0.1);
});

test("a wind-up and a sweep lean to the height in the wield word", () => {
  for (const height of [HEIGHT_HIGH, HEIGHT_LOW]) {
    const power = height << POWER_HEIGHT_SHIFT;
    // The wind-up as its lean comes in, the wound hold, the sweep at its whole lean and as the lean goes out.
    for (const [act, s, clip, frame] of [[ACT_DRAW, 9, "sword_wind", 9], [ACT_DRAW, WIND.frames + 34, "sword_wound", 4], [ACT_RELOAD, 12, "sword_sweep", 12], [ACT_RELOAD, 38, "sword_sweep", 38]] as const) {
      const leaned = rex.drawn(rex.wielder(act, LEFT, power), START + s);
      expect([clip, s, height, apart(leaned, rex.clipped(clip, LEFT, frame, height))]).toEqual([clip, s, height, 0]);
      expect(apart(leaned, rex.clipped(clip, LEFT, frame, HEIGHT_MIDDLE))).toBeGreaterThan(0.02);
    }
  }
  // A cut has no height: the bits that say it joined lean nothing.
  expect(apart(rex.drawn(rex.wielder(ACT_SWING, RIGHT, 2 | JOINED), START + 6), rex.clipped("sword_slice_2", RIGHT, 6))).toBe(0);
});

test("a wielder with moves rests in its sword idle, and plays none of its idles", () => {
  const a = rex.anim;
  expect(a.idles.length).toBeGreaterThan(1);
  for (const side of SIDES) {
    for (let which = -1; which < a.idles.length; which++) {
      // A tick of a turn of its idle in which a Rex with no sword stands, looks about or calls.
      let turn = 0;
      while (idleOf(a, SEED, turn * a.slot) !== which) turn++;
      const tick = turn * a.slot + FADE + 3 - SEED;
      expect([side, which, apart(rex.drawn(rex.wielder(ACT_NONE, side), tick), rex.clipped("sword_idle", side, tick + SEED))]).toEqual([side, which, 0]);
    }
  }
  // A flinch and a gulp turn its head and leave its jaw shut on the grip.
  const still = rex.clipped("sword_idle", LEFT, START + SEED), shut = rex.jawOf(still);
  for (const layer of [LAYER_FLINCH, LAYER_EAT]) {
    const st = rex.wielder(ACT_NONE, LEFT);
    st.layer = layer;
    st.layerStart = (START - 3) & 255;
    const p = rex.drawn(st, START);
    if (layer === LAYER_FLINCH) expect(apart(p, still)).toBeGreaterThan(0.001);
    expect(rex.jawOf(p)).toEqual(shut);
  }
});

test("turning on the spot, a wielder with moves keeps its neck and head on its sword idle", () => {
  const a = rex.anim, neck = new Set(a.neck), g = new Gait();
  g.spin = a.spinAt;
  for (const side of SIDES) {
    const idle = rex.clipped("sword_idle", side, START + SEED);
    for (const quarters of [0.3, -0.7]) {
      g.turned = (quarters * PI) / 2;
      const p = rex.drawn(rex.wielder(ACT_NONE, side), START, g);
      for (const b of neck) expect([side, quarters, b, apart(p.slice(b * 4, b * 4 + 4), idle.slice(b * 4, b * 4 + 4))]).toEqual([side, quarters, b, 0]);
      expect(apart(p, idle)).toBeGreaterThan(0.01);
    }
  }
});

test("a cut chained in time starts in the pose the cut before left, and any other comes in from the rest", () => {
  for (const side of SIDES) {
    const other = side ^ 1;
    for (const [step, first, next, timing] of [[2, "sword_slice_1", "sword_slice_2", SLICE], [3, "sword_slice_2", "sword_finish", BACK]] as const) {
      // The cut before on its join tick, had it gone on, is the joined cut's first tick: body and sword.
      const on = rex.drawn(rex.wielder(ACT_SWING, side, step - 1), START + timing.join), swordOn = rex.sword(rex.wielder(ACT_SWING, side, step - 1), START + timing.join);
      const joined = rex.wielder(ACT_SWING, other, step | JOINED);
      expect([next, side, apart(rex.drawn(joined, START), on) < 1e-4]).toEqual([next, side, true]);
      expect([next, side, apart(rex.sword(joined, START), swordOn) < 1e-3]).toEqual([next, side, true]);
      // The tick before the join is a tick's motion from it, no more: nothing is faded there.
      expect(apart(rex.drawn(joined, START), rex.clipped(next, other, 0))).toBe(0);
      expect(apart(rex.drawn(rex.wielder(ACT_SWING, side, step - 1), START + timing.join - 1), rex.clipped(first, side, timing.join - 1))).toBe(0);
      // Chained late, as its clip ended, the same cut begins from the rest the cut before went out into.
      const slow = rex.wielder(ACT_SWING, other, step), rest = rex.drawn(rex.wielder(ACT_NONE, other), START);
      expect(apart(rex.drawn(slow, START), rest)).toBe(0);
      expect(apart(rest, rex.clipped(next, other, 0))).toBeGreaterThan(0.02);
    }
    // A cut from rest begins in the idle as it stands that tick, and eases onto its clip over FADE_IN ticks.
    expect(apart(rex.drawn(rex.wielder(ACT_NONE, side), START), rex.clipped("sword_slice_1", side, 0))).toBeGreaterThan(0.005);
    for (let s = 0; s <= FADE_IN + 1; s++) {
      const want = rex.mixed(rex.drawn(rex.wielder(ACT_NONE, side), START + s), rex.clipped("sword_slice_1", side, s), eased(s / FADE_IN));
      expect([side, s, apart(rex.drawn(rex.wielder(ACT_SWING, side, 1), START + s), want, JAW)]).toEqual([side, s, 0]);
    }
  }
});

test("an act goes out into the rest over its own last ticks, on the side its blade ends", () => {
  for (const side of SIDES) {
    for (const p of PLAYED.filter((q) => q.act !== ACT_DRAW && q.act !== ACT_HOLD)) {
      const ticks = p.ticks ?? REX_SWORD[p.clip].frames, after = crosses(p) ? side ^ 1 : side;
      const acted = (s: number): number[] => rex.drawn(rex.wielder(p.act, side, p.power), START + s);
      const rested = (s: number): number[] => rex.drawn(rex.wielder(ACT_NONE, after), START + s);
      // The clip alone until FADE ticks from the act's end: the finisher's 56 ticks are not cut short at the first cut's 40.
      expect([p.clip, side, apart(acted(ticks - FADE), rex.clipped(p.clip, side, ticks - FADE))]).toEqual([p.clip, side, 0]);
      // Then it eases into the rest as that stands each tick, and is all but there on its last.
      for (let s = ticks - FADE; s < ticks; s++) {
        const want = rex.mixed(rested(s), rex.clipped(p.clip, side, s), eased((ticks - s) / FADE));
        expect([p.clip, side, s, apart(acted(s), want, JAW)]).toEqual([p.clip, side, s, 0]);
      }
      expect([p.clip, side, apart(acted(ticks - 1), rested(ticks - 1)) < 0.03]).toEqual([p.clip, side, true]);
      // Drawn a moment past its end, before the body says it rests, it is the rest.
      expect(apart(acted(ticks + 0.5), rested(ticks + 0.5))).toBe(0);
    }
  }
});

test("the jaw opens only while the sword is out of it", () => {
  const shut = rex.jawOf(rex.clipped("sword_idle", LEFT, 0)), flight = SLICE.regrip, state = (): ReturnType<typeof rex.wielder> => rex.wielder(ACT_SWING, LEFT, 1);
  let opened = 0;
  for (let s = 0; s < SLICE.frames; s++) {
    // On every tick the jaw is the clip's own with the hold's clamp, whatever the fade.
    const jaw = rex.jawOf(rex.drawn(state(), START + s)), open = apart(jaw, shut) > 1e-4;
    expect([s, jaw]).toEqual([s, rex.jawOf(rex.clipped("sword_slice_1", LEFT, s))]);
    // Open from the tick the sword leaves to the tick before it is caught.
    expect([s, open]).toEqual([s, s >= flight.from && s < flight.to]);
    if (open) opened++;
  }
  expect(opened).toBe(flight.to - flight.from);
  // A flinch as the blow lands, and one in the flight, change nothing of the jaw.
  for (const s of [SLICE.hit[0], flight.from + 2]) {
    const st = state();
    st.layer = LAYER_FLINCH;
    st.layerStart = (START + s - 3) & 255;
    expect(rex.jawOf(rex.drawn(st, START + s))).toEqual(rex.jawOf(rex.clipped("sword_slice_1", LEFT, s)));
  }
});

test("the sword is out the word's side, and in the air through its act's flight", () => {
  const blade = (m: readonly number[]): number[] => m.slice(9, 12);
  for (const side of SIDES) {
    const sign = side ? -1 : 1;
    // At rest the blade is out its side of the Rex.
    expect(blade(rex.sword(rex.wielder(ACT_NONE, side), START))[0]! * sign).toBeGreaterThan(0.5);
    // Through a cut and its re-grip it is where wieldIn has it on the clip, and it ends out the other side.
    for (let s = FADE_IN; s <= FINISH.frames - FADE; s++) {
      expect([side, s, apart(rex.sword(rex.wielder(ACT_SWING, side, 3), START + s), rex.flown("sword_finish", side, s)) < 1e-9]).toEqual([side, s, true]);
    }
    const mid = (FINISH.regrip.from + FINISH.regrip.to) / 2;
    const [held, flying] = [FINISH.regrip.from, mid].map((s) => rex.sword(rex.wielder(ACT_SWING, side, 3), START + s));
    expect(Math.hypot(flying[0]! - held[0]!, flying[1]! - held[1]!, flying[2]! - held[2]!)).toBeGreaterThan(0.5);
    expect(blade(rex.sword(rex.wielder(ACT_SWING, side, 3), START + FINISH.frames - 1))[0]! * sign).toBeLessThan(-0.5);
  }
});

test("a lowered guard comes down from the guard into the rest", () => {
  const ticks = REX_MOVES.recover[RECOVER_LOWER].ticks, guard = rex.clipped("sword_guard", LEFT, 0);
  const lowered = (s: number): number[] => rex.drawn(rex.wielder(ACT_COOL, LEFT, RECOVER_LOWER | (LOWER_GUARD << POWER_HEIGHT_SHIFT)), START + s);
  const rested = (s: number): number[] => rex.drawn(rex.wielder(ACT_NONE, LEFT), START + s);
  expect(apart(lowered(0), guard)).toBe(0);
  expect(apart(guard, rested(0))).toBeGreaterThan(0.05);
  for (let s = 0; s <= ticks; s++) expect([s, apart(lowered(s), rex.mixed(rested(s), guard, eased((ticks - s) / ticks)), JAW)]).toEqual([s, 0]);
  // A wind-up let down has no pose to come from: it rests at once.
  expect(apart(rex.drawn(rex.wielder(ACT_COOL, LEFT, RECOVER_LOWER), START + 2), rested(2))).toBe(0);
  // The guard itself comes up from the rest over FADE_IN ticks, then holds.
  expect(apart(rex.drawn(rex.wielder(ACT_HOLD, LEFT), START), rested(0))).toBe(0);
  expect(apart(rex.drawn(rex.wielder(ACT_HOLD, LEFT), START + FADE_IN), rex.clipped("sword_guard", LEFT, FADE_IN))).toBe(0);
});

test("with a string and no sweep, the wield's own second attack is posed as before, over the sword idle", () => {
  const slices = swordPose(REX_SLICES), spin = slices.wield.def.secondary, clip = slices.rig.clips.get(spin.clip)!, last = spin.ticks - 1;
  expect(slices.moves.sweep).toBeUndefined();
  for (const side of SIDES) {
    // Its one clip plays whichever side the blade is on, and the moves name no clip for it.
    const state = (): ReturnType<typeof slices.wielder> => slices.wielder(ACT_RELOAD, side), got = slices.drawn(state(), START + 40);
    expect([side, apart(got, slices.sampled(clip, 40), JAW)]).toEqual([side, 0]);
    expect(playing(slices.anim, state(), START + 40).clip).toBeNull();
    // Its jaw is shut on the grip as the sword idle has it, and its last tick is all but the sword idle of its own side.
    expect(slices.jawOf(got)).toEqual(slices.jawOf(slices.clipped("sword_idle", side, 0)));
    expect(apart(slices.drawn(state(), START + last), slices.drawn(slices.wielder(ACT_NONE, side), START + last))).toBeLessThan(0.03);
  }
  // The string's cuts are their clips all the same.
  expect(apart(slices.drawn(slices.wielder(ACT_SWING, RIGHT, 1), START + 10), slices.clipped("sword_slice_1", RIGHT, 10))).toBe(0);
});
