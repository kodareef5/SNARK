// The other body of a spot scene (tools/flight/spot.ts) as the arena (arena.ts) moves it: scripted, with no host, no
// mind and no step of its own. Each sees the suit as the game lets a flyer see it, a reaction late and carried on by the
// velocity it had then. How each differs from the lab's real creature:
// - pursue and navigate (a pteranodon threat): a point flown at the pteranodon's measured top speed, pickup and turn
//   (creature-measure.ts, the moves the game flies it by), by pure pursuit or by proportional navigation. The lab's is a
//   creature craft flown by the look-ahead pilot through the game's flying step. Both face round at the turn rate and
//   move their velocity toward the facing's at the pickup; the lab's also climbs and dives by its view's pitch, meets what
//   is built, brakes, and may bite. This one passes through what is built and never tires.
// - stalk (a rex): walks on the ground toward the suit seen, at its walking pace. The lab's is a wild rex with a mind,
//   which walks toward the suit a few metres and stops; it cannot reach one in the air. stand: it stands where it is.
// - walk (a dodo): walks on at its walking pace the way it faces, on the ground, or stands. The lab's is a wild dodo
//   with a mind that wanders a little.
// - wheel (a pteranodon quarry): flies the loop of six gates the lab gave it at a steady pace, turning no faster than
//   the pteranodon turns. The lab's is a creature craft flying the same loop by the pilot, slowing and climbing as it goes.
// - path (a chase's prey): flies its list of points once at its top speed, slowing for a turn it could not make at it,
//   and holds at the last. The lab's is a suit flown through the same points as pass gates by the plain seek.
// - evade (a duel's runner): flies away from the suit seen at its top speed and turn, turning along the world's edge
//   rather than into it. The lab's is a suit flown by the look-ahead pilot, fleeing to 30 m.

import { TICK_DT } from "../../shared/coords.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";

/** What the other sees of the suit: its middle and velocity, a reaction old and carried on by that velocity. */
export interface Seen {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

/** The ways the other body moves (see the head of this file). */
export const OPPONENT_KINDS = ["pursue", "navigate", "stand", "stalk", "walk", "wheel", "path", "evade"] as const;
export type OpponentKind = (typeof OPPONENT_KINDS)[number];

/** How fast it goes and turns, read from the creature's own measured envelope and moves. */
export interface Pace {
  /** Metres a second at most, metres a second squared it gains, radians a second its way turns at most. */
  top: number;
  accel: number;
  turn: number;
  /** Metres a second up and down at most. */
  climb: number;
}

/** The slots of an opponent's saved state. */
const X = 0, Y = 1, Z = 2, VX = 3, VY = 4, VZ = 5, AUX = 6, FX = 7, FY = 8, FZ = 9, SLOTS = 10;

/** Of its top speed, the share a wheel flies at: the lab's wheeling pteranodon flew 13.9 m/s on the mean of its 16.5 (seeds 2, 8, 12). */
const WHEEL_SHARE = 0.84;
/** The navigation constant of proportional navigation, unless one is given. */
const PN_GAIN = 3;
/** An evader's metres from the world's edge where it begins to turn along the edge, and where it is pushed back in. */
const EDGE_ROOM = 30, EDGE_HARD = 5;
/** Metres over the ground an evader keeps between. */
const EVADE_LOW = 3, EVADE_HIGH = 30;
/** Of its pickup, the share a path's last point is braked for at; of its top speed, the least it slows to for a turn. */
const HOLD_EASE = 0.5, TURN_SHARE = 0.3;

export class Opponent {
  readonly kind: OpponentKind;
  readonly species: string;
  /** Radius, height and the reach of its jaws, as the lab's judge reads them. */
  readonly r: number;
  readonly h: number;
  readonly reach: number;
  readonly pace: Pace;
  /** For a wheel: the loop's points (their middles), x y z by turns, and the metres from one at which it is passed. */
  readonly loop: Float64Array;
  readonly pass: number;
  /** Position (feet), velocity, the wheel's next point and the way it faces, kept in one array so a save is one copy. */
  readonly v = new Float64Array(SLOTS);
  /** Proportional navigation's constant. */
  readonly gain: number;

  constructor(kind: OpponentKind, species: string, r: number, h: number, reach: number, pace: Pace, loop: readonly number[] = [], pass = 4, gain = PN_GAIN) {
    this.kind = kind;
    this.species = species;
    this.r = r;
    this.h = h;
    this.reach = reach;
    this.pace = pace;
    this.loop = Float64Array.from(loop);
    this.pass = pass;
    this.gain = gain;
  }

