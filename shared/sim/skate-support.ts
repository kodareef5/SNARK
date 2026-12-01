// Board-local contact points in metres on the fitted board: the wheels, truck hangers and deck underside.
import { detSin } from "../math/scalar.ts";
import { GRIND, MANUAL, SLIDE } from "./skate-state.ts";
import { T_SMITH, type SkateTrick } from "./skate-tricks.ts";

export function skateTip(move: number, row: SkateTrick): number {
  if (move === MANUAL) return -.235*row.along;
  if (move === GRIND) return row.id === T_SMITH ? -.16 : -.19*row.along;
  return move === SLIDE ? -.10*row.along : 0;
}

/** Distance along the deck to the contact at which a ledge carries this trick. */
export const skateSupportZ = (move: number, row: SkateTrick): number => row.along*(move === SLIDE ? .27 : .178);

export function skateSupportHeight(move: number, row: SkateTrick, pitch: number, roll: number): number {
  if (move === GRIND || move === SLIDE) {
    const underside = move === GRIND ? .0245 : .077;
    return -underside-skateSupportZ(move,row)*detSin(pitch);
  }
  return .178*Math.abs(detSin(pitch)) + .09*Math.abs(detSin(roll));
}
