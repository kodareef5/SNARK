// A pilot's character, drawn from a seed (shared/rng.ts) so that two pilots do not fly alike and none like a metronome.
// Each trait runs from 0 to 1, and at a half the pilot flies as one with no character at all (EVEN): the lab's
// comparisons fly EVEN unless asked otherwise.

import { Rng } from "../rng.ts";

export interface Traits {
  readonly seed: number;
  /** How near the limit it flies: room kept, braking left late, risks taken. */
  readonly boldness: number;
  /** How keen it is on a burst, a dive or a trick when one pays. */
  readonly eagerness: number;
  /** How much it keeps to what it is doing: the margin another manoeuvre must win by. */
  readonly smoothness: number;
  /** The pace it wishes, as a share of the best its craft holds. */
  readonly pace: number;
}

export const EVEN: Traits = { seed: 0, boldness: 0.5, eagerness: 0.5, smoothness: 0.5, pace: 0.5 };

/** Traits drawn from `seed`: each the mean of two draws, so most pilots are near the middle and few at the ends. */
export function traitsOf(seed: number): Traits {
  const rng = new Rng(seed ^ 0x5f1e7a);
  const draw = (): number => (rng.float() + rng.float()) / 2;
  return { seed, boldness: draw(), eagerness: draw(), smoothness: draw(), pace: draw() };
}

/** `base` scaled by a trait about its middle: `low` times it at 0, itself at a half, `high` times it at 1. */
export function scaled(base: number, trait: number, low: number, high: number): number {
  return base * (trait < 0.5 ? low + (1 - low) * (trait / 0.5) : 1 + (high - 1) * ((trait - 0.5) / 0.5));
}

/** Named characters for the lab. */
export const BOLD: Traits = { seed: 1, boldness: 0.95, eagerness: 0.95, smoothness: 0.3, pace: 1 };
export const TIMID: Traits = { seed: 2, boldness: 0.05, eagerness: 0.05, smoothness: 0.85, pace: 0.1 };