  get x(): number { return this.v[X]!; }
  get y(): number { return this.v[Y]!; }
  get z(): number { return this.v[Z]!; }
  get vx(): number { return this.v[VX]!; }
  get vy(): number { return this.v[VY]!; }
  get vz(): number { return this.v[VZ]!; }

  /** Where it is, how it moves and the yaw it faces; for a wheel, the point of its loop it makes for. */
  set(x: number, y: number, z: number, vx: number, vy: number, vz: number, yaw: number, next = 0): void {
    const v = this.v;
    v[X] = x; v[Y] = y; v[Z] = z; v[VX] = vx; v[VY] = vy; v[VZ] = vz;
    v[AUX] = this.loop.length > 0 ? next % (this.loop.length / 3) : 0;
    const s = Math.hypot(vx, vy, vz);
    if (s > 0.5) {
      v[FX] = vx / s; v[FY] = vy / s; v[FZ] = vz / s;
    } else {
      v[FX] = Math.sin(yaw); v[FY] = 0; v[FZ] = Math.cos(yaw);
    }
  }

  save(into: Float64Array): void {
    into.set(this.v);
  }

  load(from: Float64Array): void {
    this.v.set(from);
  }

  /** One tick, seeing the suit as `seen` (null for nothing seen). */
  step(seen: Seen | null, w: CollisionWorld): void {
    const v = this.v;
    if (this.kind === "stand") {
      v[VX] = v[VY] = v[VZ] = 0;
      return;
    }
    if (this.kind === "stalk") {
      if (seen) {
        const dx = seen.x - v[X]!, dz = seen.z - v[Z]!, d = Math.hypot(dx, dz), s = this.pace.top;
        v[VX] = d > this.r ? (dx / d) * s : 0;
        v[VZ] = d > this.r ? (dz / d) * s : 0;
      }
      v[VY] = 0;
    }
    if (this.kind === "walk" || this.kind === "stalk") {
      const s = Math.hypot(v[VX]!, v[VZ]!);
      if (s > 0) {
        v[X] = v[X]! + v[VX]! * TICK_DT;
        v[Z] = v[Z]! + v[VZ]! * TICK_DT;
        v[Y] = w.hf.heightAt(v[X]!, v[Z]!);
      }
      return;
    }
    const mid = this.h * 0.5;
    let tx: number, ty: number, tz: number;
    if (this.kind === "wheel") {
      let k = v[AUX]!;
      const n = this.loop.length / 3;
      if (n === 0) return;
      tx = this.loop[k * 3]!; ty = this.loop[k * 3 + 1]!; tz = this.loop[k * 3 + 2]!;
      // A point within its gate's radius is passed: on to the next.
      if (Math.hypot(tx - v[X]!, ty - v[Y]! - mid, tz - v[Z]!) <= this.pass) {
        k = (k + 1) % n;
        v[AUX] = k;
        tx = this.loop[k * 3]!; ty = this.loop[k * 3 + 1]!; tz = this.loop[k * 3 + 2]!;
      }
      this.fly(tx - v[X]!, ty - v[Y]! - mid, tz - v[Z]!, WHEEL_SHARE);
    } else if (this.kind === "path") {
      let k = v[AUX]!;
      const n = this.loop.length / 3;
      if (n === 0) return;
      tx = this.loop[k * 3]!; ty = this.loop[k * 3 + 1]!; tz = this.loop[k * 3 + 2]!;
      if (k < n - 1 && Math.hypot(tx - v[X]!, ty - v[Y]! - mid, tz - v[Z]!) <= this.pass) {
        v[AUX] = ++k;
        tx = this.loop[k * 3]!; ty = this.loop[k * 3 + 1]!; tz = this.loop[k * 3 + 2]!;
      }
      const dx = tx - v[X]!, dy = ty - v[Y]! - mid, dz = tz - v[Z]!, d = Math.hypot(dx, dy, dz), p = this.pace;
      // Slowed to turn onto a point it could not turn onto at pace: the arc from its facing through the point (a half
      // circle for one behind), at its turn rate.
      const c = (v[FX]! * dx + v[FY]! * dy + v[FZ]! * dz) / (d || 1), off = c <= 0 ? 1 : Math.sqrt(Math.max(0, 1 - c * c));
      let share = off > 1e-6 ? Math.min(1, Math.max(TURN_SHARE, (p.turn * d) / (2 * off * p.top))) : 1;
      // At the last point its wish slows to what its pickup stops in there, and once there it holds, facing as it was.
      if (k === n - 1) share = Math.min(share, Math.sqrt(2 * HOLD_EASE * p.accel * d) / p.top);
      if (k === n - 1 && d < this.pass) this.pull(d > 1e-6 ? (dx / d) * share * p.top : 0, d > 1e-6 ? (dy / d) * share * p.top : 0, d > 1e-6 ? (dz / d) * share * p.top : 0);
      else this.fly(dx, dy, dz, share);
    } else if (this.kind === "evade") {
      this.evade(seen, w);
    } else if (seen) {
      const dx = seen.x - v[X]!, dy = seen.y - v[Y]! - mid, dz = seen.z - v[Z]!;
      if (this.kind === "navigate") this.navigate(dx, dy, dz, seen);
      else this.fly(dx, dy, dz);
    }
    v[X] = v[X]! + v[VX]! * TICK_DT;
    v[Y] = v[Y]! + v[VY]! * TICK_DT;
    v[Z] = v[Z]! + v[VZ]! * TICK_DT;
    if (this.kind === "evade") {
      // Never past the world's edge: held at it, its way out of the world lost.
      const sx = w.hf.sizeX - 1, sz = w.hf.sizeZ - 1;
      if (v[X]! < 1 || v[X]! > sx) {
        v[X] = v[X]! < 1 ? 1 : sx;
        v[VX] = 0;
      }
      if (v[Z]! < 1 || v[Z]! > sz) {
        v[Z] = v[Z]! < 1 ? 1 : sz;
        v[VZ] = 0;
      }
    }
    const ground = w.hf.heightAt(v[X]!, v[Z]!);
    if (v[Y]! < ground) {
      v[Y] = ground;
      if (v[VY]! < 0) v[VY] = 0;
    }
  }

