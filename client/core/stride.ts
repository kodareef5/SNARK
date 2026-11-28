// Metres of ground a survivor's stride covers, by stance: a step is heard (sound/bodies.ts) and seen in water (water-hits.ts) at each.
import { STANCE_CROUCH, STANCE_PRONE } from "../../shared/sim/character.ts";

export const STRIDE = 1.4;
export const STRIDE_CROUCH = 0.9;
export const STRIDE_PRONE = 0.7;

export function strideOf(stance: number): number {
  return stance === STANCE_PRONE ? STRIDE_PRONE : stance === STANCE_CROUCH ? STRIDE_CROUCH : STRIDE;
}
