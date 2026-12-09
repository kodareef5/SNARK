// How a creature whose wield has moves is posed (shared/anim/wielded.ts, reached from creaturePose through SWORD): at
// rest in its sword idle, in each act by that move's clip for the side its blade is on, in and out of the rest between
// them, with its jaw as the clip has it and the sweep's lean. The moves are the Rex's as a later lane will give them
// (tests/fixtures/sword-moves.ts): the game's Rex has none. tests/creatures/wield-pose.slow.test.ts walks every tick.

import { expect } from "bun:test";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { FADE, SWORD, idleOf } from "../../shared/anim/creature.ts";
import { Gait } from "../../shared/anim/gait.ts";
import { LAYER_EAT, LAYER_FLINCH } from "../../shared/anim/pose.ts";
import { FADE_IN, QUICK_IN, playing } from "../../shared/anim/wielded.ts";
import { PI } from "../../shared/math/scalar.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { GUARD_BLOCKED, GUARD_PARRIED, HEIGHT_HIGH, HEIGHT_LOW, HEIGHT_MIDDLE, LOWER_GUARD, POWER_HEIGHT_SHIFT, POWER_PERFECT, QUICK_TICKS, RECOVER_LOWER } from "../../shared/sim/wield.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { REX_MOVES, REX_SLICES } from "../fixtures/sword-moves.ts";
import { HEIGHTS, JOINED, LEFT, PLAYED, RIGHT, SEED, SIDES, START, apart, crosses, eased, swordPose } from "../fixtures/sword-pose.ts";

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

