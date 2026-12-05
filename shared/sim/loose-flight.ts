// How a loose thing (loose.ts) reads on the wire, apart from its solver, which a client never steps.

import { ANIM_ACTION_SHIFT } from "../anim/pose.ts";

/**
 * A thing in flight is a bag whose hold is this (shared/anim/pose.ts AnimState.setAction), so that a client draws it
 * along the way its length points, as a stuck arrow is drawn, and not lying flat.
 */
export const LOOSE_FLIGHT = 1;

/** Whether a body's packed anim word (EntityStore.pose) says a thing in flight. */
export function inFlight(anim: number): boolean {
  return ((anim >>> ANIM_ACTION_SHIFT) >>> 3 & 7) === LOOSE_FLIGHT;
}

/** How far a bag lying is drawn turned from its yaw by its entity `id`, in 65536ths of a turn, so things dropped together do not lie in line. */
export function droppedTurn(id: number): number {
  return Math.imul(id, 0x9e3779b1) >>> 16;
}
