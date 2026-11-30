import { CUE_RIVALRY } from "./anim/pose.ts";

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
