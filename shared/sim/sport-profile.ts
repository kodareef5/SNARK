import type { Def } from "../content/defs.ts";

export const SPORT_OVERARM = 0;
export const SPORT_UNDERHAND = 1;
export const SPORT_CHEST = 2;
export const SPORT_HEAVE = 3;
export const SPORT_GRIPS = ["Overarm", "Underhand", "Two-hand", "Heavy heave"] as const;

/** Speeds are metres per second. Damage and balance describe a square hit at reference speed. */
export interface SportBallProfile {
  readonly prop: string;
  readonly grips: readonly number[];
  readonly radius: number;
  readonly mass: number;
  readonly speed: number;
  readonly drag: number;
  readonly rebound: number;
  readonly rolling: number;
  readonly damage: number;
  readonly balance: number;
}

const RIGHT = [0.27, 0.24, 0, 0];
const UP = [0.93, 0.85, 0.85, 0.85];
const FORWARD = [0.30, 0.39, 0.40, 0.42];

/** Metres to the survivor's right and forward, and height above their feet. */
export function sportGripOffset(style: number, eyeHeight: number, radius: number) {
  return { right: RIGHT[style]!, up: Math.max(radius + 0.04, eyeHeight * UP[style]!), forward: FORWARD[style]! + radius };
}

export function sportTargetKind(def: Def | null | undefined): boolean {
  return def?.type === "species" && (def.class === "survivor" || def.class === "civilian" || def.class === "creature");
}