test("turning on the spot, a wielder with moves keeps its head on its sword idle", () => {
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

test("a cut chained in time starts where the last left it; any other fades in", () => {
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

test("an act goes out into the rest over its own last ticks, where its blade ends", () => {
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
  // A wind-up let down before the blade had come round has no pose to come from: it rests at once.
  expect(apart(rex.drawn(rex.wielder(ACT_COOL, LEFT, RECOVER_LOWER), START + 2), rested(2))).toBe(0);
  // The guard itself comes up from the rest over FADE_IN ticks, then holds.
  expect(apart(rex.drawn(rex.wielder(ACT_HOLD, LEFT), START), rested(0))).toBe(0);
  expect(apart(rex.drawn(rex.wielder(ACT_HOLD, LEFT), START + FADE_IN), rex.clipped("sword_guard", LEFT, FADE_IN))).toBe(0);
});

test("with no sweep, the wield's old second attack is posed over the sword idle", () => {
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

test("a wind-up lowered once the blade had come round comes down from the wound pose, at its height", () => {
  const ticks = REX_MOVES.recover[RECOVER_LOWER].ticks;
  for (const side of SIDES) {
    const rested = (s: number): number[] => rex.drawn(rex.wielder(ACT_NONE, side), START + s);
    const lowered = (height: number, s: number): number[] => rex.drawn(rex.wielder(ACT_COOL, side, RECOVER_LOWER | POWER_PERFECT | (height << POWER_HEIGHT_SHIFT)), START + s);
    // It begins in the wound hold's first tick, leaned as the wind-up was, and ends in the rest.
    for (const height of HEIGHTS) {
      expect([side, height, apart(lowered(height, 0), rex.clipped("sword_wound", side, 0, height))]).toEqual([side, height, 0]);
      expect([side, height, apart(lowered(height, ticks), rested(ticks))]).toEqual([side, height, 0]);
    }
    // Between them it eases from the one into the other over the whole lowering, and a lean eases out with it.
    const wound = rex.clipped("sword_wound", side, 0);
    for (let s = 0; s <= ticks; s++) expect([side, s, apart(lowered(HEIGHT_MIDDLE, s), rex.mixed(rested(s), wound, eased((ticks - s) / ticks)), JAW)]).toEqual([side, s, 0]);
    expect(apart(lowered(HEIGHT_HIGH, 3), lowered(HEIGHT_MIDDLE, 3))).toBeGreaterThan(0.02);
  }
});

test("a sweep let go early comes in from the tick of the wind-up it was let go on", () => {
  const min = REX_MOVES.sweep!.min;
  for (const side of SIDES) {
    for (const height of HEIGHTS) {
      const bits = height << POWER_HEIGHT_SHIFT;
      for (const step of [1, 2, 3]) {
        // Its first tick is the wind-up's as it was let go, lean and all: nothing jumps.
        const from = min + (step - 1) * QUICK_TICKS, wind = rex.drawn(rex.wielder(ACT_DRAW, side, bits), START + from);
        const first = rex.drawn(rex.wielder(ACT_RELOAD, side, bits | step), START);
        expect([side, height, step, apart(first, wind, JAW) < 1e-6]).toEqual([side, height, step, true]);
        // It is the sweep's own clip from QUICK_IN ticks on, before its blow begins.
        for (const s of [QUICK_IN, REX_SWORD.sword_sweep.hit[0]]) {
          expect([side, height, step, s, apart(rex.drawn(rex.wielder(ACT_RELOAD, side, bits | step), START + s), rex.clipped("sword_sweep", side, s, height))]).toEqual([side, height, step, s, 0]);
        }
      }
      // A full sweep begins in its clip, which begins in the wound pose.
      expect(apart(rex.drawn(rex.wielder(ACT_RELOAD, side, bits), START), rex.clipped("sword_sweep", side, 0, height))).toBe(0);
    }
    // The blade's tip goes from the wind-up into the sweep without a jump: each tick's step is under the sweep's own.
    const tip = (m: readonly number[]): number[] => [m[0]! + m[9]! * 6.95, m[1]! + m[10]! * 6.95, m[2]! + m[11]! * 6.95];
    const far = (a: number[], b: number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    const path = [tip(rex.sword(rex.wielder(ACT_DRAW, side, 0), START + min)), ...[0, 1, 2, 3].map((s) => tip(rex.sword(rex.wielder(ACT_RELOAD, side, 1), START + s)))];
    const steps = path.slice(1).map((at, k) => far(path[k]!, at));
    expect(steps[0]).toBeLessThan(0.01);
    expect(steps[1]!).toBeLessThan(steps[2]!);
    expect(steps[2]!).toBeLessThan(far(tip(rex.flown("sword_sweep", side, 3)), tip(rex.flown("sword_sweep", side, 4))));
  }
});

test("a guard, a toss or a wind-up that takes over from a cut on its join tick comes in from the cut's pose there", () => {
  for (const side of SIDES) {
    const other = side ^ 1;
    for (const [step, timing] of [[1, SLICE], [2, BACK]] as const) {
      // The cut on its join tick, with the sword in the jaws again, out the other side.
      const on = rex.drawn(rex.wielder(ACT_SWING, side, step), START + timing.join), swordOn = rex.sword(rex.wielder(ACT_SWING, side, step), START + timing.join);
      for (const [act, clip] of [[ACT_HOLD, "sword_guard"], [ACT_EQUIP, "sword_toss"], [ACT_DRAW, "sword_wind"]] as const) {
        // The move's first tick is that pose, body and sword, and it eases onto its own clip over FADE_IN ticks.
        expect([side, step, clip, apart(rex.drawn(rex.wielder(act, other, step), START), on, JAW) < 1e-6]).toEqual([side, step, clip, true]);
        expect([side, step, clip, apart(rex.sword(rex.wielder(act, other, step), START), swordOn) < 1e-3]).toEqual([side, step, clip, true]);
        for (let s = 1; s <= FADE_IN; s++) {
          const want = rex.mixed(on, rex.clipped(clip, other, s), eased(s / FADE_IN));
          expect([side, step, clip, s, apart(rex.drawn(rex.wielder(act, other, step), START + s), want, JAW) < 1e-6]).toEqual([side, step, clip, s, true]);
        }
        // With no cut named it comes in from the rest, which is not the cut's pose.
        expect(apart(rex.drawn(rex.wielder(act, other, 0), START), on, JAW)).toBeGreaterThan(0.01);
      }
    }
  }
});

test("a guard that parried plays its parry from that tick, and one that blocked gives under the blow", () => {
  const frames = REX_SWORD.sword_parry.frames, parried = GUARD_PARRIED << POWER_HEIGHT_SHIFT, blocked = GUARD_BLOCKED << POWER_HEIGHT_SHIFT;
  for (const side of SIDES) {
    const rested = (s: number): number[] => rex.drawn(rex.wielder(ACT_NONE, side), START + s);
    // The guard was up: the parry's clip from its first tick, then the guard's loop from its own.
    for (let s = 0; s < frames; s++) expect([side, s, apart(rex.drawn(rex.wielder(ACT_HOLD, side, parried | 3), START + s), rex.clipped("sword_parry", side, s))]).toEqual([side, s, 0]);
    expect(playing(rex.anim, rex.wielder(ACT_HOLD, side, parried | 3), START + 4).clip).toBe(rex.clipOf("sword_parry", side));
    for (const s of [0, 7, REX_SWORD.sword_guard.frames + 3]) {
      expect([side, s, apart(rex.drawn(rex.wielder(ACT_HOLD, side, parried | 3), START + frames + s), rex.clipped("sword_guard", side, s))]).toEqual([side, s, 0]);
    }
    // The guard was still coming up, `up` ticks from the rest: the parry goes on from there, and nothing jumps back.
    for (const up of [0, 1, 2]) {
      for (let s = 0; s <= FADE_IN; s++) {
        const want = rex.mixed(rested(s), rex.clipped("sword_parry", side, s), eased((s + up) / FADE_IN));
        expect([side, up, s, apart(rex.drawn(rex.wielder(ACT_HOLD, side, parried | up), START + s), want, JAW)]).toEqual([side, up, s, 0]);
      }
    }
    // A block: the guard's own clip, begun again, with the body given under the blow for some ticks. The bar dips.
    const plain = (s: number): number[] => rex.clipped("sword_guard", side, s), struck = (s: number): number[] => rex.drawn(rex.wielder(ACT_HOLD, side, blocked | 3), START + s);
    expect(apart(struck(0), plain(0))).toBe(0);
    expect(apart(struck(2), plain(2))).toBeGreaterThan(0.005);
    expect(apart(struck(12), plain(12))).toBe(0);
    const bar = (power: number, s: number): number => rex.sword(rex.wielder(ACT_HOLD, side, power), START + s)[1]!;
    expect(bar(0, FADE_IN + 2) - bar(blocked | 3, 2)).toBeWithin(0.1, 0.5);
  }
});