  /**
   * Away from the suit seen (on the way it faces, with none seen), level but for a share of the height between them,
   * kept between EVADE_LOW and EVADE_HIGH over the ground. Headed into an edge within EDGE_ROOM, its way is turned along
   * the edge, wholly by EDGE_HARD and back in inside that; it turns the side it leans, or the side it faces, or away
   * from a corner.
   */
  private evade(seen: Seen | null, w: CollisionWorld): void {
    const v = this.v, mid = this.h * 0.5, sx = w.hf.sizeX, sz = w.hf.sizeZ, x = v[X]!, z = v[Z]!;
    let ax = seen ? x - seen.x : v[FX]!, az = seen ? z - seen.z : v[FZ]!;
    const level = Math.hypot(ax, az);
    if (level < 1e-6) {
      ax = v[FX]!;
      az = v[FZ]!;
    }
    const l = Math.hypot(ax, az) || 1;
    ax /= l;
    az /= l;
    const kx = edgeShare(ax, x, sx);
    if (kx < 1) {
      ax *= kx;
      az = alongEdge(az, v[FZ]!, z, sz) * Math.sqrt(Math.max(0, 1 - ax * ax));
    }
    const kz = edgeShare(az, z, sz);
    if (kz < 1) {
      az *= kz;
      ax = alongEdge(ax, v[FX]!, x, sx) * Math.sqrt(Math.max(0, 1 - az * az));
    }
    const ground = w.hf.heightAt(x, z), up = v[Y]! - ground;
    let ay = seen ? Math.max(-0.5, Math.min(0.5, (v[Y]! + mid - seen.y) / Math.max(level, 1))) : 0;
    if (up < EVADE_LOW) ay = Math.max(ay, 0.5);
    else if (up > EVADE_HIGH) ay = Math.min(ay, 0);
    this.fly(ax, ay, az);
  }

  /**
   * As the game flies a creature: its facing turns toward (dx, dy, dz) at its turn rate, it wishes its top speed (a share
   * of it) along the facing, and its velocity moves toward the wish by its pickup a tick.
   */
  private fly(dx: number, dy: number, dz: number, share = 1): void {
    const v = this.v, p = this.pace;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-6) return;
    [v[FX], v[FY], v[FZ]] = turnToward(v[FX]!, v[FY]!, v[FZ]!, dx / d, dy / d, dz / d, p.turn * TICK_DT);
    const top = p.top * share;
    this.pull(v[FX]! * top, v[FY]! * top, v[FZ]! * top);
  }

  /** Its velocity moved toward (wx, wy, wz) by no more than its pickup allows this tick. */
  private pull(wx: number, wy: number, wz: number): void {
    const v = this.v, most = this.pace.accel * TICK_DT;
    let ex = wx - v[VX]!, ey = wy - v[VY]!, ez = wz - v[VZ]!;
    const e = Math.hypot(ex, ey, ez);
    if (e > most) {
      ex *= most / e; ey *= most / e; ez *= most / e;
    }
    this.setVelocity(v[VX]! + ex, v[VY]! + ey, v[VZ]! + ez);
  }

