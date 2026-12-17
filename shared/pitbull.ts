import { CUE_RIVALRY } from "./anim/pose.ts";
import { ACT_RELOAD } from "./sim/weapon.ts";

export const PITBULL_BODY = "core:pitbull";
export const PITBULL_PUP = "core:pitbull_pup";
/** A living dog's posture uses the condition bit that a trike uses for rivalry. */
export const CUE_DOG_SIT = CUE_RIVALRY;

/** At half maturity the dog grows into its adult proportions. Both forms still scale continuously. */
export function pitbullForm<T>(adult: T, puppy: T | null | undefined, size: number): T {
  return puppy != null && size < Math.fround(.76) ? puppy : adult;
}

/** Actions of the personal companion whistle. */
export const DOG_HELP = 0;
export const DOG_STATUS = 1;
export const DOG_RECALL = 2;
export const DOG_TRICK_PAW = 3;
export const DOG_TRICK_STAND = 4;
export const DOG_TRICK_PLAY_DEAD = 5;
export const DOG_TRICK_ROLL_OVER = 6;

// A dog has no secondary attack, so its secondary act can name a trick by its hold.
export const DOG_TRICK_ACT = ACT_RELOAD;
// The high hold bit reflects the clip across the dog's middle.
export const DOG_TRICK_MIRROR = 4;
export const DOG_TRICK_CLIPS = ["trick_paw", "trick_stand", "trick_play_dead", "trick_roll_over"] as const;
