import { groundUnder, nothingBuilt, type CollisionWorld } from "../world/collide.ts";
import { BTN_SECONDARY, MF_OUT, MF_ROOTED, MF_WINDED, MODE_WALK, STAMINA_UNITS, stepBody, type Body, type MoveParams } from "./character.ts";
import { ACT_COOL, ACT_EQUIP, ACT_NONE } from "./weapon.ts";

export const DIG_TICKS = 30;
export const BURIED = 1;
export const DIG_WAIT = 3 * DIG_TICKS;

/** The normal capsule still blocks walls, foundations, force fields and other bodies. */
function earth(w: CollisionWorld, b: Body, p: MoveParams): boolean {
  return b.mode === MODE_WALK && b.grounded && b.y > w.hf.waterTop(b.x, b.y, b.z) &&
    Math.abs(b.y - groundUnder(w.hf, b.x, b.z, p.radius)) < .08 &&
    nothingBuilt(w, b.x, b.z, p.radius, b.y - .08, b.y + .08);
}

export function emergingTicks(act: number, elapsed: number): number {
  return act === ACT_EQUIP ? DIG_TICKS - Math.min(elapsed, DIG_TICKS) : 0;
}

function surface(b: Body): void {
  // The low hold bit tells observers to unwind an unfinished dive.
  b.creatureSide = b.act === ACT_EQUIP ? 1 : 0;
  b.actTicks = emergingTicks(b.act, b.actTicks);
  b.act = ACT_COOL;
  b.creatureMode = 0;
  b.creatureCooldown = DIG_WAIT;
}

/** Keep a single replicated transition clock and reverse it on interruption. */
export function dig(w: CollisionWorld, b: Body, mx: number, mz: number, yaw: number, pitch: number,
    pressed: number, p: MoveParams, moving: MoveParams, stopped: MoveParams, dt: number, quiet: boolean): boolean {
  const toggle = !!(pressed & BTN_SECONDARY);
  if (!b.creatureMode && b.act !== ACT_EQUIP && b.act !== ACT_COOL && !toggle) return false;
  const allowed = !quiet && !(b.mflags & (MF_ROOTED | MF_OUT | MF_WINDED)) && earth(w, b, p);
  if (b.creatureMode === BURIED) {
    const drain = Math.round(12 * STAMINA_UNITS * dt);
    if (!allowed || toggle || b.stamina <= drain) surface(b);
    else {
      b.stamina -= drain;
      stepBody(w, b, mx, mz, yaw, pitch, 0, moving, dt);
      if (!earth(w, b, p)) surface(b);
      return true;
    }
  } else if (b.act === ACT_EQUIP) {
    if (!allowed || toggle) surface(b);
    else if (++b.actTicks >= DIG_TICKS) {
      b.act = ACT_NONE;
      b.actTicks = 0;
      b.creatureMode = BURIED;
    }
  } else if (b.act === ACT_COOL) {
    if (++b.actTicks >= DIG_TICKS) {
      b.act = ACT_NONE;
      b.actTicks = 0;
      b.creatureSide = 0;
    }
  } else {
    if (!allowed || b.act !== ACT_NONE || b.creatureCooldown || b.stamina < 20 * STAMINA_UNITS) return false;
    b.stamina -= 18 * STAMINA_UNITS;
    b.creatureSide = 0;
    b.act = ACT_EQUIP;
    b.actTicks = 0;
  }
  stepBody(w, b, 0, 0, b.yaw, pitch, 0, stopped, dt);
  return true;
}
