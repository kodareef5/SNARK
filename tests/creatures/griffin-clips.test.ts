// The griffin's clips as its pack holds them (assets/source/core/creatures/griffin): the kit's, rounded to whole ticks
// and renamed, and those keyed on its rig. `bun tools/griffin/measure.ts` prints what these tests hold them to.

import { expect } from "bun:test";
import { GRIFFIN_RUN, GRIFFIN_WALK, kit } from "../../content/creatures/griffin.ts";
import { CreatureAnim, FADE, creatureStride } from "../../shared/anim/creature.ts";
import { AnimState, SPEED_STEP } from "../../shared/anim/pose.ts";
import { closure, clearance, slides } from "../../tools/griffin/measure.ts";
import { FROM_STANDING, GAITS, apart, clip, joints, rig } from "../fixtures/griffin.ts";
import { test } from "../fixtures/needs-art.ts";

/**
 * Each clip's length in ticks. A loop holds that many frames, and a clip played once one more. The wingbeat's two are
 * the kit's 40 and 26 made quicker for a griffin 0.56 of it (clips.py BEAT).
 */
const TICKS: Readonly<Record<string, number>> = {
  idle: 120, walk: 35, run: 28, swim: 40, swim_idle: 84, fall: 40, torpor_idle: 96, hover: 45, fly: 33, fly_fast: 22, glide: 80, dive: 73, carry: 48,
  amble: 48, stalk: 73, strut: 55, bank_l: 60, bank_r: 60, strafe_l: 90, strafe_r: 90,
  idle_tilt: 105, idle_scent: 110, idle_sentry: 140, idle_mantle: 120, idle_preen_l: 103, idle_preen_r: 103, idle_sway: 110,
  attack: 23, call: 54, startled: 34, flinch: 17, land: 37, turn: 36, torpor_in: 62, torpor_eat: 44, torpor_out: 82, death: 58,
  take_off: 80, attack_air: 50, grab: 65, release: 55, alight: 83, beak_high: 55, beak_mid: 55, beak_low: 55, talon_l: 55, talon_r: 55, pounce: 69,
};

test("every clip is there, a whole number of ticks long", () => {
  const made = Object.fromEntries([...rig.clips].map(([name, c]) => [name, c.loop ? c.frames : c.frames - 1]));
  expect(made).toEqual({ ...TICKS });
  // The names the engine looks up for a ground creature, and those a flyer's art may give.
  for (const name of ["idle", "walk", "run", "attack", "swim", "swim_idle", "fall", "land", "turn", "startled", "flinch", "call", "torpor_in", "torpor_idle", "torpor_eat", "torpor_out", "death"]) expect(rig.clips.has(name)).toBe(true);
  for (const name of ["take_off", "hover", "fly", "fly_fast", "glide", "dive", "attack_air", "grab", "carry", "release"]) expect(rig.clips.has(name)).toBe(true);
});

test("a loop closes: its last frame meets its first as its frames meet each other", () => {
  for (const [name, c] of rig.clips) {
    if (!c.loop) continue;
    const { step, wrap } = closure(name);
    expect([name, wrap <= step * 1.05 + 1e-4]).toEqual([name, true]);
  }
});

test("a planted foot holds in the walk and the run", () => {
  // The walk is the kit's trot and the run its gallop, each stretched to a longer stride by leg IK: on the kit, 2.54 m
  // by 1.5 and 4.385 m by 1.55.
  for (const name of ["walk", "run"]) {
    for (const s of slides(name)) {
      expect([name, s.sole, s.planted >= 4, s.along < kit(0.025), s.across < kit(0.0125)]).toEqual([name, s.sole, true, true, true]);
    }
  }
  expect([rig.strides.get("walk"), rig.strides.get("run"), GAITS.every((g) => rig.strides.has(g))]).toEqual([kit(3.81), kit(6.797), true]);
});

test("it trots whole at a walk, wild or ridden, and gallops whole at its run", () => {
  const a = new CreatureAnim(rig, 5, 0), st = new AnimState();
  // The trot's and the gallop's shares at a speed as the wire tells it, in steps.
  const shares = (speed: number): number[] => {
    st.speed = Math.round(speed / SPEED_STEP);
    creatureStride(a, st, st.speed * SPEED_STEP);
    return [rig.w[0]!, rig.w[1]!];
  };
  // A slow wander, the wild walk, and a tame's walk, which the taming bonus makes 4.1 m/s.
  for (const speed of [1.2, GRIFFIN_WALK, 4.1]) expect([speed, shares(speed)[0]! > 0.99]).toEqual([speed, true]);
  for (const speed of [GRIFFIN_RUN, 9]) expect([speed, shares(speed)]).toEqual([speed, [0, 1]]);
});

test("the turn ends where it starts", () => {
  expect(apart(joints("turn", 0), joints("turn", clip("turn").frames - 1))).toBeLessThan(1e-3);
});

test("a clip played from standing starts and ends on the idle's first frame", () => {
  const idle = joints("idle", 0);
  for (const name of FROM_STANDING) {
    const ends = [apart(joints(name, 0), idle), apart(joints(name, clip(name).frames - 1), idle)];
    expect([name, ends[0]! < 1e-3, ends[1]! < 1e-3]).toEqual([name, true, true]);
  }
  // Going down, lying and getting up meet each other; dying, taking off and landing meet the idle and the flight.
  const meets = (a: string, at: "first" | "last", b: string): number => apart(joints(a, at === "first" ? 0 : clip(a).frames - 1), joints(b, 0));
  expect(meets("torpor_in", "first", "idle")).toBeLessThan(1e-3);
  expect(meets("torpor_in", "last", "torpor_idle")).toBeLessThan(0.015);
  expect(meets("torpor_out", "first", "torpor_idle")).toBeLessThan(0.015);
  expect(meets("torpor_out", "last", "idle")).toBeLessThan(0.015);
  expect(meets("death", "first", "idle")).toBeLessThan(1e-3);
  expect(meets("land", "last", "idle")).toBeLessThan(1e-3);
  expect([meets("take_off", "first", "idle") < 1e-3, meets("take_off", "last", "fly") < 1e-3, meets("alight", "first", "fly") < 1e-3, meets("alight", "last", "idle") < 1e-3]).toEqual([true, true, true, true]);
});

test("a layer starts and ends at rest", () => {
  for (const name of ["flinch", "torpor_eat"]) {
    const c = clip(name), width = c.bones * 4;
    for (const f of [0, c.frames - 1]) {
      let turned = 0;
      for (let i = 0; i < width; i += 4) turned = Math.max(turned, Math.abs(c.rot[f * width + i]!), Math.abs(c.rot[f * width + i + 1]!), Math.abs(c.rot[f * width + i + 2]!));
      expect([name, f, turned < 1e-4]).toEqual([name, f, true]);
    }
    // It is over before the fade that follows a clip would be.
    expect(c.frames).toBeGreaterThan(FADE);
  }
});

test("the wings stay clear of the rider as it spreads them", () => {
  // The mantle raises both wings beside the seat. A rider is no smaller on a smaller griffin, so the room is less
  // than the wings' own size gives. Every ground clip is in the slow file.
  expect(clearance("idle_mantle", "seat").least).toBeGreaterThan(0.2);
  expect(clearance("idle_mantle", "seat_2").least).toBeGreaterThan(0.1);
});
