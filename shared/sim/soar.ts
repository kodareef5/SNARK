// A heavy flyer's moves: what a creature with them (CreatureGroundActions.soar) keeps in its body and sends in its pose.
// Its acts are stepped by soar-late.ts, which the first frame's script must not import.
//
// On the ground: ACT_SWING is its beak, with the strike's height in creatureMode (BEAK_). ACT_RELOAD is a talon swipe,
// with the foot in creatureSide. ACT_DRAW is its pounce. ACT_COOL is the end of a landing, from its touchdown.
// In the air creatureMode is how it flies (SOAR_). ACT_EQUIP is its take-off, begun on the ground. ACT_HOLD is its stoop.
// ACT_COOL is its alighting while it sinks (SOAR_SINK), else the pull-out of a stoop. ACT_SWING is its rake: creatureSide
// says it came from a stoop, and creaturePower how fast.

import type { CreatureGroundActions } from "../content/defs.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { TAU, detAtan2 } from "../math/scalar.ts";
import { ACT_DRAW, ACT_SWING } from "./weapon.ts";
import { BTN_CROUCH, MODE_FLYER, type Body, type MoveParams } from "./character.ts";

/** creatureMode in the air: beating its wings, coasting on them spread, and sinking to land. */
export const SOAR_FLAP = 0;
export const SOAR_GLIDE = 1;
export const SOAR_SINK = 2;
/** creatureMode in a beak strike. */
export const BEAK_MID = 0;
export const BEAK_HIGH = 1;
export const BEAK_LOW = 2;
/** The pounce's button: a flyer's roll key, which on the ground does nothing else. */
export const BTN_POUNCE = BTN_CROUCH;

/** One tick of a flyer with moves, in place of stepCreature's own. */
export type SoarStep = (w: CollisionWorld, b: Body, mx: number, mz: number, yaw: number, pitch: number, buttons: number, pressed: number, p: MoveParams, c: CreatureGroundActions, dt: number, paid: boolean, quiet: boolean) => void;

/** Filled as soar-late.ts loads: on a server from its start, on a client once such a flyer is in view. Until then a client predicts it as any flyer. */
export const SOAR: { step: SoarStep | null } = { step: null };

/** Pose the mount along the path it is actually travelling. The rider still steers with the full look.
 * On the first few ticks of a low rake its path can level very quickly. Let its shoulders follow. */
export function soarPitch(b: Body, look: number): number {
  // A cast reserves the pitch word for the direction the neck aims.
  if (b.mode !== MODE_FLYER || b.act === ACT_DRAW) return look;
  const flat = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  const path = detAtan2(b.vy, Math.max(flat, 0.1)) * 65536 / TAU;
  if (b.act === ACT_SWING && b.creatureSide && b.actTicks < 7 && look < -6000) {
    const u = b.actTicks / 7;
    return Math.round(look + (path - look) * u * u * (3 - 2 * u));
  }
  return Math.round(path);
}
