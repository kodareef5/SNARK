// What the characters need of the planted feet before their code has come: how a foot is held, and the place the code
// is put. The code is planted.ts, which planted-late.ts brings after the first frame.

import type { PlantLeg } from "../../../shared/anim/rigs.ts";
import type { Skeleton } from "../../../shared/anim/skeleton.ts";
import type { Planted, PlantTable } from "./planted.ts";

/** Its feet hold; they go back to the gait as it walks; they are let go at once. */
export const PLANT_HOLD = 0;
export const PLANT_EASE = 1;
export const PLANT_DROP = 2;

/** The planted feet's code once it has come. Until then a body turns as one piece, as it did before feet were planted. */
export const PLANTING: { code: { Planted: new () => Planted; plantTable(skel: Skeleton, legs: readonly PlantLeg[]): PlantTable | null } | null } = { code: null };
