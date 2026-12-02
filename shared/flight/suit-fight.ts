// The suit in a fight (shared/flight/suit.ts): when a punch is wound and when it is let go, at a body chased or as a dash
// down a clear line. A punch's numbers are the suit's measured lunge (suit-envelope.ts), the fists' swing (shared/sim/
// weapon.ts FISTS) and the reach of the kind's hands, which the server tells the craft.

import { TICK_DT, TICK_RATE } from "../coords.ts";
import { JET_CAPACITY, type Body } from "../sim/character.ts";
import { FISTS } from "../sim/weapon.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { castWorld } from "../world/ray.ts";
import { GATE_CATCH, GATE_FLEE, GATE_LAND, GATE_STOP } from "./course.ts";
import type { SuitEnvelope } from "./suit-envelope.ts";
import { FIGHT_SPARE, descent, type SuitState } from "./suit.ts";

/** Ticks a punch is held wound at most before it is let go, hit or miss. */
export const WIND_MOST = 30;
/** Radians down a punch is wound and let go at most: the lunge goes along the view, and steeper it goes into the ground. */
export const LUNGE_DOWN = 0.2;
/** Metres over the mark's middle a punch is aimed at: its chest, so a lunge at one standing goes less into the ground. */
export const AIM_UP = 0.4;
/** Of the fists' reach, the share a blow is counted on to land within, past the body's middle. */
const REACH_SHARE = 0.9;
/** Radians off the way to its mark within which the view already faces it for a dash. */
const DASH_FACED = 0.15;
/** Metres beyond a dash's lunge that must be clear, and that its mark must be beyond. */
const DASH_SPARE = 3;
/** The most the view turns while a punch is aimed, degrees a second. */
export const FIST_TURN = 330;

/** What a punch reads of the body it is thrown at: where its middle is and how it moves, and the gate's kind. */
export class Mark {
  kind = -1;
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  /** The height of the ground under it, where the pilot has looked (-Infinity where not). */
  floor = -Infinity;

  copy(m: Mark): void {
    this.floor = m.floor;
    this.kind = m.kind;
    this.x = m.x;
    this.y = m.y;
    this.z = m.z;
    this.vx = m.vx;
    this.vy = m.vy;
    this.vz = m.vz;
  }
}

/**
 * Metres from the eye of the body at `b` (`eye` up from its feet) to the mark's middle when the blow of a punch let go
 * after `held` ticks of winding lands, each going on as it goes for `wait` ticks first: the lunge runs along the line to
 * the mark, never steeper down than LUNGE_DOWN, at its speed, never slower than the body was going.
 */