  /**
   * Proportional navigation on the line of sight to the suit seen: the push square to its velocity is N times the
   * sight line's turn times its speed, the rest of its pickup brings it to its top. A suit behind it is pursued.
   */
  private navigate(dx: number, dy: number, dz: number, seen: Seen): void {
    const v = this.v, p = this.pace;
    const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2);
    const s = Math.hypot(v[VX]!, v[VY]!, v[VZ]!);
    const rx = seen.vx - v[VX]!, ry = seen.vy - v[VY]!, rz = seen.vz - v[VZ]!;
    const closing = -(rx * dx + ry * dy + rz * dz) / Math.max(d, 1e-6);
    if (s < 1 || closing <= 0 || (v[VX]! * dx + v[VY]! * dy + v[VZ]! * dz) <= 0) {
      this.fly(dx, dy, dz);
      return;
    }
    // The sight line's turn, w = (L x Vr) / |L|^2; the push N w x V is square to the velocity.
    const wx = (dy * rz - dz * ry) / d2, wy = (dz * rx - dx * rz) / d2, wz = (dx * ry - dy * rx) / d2;
    const g = this.gain;
    let ax = g * (wy * v[VZ]! - wz * v[VY]!), ay = g * (wz * v[VX]! - wx * v[VZ]!), az = g * (wx * v[VY]! - wy * v[VX]!);
    const a = Math.hypot(ax, ay, az);
    if (a > p.accel) {
      ax *= p.accel / a; ay *= p.accel / a; az *= p.accel / a;
    }
    const left = Math.sqrt(Math.max(0, p.accel * p.accel - Math.min(a, p.accel) ** 2));
    const along = Math.min(left, Math.max(0, (p.top - s) / TICK_DT)) / s;
    this.setVelocity(v[VX]! + (ax + v[VX]! * along) * TICK_DT, v[VY]! + (ay + v[VY]! * along) * TICK_DT, v[VZ]! + (az + v[VZ]! * along) * TICK_DT);
    const n = Math.hypot(v[VX]!, v[VY]!, v[VZ]!) || 1;
    v[FX] = v[VX]! / n; v[FY] = v[VY]! / n; v[FZ] = v[VZ]! / n;
  }

  private setVelocity(vx: number, vy: number, vz: number): void {
    const v = this.v, c = this.pace.climb;
    v[VX] = vx;
    v[VY] = vy < -c ? -c : vy > c ? c : vy;
    v[VZ] = vz;
  }
}

/** The unit vector (ux, uy, uz) turned toward the unit vector (tx, ty, tz) by at most `most` radians. */
export function turnToward(ux: number, uy: number, uz: number, tx: number, ty: number, tz: number, most: number): [number, number, number] {
  const c = Math.max(-1, Math.min(1, ux * tx + uy * ty + uz * tz)), a = Math.acos(c);
  if (a <= most) return [tx, ty, tz];
  // The part of the target square to the way it goes, made unit: the way it turns.
  let px = tx - c * ux, py = ty - c * uy, pz = tz - c * uz;
  const pl = Math.hypot(px, py, pz);
  if (pl < 1e-9) {
    // Straight behind: it turns level, to its right.
    px = uz; py = 0; pz = -ux;
    const l = Math.hypot(px, pz) || 1;
    px /= l; pz /= l;
  } else {
    px /= pl; py /= pl; pz /= pl;
  }
  const cs = Math.cos(most), sn = Math.sin(most);
  return [ux * cs + px * sn, uy * cs + py * sn, uz * cs + pz * sn];
}

/**
 * For an evader at `at` on an axis of the world `size` long, its way's part `a` on that axis: the share of it kept, 1
 * short of EDGE_ROOM from the edge it heads for, none at EDGE_HARD, and below none (back in) inside that.
 */
function edgeShare(a: number, at: number, size: number): number {
  if (a === 0) return 1;
  const d = a < 0 ? at : size - at;
  return Math.max(-1, Math.min(1, (d - EDGE_HARD) / (EDGE_ROOM - EDGE_HARD)));
}

/** The side (1 or -1) along an edge an evader turns on the other axis: the way it leans `a`, else faces `f`, unless that runs into a corner. */
function alongEdge(a: number, f: number, at: number, size: number): number {
  const s = a !== 0 ? Math.sign(a) : f !== 0 ? Math.sign(f) : 1;
  return (s < 0 ? at : size - at) < EDGE_ROOM && (s < 0 ? size - at : at) > EDGE_ROOM ? -s : s;
}

export const OPPONENT_SLOTS = SLOTS;
