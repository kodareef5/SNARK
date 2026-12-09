// Sword play's state: what a creature whose wield has moves (CreatureGroundActions.wield) keeps in its body and sends
// in its pose. Its creatureSide is the side its blade rests on (0 left, 1 right), its creaturePower the bits below, its
// creatureCooldown the ticks before the next sweep, and its creaturePrimaryCooldown the ticks before a guard may parry.
// Its acts are stepped by wield-late.ts, which the first frame's script must not import.

import type { CreatureGroundActions } from "../content/defs.ts";
import type { Body } from "./character.ts";

/**
 * creaturePower's low two bits. In a cut: which cut of the string (1 to 3). In ACT_COOL: which recovery (RECOVER_).
 * In a guard, a toss or a wind-up: the cut it took over from on that cut's join tick, or 0. In a sweep let go before
 * the wound pose: 1 to 3 for the tick of the wind-up it was let go on (QUICK_TICKS). In a guard that took a blow
 * (GUARD_): the ticks it had been up, to 3.
 */
export const POWER_STEP = 3;
/** The next two: the height a wind-up is held at and a sweep cuts at (HEIGHT_). A cut, a guard and a lowering use them too (CUT_JOINED, GUARD_, LOWER_GUARD). */
export const POWER_HEIGHT_SHIFT = 2;
/** A cut chained in time, as every chain before it was, or a sweep let go on a glint. In a lowering from a wind-up: the blade had come round to the wound pose. */
export const POWER_PERFECT = 16;
/** A sweep let go fully wound. */
export const POWER_FULL = 32;
/**
 * In a cut, the move it gives way to on its join tick (GIVE_), or none: that bit and the high bit of the height, which
 * a cut has no use for. Its presses' bits stay as they were.
 */
export const POWER_GIVES = 40;
/** The moves a cut gives way to, the greater first where two were asked for. */
export const GIVE_WIND = 8;
export const GIVE_TOSS = 32;
export const GIVE_GUARD = 40;
/** A press came before this cut's window or after it: the cut chains only at its end. */
export const POWER_SPOILED = 64;
/** A press waits to chain the next cut: on the join tick if it was timed, else at the cut's end. */
export const POWER_QUEUED = 128;

export const HEIGHT_MIDDLE = 0;
export const HEIGHT_HIGH = 1;
export const HEIGHT_LOW = 2;
/** A cut has no height. In a cut the low one of the same bits says it began on the join tick of the cut before, in the pose that cut left. */
export const CUT_JOINED = 1;
/**
 * In a lowering (RECOVER_LOWER) they say the blade comes down from a guard. Any other is from a wind-up at that height.
 * In a throw (RECOVER_THROWN) they say its guard was thrown down for want of stamina: any other throw is a parry's.
 */
export const LOWER_GUARD = 3;
/** In a guard they say it took a blow: stopped a share of one, or parried one. The server writes them and begins the guard's ticks again. */
export const GUARD_BLOCKED = 1;
export const GUARD_PARRIED = 2;
/** What a guard's event says beside those two (EVENT_GUARD): it had no stamina for the blow, which landed whole and threw it. */
export const GUARD_BROKEN = 3;
/** Ticks of the wind-up to each step of a sweep let go early: step 1 is its least wind-up, and each step after is this many more. */
export const QUICK_TICKS = 2;

/** ACT_COOL's kinds: the blade lowered from a wind-up or a guard, a clash's recoil, a reel from a heavy blow, thrown by a parry. */
export const RECOVER_LOWER = 0;
export const RECOVER_RECOIL = 1;
export const RECOVER_REEL = 2;
export const RECOVER_THROWN = 3;

/** How a wielder may move in a tick: as it likes, standing but turning to the look, or held to its place and facing. */
export const WIELD_FREE = 0;
export const WIELD_ROOTED = 1;
export const WIELD_BRACED = 2;

/** One tick of a wielder's acts, from the look (65536 to a turn) and the buttons. It returns a WIELD_ way of moving. */
export type WieldStep = (b: Body, pitch: number, buttons: number, pressed: number, c: CreatureGroundActions, paid: boolean) => number;

/** The step, once wield-late.ts has loaded: on a server from its start, on a client with its sword code. Until then a client predicts no move. */
export const WIELD: { step: WieldStep | null } = { step: null };

/** The six look bits of a wielder's pose (EntityStore.pose): its side, then creaturePower's step, height and perfect. */
export function wieldBits(side: number, power: number): number {
  return (side & 1) | ((power & 31) << 1);
}

/** The wield word of a pose state unpacked from a wielder with moves. Its look pitch is not sent. */
export function wieldWord(st: { readonly pitch: number }): number {
  return st.pitch & 63;
}
export function wordSide(word: number): number {
  return word & 1;
}
export function wordStep(word: number): number {
  return (word >> 1) & 3;
}
export function wordHeight(word: number): number {
  return (word >> 3) & 3;
}
export function wordPerfect(word: number): boolean {
  return (word & 32) !== 0;
}
