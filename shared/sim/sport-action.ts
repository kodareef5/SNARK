// A survivor winds the ball, drives it forward on release, then recovers after it leaves.
import { BTN_MELEE, BTN_PRIMARY, BTN_RELOAD, MF_DOWN, MF_OUT, MODE_WALK, STANCE_PRONE, type Body } from "./character.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_SWING, EQUIP_TICKS } from "./weapon.ts";
import type { SportBallProfile } from "./sport-profile.ts";

const TIMINGS = [
  { draw: 25, release: 4, recover: 12 },
  { draw: 19, release: 5, recover: 13 },
  { draw: 21, release: 4, recover: 11 },
  { draw: 35, release: 7, recover: 18 },
] as const;

export function sportTimings(style: number) {
  return TIMINGS[style]!;
}

export function sportGripOf(b: Body, profile: SportBallProfile): number {
  return profile.grips.includes(b.sportGrip - 1) ? b.sportGrip - 1 : profile.grips[0]!;
}

export function sportCharge(b: Body, profile: SportBallProfile): number {
  if (b.act === ACT_HOLD) return 1;
  if (b.act === ACT_SWING || b.act === ACT_COOL) return b.sportPower / 255;
  return b.act === ACT_DRAW ? Math.min(1, b.actTicks / sportTimings(sportGripOf(b, profile)).draw) : 0;
}

function canThrow(b: Body): boolean {
  return b.mode === MODE_WALK && !b.seat && !b.glide && b.stance !== STANCE_PRONE && !(b.mflags & (MF_OUT | MF_DOWN));
}

/** A quick throw enters the drive directly and releases on the same marker as a charged throw. */
export function quickSportThrow(b: Body, profile: SportBallProfile): boolean {
  if (b.act !== ACT_NONE || !canThrow(b)) return false;
  b.sportGrip = sportGripOf(b, profile) + 1;
  b.sportPower = 128;
  b.act = ACT_SWING;
  b.actTicks = 0;
  return true;
}

export function cancelSportThrow(b: Body): void {
  if (b.sportGrip && (b.act === ACT_DRAW || b.act === ACT_HOLD || b.act === ACT_SWING)) {
    b.act = ACT_NONE;
    b.actTicks = b.sportPower = 0;
  }
}

/** Returns the charge on the one tick of release, or -1. An empty hand still finishes the last throw. */
export function stepSportThrow(b: Body, buttons: number, pressed: number, profile?: SportBallProfile): number {
  const style = profile ? sportGripOf(b, profile) : b.sportGrip - 1;
  if (profile) b.sportGrip = style + 1;
  if (!canThrow(b)) {
    b.act = ACT_NONE;
    b.actTicks = b.sportPower = 0;
    return -1;
  }
  if ((buttons & BTN_MELEE) && b.act !== ACT_COOL) { cancelSportThrow(b); return -1; }
  if (b.act === ACT_EQUIP) {
    if (++b.actTicks < EQUIP_TICKS) return -1;
    b.act = ACT_NONE;
  }
  if (b.act === ACT_COOL) {
    if (++b.actTicks < sportTimings(style).recover) return -1;
    b.act = ACT_NONE;
    b.actTicks = b.sportPower = 0;
    if (!profile) b.sportGrip = 0;
    return -1;
  }
  if (!profile) { b.sportGrip = b.sportPower = 0; return -1; }
  if (b.act === ACT_SWING) {
    if (++b.actTicks < sportTimings(style).release) return -1;
    b.act = ACT_COOL;
    b.actTicks = 0;
    return b.sportPower / 255;
  }
  if (b.act === ACT_DRAW || b.act === ACT_HOLD) {
    if (buttons & BTN_PRIMARY) {
      if (b.act === ACT_DRAW && ++b.actTicks >= sportTimings(style).draw) b.act = ACT_HOLD;
    } else {
      b.sportPower = Math.round(255 * sportCharge(b, profile));
      b.act = ACT_SWING;
      b.actTicks = 0;
    }
    return -1;
  }
  if (pressed & BTN_RELOAD) {
    b.sportGrip = 1 + profile.grips[(profile.grips.indexOf(style) + 1) % profile.grips.length]!;
  }
  if (pressed & BTN_PRIMARY) {
    b.act = ACT_DRAW;
    b.actTicks = b.sportPower = 0;
  }
  return -1;
}
