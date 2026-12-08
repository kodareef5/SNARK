// Sword play's state: what a creature whose wield has moves (CreatureGroundActions.wield) keeps in its body and sends
// in its pose. Its creatureSide is the side its blade rests on (0 left, 1 right), its creaturePower the bits below, its
// creatureCooldown the ticks before the next sweep, and its creaturePrimaryCooldown the ticks before a guard may parry.
// Its acts are stepped by wield-late.ts, which the first frame's script must not import.

import type { CreatureGroundActions } from "../content/defs.ts";
import type { Body } from "./character.ts";

/** creaturePower's low two bits: the cut of the string under way (1 to 3), or in ACT_COOL which recovery (RECOVER_). */
export const POWER_STEP = 3;
/** The next two: the height a wind-up is held at and a sweep cuts at (HEIGHT_). A cut and a lowering use them too (CUT_JOINED, LOWER_GUARD). */
export const POWER_HEIGHT_SHIFT = 2;
/** A cut chained in time, as every chain before it was, or a sweep let go on a glint. */
export const POWER_PERFECT = 16;
/** A sweep let go fully wound. */
export const POWER_FULL = 32;
/** A press came before this cut's window or after it: the cut chains only at its end. */
export const POWER_SPOILED = 64;
/** A press waits to chain the next cut: on the join tick if it was timed, else at the cut's end. */
export const POWER_QUEUED = 128;

export const HEIGHT_MIDDLE = 0;
export const HEIGHT_HIGH = 1;
export const HEIGHT_LOW = 2;
/** A cut has no height. In a cut the same bits say it began on the join tick of the cut before, in the pose that cut left. */
export const CUT_JOINED = 1;
/** In a lowering (RECOVER_LOWER) they say the blade comes down from a guard. */
export const LOWER_GUARD = 3;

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
