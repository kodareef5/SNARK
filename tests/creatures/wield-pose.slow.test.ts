// The pose of a wielder with moves on every tick of every act, side and height: tests/creatures/wield-pose.test.ts has
// one case of each.

import { expect } from "bun:test";
import { REX_SWORD, type RexSwordClip } from "../../content/creatures/rex-sword.ts";
import { FADE } from "../../shared/anim/creature.ts";
import { FADE_IN, type SwordTiming } from "../../shared/anim/wielded.ts";
import { ACT_DRAW, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { HEIGHT_MIDDLE, POWER_HEIGHT_SHIFT } from "../../shared/sim/wield.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { HEIGHTS, LEFT, PLAYED, SIDES, START, apart, crosses, eased, swordPose } from "../fixtures/sword-pose.ts";

const rex = fromArt(swordPose);
const JAW: ReadonlySet<number> = new Set(rex ? [rex.jaw] : []);
const timing = (name: RexSwordClip): SwordTiming => REX_SWORD[name];
/** The heights an act is played at: three for a wind-up and a sweep, one for the rest. */
const heightsOf = (act: number): readonly number[] => (act === ACT_DRAW || act === ACT_RELOAD ? HEIGHTS : [HEIGHT_MIDDLE]);

test("every act is its clip on every tick, eased in from the rest and out into it, at every height", () => {
  for (const side of SIDES) {
    for (const p of PLAYED) {
      // An act with no set end is walked through two turns of its loop, and has no way out.
      const ends = p.act !== ACT_DRAW && p.act !== ACT_HOLD, last = p.ticks ?? p.from + timing(p.clip).frames, after = crosses(p) ? side ^ 1 : side;
      for (const height of heightsOf(p.act)) {
        const power = p.power | (height << POWER_HEIGHT_SHIFT);
        for (let s = p.from; s < last; s++) {
          const clip = rex.clipped(p.clip, side, s - p.from, height), into = p.fades && s < FADE_IN, out = ends && last - s < FADE;
          // The rest it comes in from is on its own side, and the rest it goes out into where its blade ends.
          const rest = into || out ? rex.drawn(rex.wielder(ACT_NONE, into ? side : after), START + s) : clip;
          const want = into ? rex.mixed(rest, clip, eased(s / FADE_IN)) : out ? rex.mixed(rest, clip, eased((last - s) / FADE)) : clip;
          const got = rex.drawn(rex.wielder(p.act, side, power), START + s);
          expect([p.clip, p.power, side, height, s, apart(got, want, JAW)]).toEqual([p.clip, p.power, side, height, s, 0]);
          // The jaw is the clip's own on every tick, never faded.
          expect([p.clip, side, s, rex.jawOf(got)]).toEqual([p.clip, side, s, rex.jawOf(clip)]);
        }
      }
    }
  }
});

test("every flight opens the jaw while the sword is out of it, and at no other time", () => {
  const shut = rex.jawOf(rex.clipped("sword_idle", LEFT, 0));
  for (const side of SIDES) {
    for (const p of PLAYED) {
      const flight = timing(p.clip).regrip, frames = timing(p.clip).frames;
      for (let s = 0; s < frames; s++) {
        const open = apart(rex.jawOf(rex.drawn(rex.wielder(p.act, side, p.power), START + p.from + s)), shut) > 1e-4;
        // Open on every tick the sword is in the air. A clip may open it a tick sooner, to let the sword go.
        const flying = !!flight && s > flight.from && s < flight.to, near = !!flight && s >= flight.from - 1 && s < flight.to;
        expect([p.clip, side, s, open || !flying, open && !near]).toEqual([p.clip, side, s, true, false]);
      }
    }
  }
});

test("the sword is where wieldIn has it on every tick of every act, both sides", () => {
  for (const side of SIDES) {
    for (const p of PLAYED) {
      const ends = p.act !== ACT_DRAW && p.act !== ACT_HOLD, last = p.ticks ?? p.from + timing(p.clip).frames;
      for (const height of heightsOf(p.act)) {
        // Past its way in and short of its way out the pose is the clip's, so the sword is the clip's sword.
        for (let s = p.from + (p.fades ? FADE_IN : 0); s <= last - (ends ? FADE : 1); s += 0.5) {
          const got = rex.sword(rex.wielder(p.act, side, p.power | (height << POWER_HEIGHT_SHIFT)), START + s);
          expect([p.clip, side, height, s, apart(got, rex.flown(p.clip, side, s - p.from, height)) < 1e-9]).toEqual([p.clip, side, height, s, true]);
        }
      }
      // As its act ends with the blade across, the sword is where the rest on that side then has it.
      if (!crosses(p) || p.act !== ACT_SWING) continue;
      const end = rex.sword(rex.wielder(p.act, side, p.power), START + last - 1), rested = rex.sword(rex.wielder(ACT_NONE, side ^ 1), START + last);
      expect([p.clip, side, Math.hypot(end[0]! - rested[0]!, end[1]! - rested[1]!, end[2]! - rested[2]!) < 0.1, end[9]! * rested[9]! + end[10]! * rested[10]! + end[11]! * rested[11]! > 0.999]).toEqual([p.clip, side, true, true]);
    }
  }
});