export function gapAtBlow(b: Body, eye: number, m: Mark, env: SuitEnvelope, held: number, wait: number): number {
  const tw = wait * TICK_DT, ts = FISTS.strikeTick * TICK_DT;
  const px = b.x + b.vx * tw, py = b.y + eye + b.vy * tw, pz = b.z + b.vz * tw;
  const qx = m.x + m.vx * tw, qy = m.y + AIM_UP + m.vy * tw, qz = m.z + m.vz * tw;
  let dx = qx - px, dy = qy - py, dz = qz - pz;
  const have = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const lunge = Math.max(env.punch[Math.max(1, Math.min(env.charge, held))]!, have) * ts;
  const level = Math.sqrt(dx * dx + dz * dz), pitch = Math.max(-LUNGE_DOWN, Math.atan2(dy, level)), c = Math.cos(pitch) / (level || 1);
  const ux = dx * c, uy = Math.sin(pitch), uz = dz * c;
  dx += m.vx * ts - ux * lunge;
  dy += m.vy * ts - uy * lunge;
  dz += m.vz * ts - uz * lunge;
  blow.ahead = dx * ux + dy * uy + dz * uz;
  blow.under = m.floor - (b.y + b.vy * tw + uy * lunge);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Of the last gapAtBlow: metres the mark is still ahead along the lunge's line, and the ground under it over the body's feet, as the blow lands. */
export const blow = { ahead: 0, under: 0 };
/** Metres the mark must still be ahead as the blow lands: a lunge gone past it swings at air. */
const AHEAD = 0.4;
/** Metres over the ground under the mark the body's feet must end: a lunge lower goes into the ground. */
const UNDER = -0.3;

/** Whether a blow struck so lands: within the fists' `reach`, the mark still ahead, the lunge not gone under it. */
function landsAt(gap: number, reach: number): boolean {
  return gap <= reach * REACH_SHARE && blow.ahead >= AHEAD && blow.under <= UNDER;
}

/** Whether a punch let go now after `held` ticks lands on the mark, the fists reaching `reach` metres. */
export function lands(b: Body, eye: number, m: Mark, env: SuitEnvelope, held: number, reach: number): boolean {
  return landsAt(gapAtBlow(b, eye, m, env, held, 0), reach);
}

/** Whether the mark's chest is within the fists' reach of the eye now. */
export function within(b: Body, eye: number, m: Mark, reach: number): boolean {
  const dx = m.x - b.x, dy = m.y + AIM_UP - b.y - eye, dz = m.z - b.z;
  return dx * dx + dy * dy + dz * dz <= reach * REACH_SHARE * reach * REACH_SHARE;
}

/** Whether a punch let go now after `held` ticks keeps out of the ground under the mark until its blow. */
export function clearOfGround(b: Body, eye: number, m: Mark, env: SuitEnvelope, held: number): boolean {
  gapAtBlow(b, eye, m, env, held, 0);
  return blow.under <= UNDER;
}

/** Whether a punch wound from now would land on the mark some time in a full wind, both going on as they go. */
export function willLand(b: Body, eye: number, m: Mark, env: SuitEnvelope, reach: number): boolean {
  for (let k = 1; k <= env.charge; k += 3) if (landsAt(gapAtBlow(b, eye, m, env, k, k), reach)) return true;
  return false;
}

/** The metres a full punch's lunge carries a body. */
export function dashLength(env: SuitEnvelope): number {
  return (env.punch[env.charge]! * env.burstTicks) / TICK_RATE;
}

/**
 * Whether a punch may be wound as a dash toward (tx, ty, tz), a place not a body chased or fled: the view already faces
 * it, it is farther than the lunge goes, the lunge is faster than the body is going, and the way along it is clear at the
 * feet and the head.
 */
export function dashOpen(w: CollisionWorld, b: Body, h: number, kind: number, tx: number, ty: number, tz: number, env: SuitEnvelope): boolean {
  if (kind === GATE_STOP || kind === GATE_LAND || kind === GATE_CATCH || kind === GATE_FLEE) return false;
  const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  if (speed > env.punch[env.charge]! - 2) return false;
  const mid = b.y + h * 0.5, dx = tx - b.x, dy = ty - mid, dz = tz - b.z, level = Math.sqrt(dx * dx + dz * dz);
  const far = dashLength(env) + DASH_SPARE;
  if (level < far) return false;
  const yaw = (b.yaw / 65536) * 2 * Math.PI, way = Math.atan2(dx, dz);
  const off = way - yaw - 2 * Math.PI * Math.round((way - yaw) / (2 * Math.PI));
  if (Math.abs(off) > DASH_FACED) return false;
  const d = Math.sqrt(level * level + dy * dy), ux = dx / d, uy = dy / d, uz = dz / d;
  return castWorld(w, b.x, b.y + 0.2, b.z, ux, uy, uz, far, true) === 0 && castWorld(w, b.x, b.y + h - 0.2, b.z, ux, uy, uz, far, true) === 0;
}

/** Seconds a fight's look prices leaving the body short of what coming down takes, and each second of hovering short. */
const STRAND = 1.5, STRAND_SECOND = 2;

/**
 * In a chase or a flight, the price of a look that leaves the body with less reserve than coming down from where it ends
 * takes than it had at the start: a fighter keeps enough to set down, so it never falls out of the sky.
 */
export function stranded(from: SuitState, to: SuitState, env: SuitEnvelope): number {
  // A chaser keeps a punch's worth besides, for when it gets there.
  const fist = to.kind === GATE_CATCH ? env.costFist : 0;
  const was = short(from.body, from.floor, env, fist), now = short(to.body, from.floor, env, fist);
  if (now <= was) return 0;
  return (was === 0 ? STRAND : 0) + ((now - was) / env.hoverCost) * TICK_DT * STRAND_SECOND;
}

/** Reserve units a body aloft lacks of what coming down to `floor` softly takes, with the spare a landing is not hurried by, and `more`. */
function short(b: Body, floor: number, env: SuitEnvelope, more: number): number {
  return b.grounded ? 0 : Math.max(0, descent(b.y - floor, env) + 2 * FIGHT_SPARE * env.hoverCost + more - (JET_CAPACITY - b.jetSpent));
}
