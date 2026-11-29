// The intent a pilot flies (shared/flight/pilot.ts), as a plain course: gates to pass in order, a place to stop or land
// at, a body to catch or one to get away from. Whoever sets a course knows nothing of keys. The course answers three
// things for the look-ahead: where to steer now (`aim`), whether a move passed the gate it was making for (`passed`), and
// how many seconds are left from a state (`toGo`), counting the gate after the next so that a turn is set up early.

import type { CollisionWorld } from "../world/collide.ts";
import { castWorld } from "../world/ray.ts";
import type { Moving } from "./craft.ts";

const sq = (v: number): number => v * v;

/** Fly through: between its posts and under its bar, from its front to its back. */
export const GATE_PASS = 0;
/** Come to a stop with the body's middle within `radius`, and hold there. */
export const GATE_STOP = 1;
/** Come down onto the ground or a roof at the gate's height within `radius`, slowly. */
export const GATE_LAND = 2;
/** Reach a body that moves: within `radius` of it. */
export const GATE_CATCH = 3;
/** Get away from a body that moves: `radius` from it and out of its sight. */
export const GATE_FLEE = 4;
/** Come within `radius` of it at any speed: a way point. */
export const GATE_NEAR = 5;

const MOST = 64;
/** Metres before a gate's face a body that went past it outside comes back to. */
const APPROACH = 4;
/** Metres kept from a post or a bar on the line through a gate, beyond the body's own size. */
const LINE_MARGIN = 0.35;
/** Of the way to the next gate's side, how far across its opening the line through a gate leans. */
const LINE_SHARE = 0.5;
/** Seconds of a flight away from sight, a share of the distance still wanted. */
const SIGHT_WORTH = 1.5;
/** Metres a second at which a stop or a landing counts as stopped. */
export const STILL = 1.5;

/** Where to steer this tick, as the course sees it from a state. */
export class Aim {
  kind = GATE_PASS;
  /** The gate's middle and the point on the line through it, which leans toward the next gate's side. */
  gx = 0;
  gy = 0;
  gz = 0;
  tx = 0;
  ty = 0;
  tz = 0;
  /** The gate's facing (level, unit), and the point after it: the next gate, or a way on past the last. */
  nx = 0;
  nz = 1;
  ax = 0;
  ay = 0;
  az = 0;
  /** Metres a second wanted at the gate: the craft's cruise through one, 0 at a stop or a landing. */
  speed = 0;
  /** The gate's half width and half height. */
  hw = 0;
  hh = 0;
  /** Level metres to the line's point, and whether this gate is the last. */
  dist = 0;
  last = false;
  /** Gone past the gate's face beside it: the line's point is back round at its front, for the middle as well. */
  back = false;
  /** A body to keep clear of (a flight's pursuer) is at (fx, fz), or there is none. */
  flee = false;
  fx = 0;
  fy = 0;
  fz = 0;
}

export class Course {
  n = 0;
  readonly kind = new Uint8Array(MOST);
  readonly gx = new Float64Array(MOST);
  readonly gy = new Float64Array(MOST);
  readonly gz = new Float64Array(MOST);
  /** A gate's level facing, its half width and half height (an opening between posts and bars), and its stop radius. */
  readonly nx = new Float64Array(MOST);
  readonly nz = new Float64Array(MOST);
  readonly hw = new Float64Array(MOST);
  readonly hh = new Float64Array(MOST);
  readonly radius = new Float64Array(MOST);
  /** How a catch's or a flight's body moves, metres a second: the look-ahead carries it on so. */
  readonly vx = new Float64Array(MOST);
  readonly vy = new Float64Array(MOST);
  readonly vz = new Float64Array(MOST);
  /**
   * The flyer's radius and height, and the craft's cruise, climb, level acceleration and descent (Infinity: it drops), as
   * `fit` sets them; a course not fitted counts no seconds.
   */
  r = 0.4;
  h = 1.8;
  cruise = 0;
  climb = 0;
  accel = 0;
  descent = Infinity;
  /**
   * A craft that goes faster than its cruise on a long straight (the suit's boost): that speed, how fast it gets there,
   * and in radians a second the fastest its way swings at it. Equal to the cruise for a craft with none.
   */
  fast = 0;
  fastAccel = 0;
  fastTurn = Infinity;
  /** Whether `fit` was given a fast speed beyond the cruise: a cruise set after it alone changes nothing of this. */
  private fasts = false;
  /** Whether a body past a pass gate's face, or at it over or under its opening, is sent back round, as one beside it always is. */
  backPast = false;
  /** Bumped when the course is set again: a pilot takes a new course as a change to plan for at once. */
  version = 0;
  /** By gate, the metres through the middles of those after it, as of version `restOf`. */
  private readonly rest = new Float64Array(MOST + 1);
  private restOf = -1;
  /** For a fast craft, by gate: the speed it may pass at, and the seconds through every gate after it, as of version `paceOf`. */
  private readonly pace = new Float64Array(MOST + 1);
  private readonly restTime = new Float64Array(MOST + 1);
  private paceOf = -1;

  /** The flyer's size and its craft's pace. */
  fit(r: number, h: number, cruise: number, climb: number, accel: number, descent = Infinity, fast = cruise, fastAccel = accel, fastTurn = Infinity): this {
    this.r = r;
    this.h = h;
    this.cruise = cruise;
    this.climb = climb;
    this.accel = accel;
    this.descent = descent;
    this.fast = fast;
    this.fastAccel = fastAccel;
    this.fastTurn = fastTurn;
    this.fasts = fast > cruise;
    this.paceOf = -1;
    return this;
  }

  /** Seconds a fast craft takes over a leg of `len` metres from `v0` to `v1` metres a second: up to its fast speed and braked in time. */
  leg(len: number, v0: number, v1: number): number {
    const c = this.cruise, f = this.fast, a1 = this.fastAccel, a2 = this.accel;
    if (v0 < c) v0 = c;
    if (v0 > f) v0 = f;
    if (v1 > f) v1 = f;
    // Too fast to slow to v1 in the leg: it overshoots, and comes back.
    const can = Math.sqrt(v1 * v1 + 2 * a2 * len);
    if (v0 > can) return len / v0 + (v0 - can) / a2;
    const vp = Math.min(f, Math.sqrt((2 * len * a1 * a2 + v0 * v0 * a2 + v1 * v1 * a1) / (a1 + a2)));
    const up = (vp * vp - v0 * v0) / (2 * a1), down = (vp * vp - v1 * v1) / (2 * a2);
    return (vp - v0) / a1 + (vp - v1) / a2 + Math.max(0, len - up - down) / vp;
  }

  /** For a fast craft: the speed it may pass gate `i` at, and the seconds from it through every gate after. */
  private paces(): void {
    if (this.paceOf === this.version) return;
    this.paceOf = this.version;
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const kind = this.kind[i]!;
      if (kind === GATE_STOP || kind === GATE_LAND) this.pace[i] = 0;
      else if (kind !== GATE_PASS) this.pace[i] = this.cruise;
      else if (i === n - 1) this.pace[i] = this.fast;
      else {
        // A turn through the gate is flown at a speed whose arc fits in a share of the leg out.
        const ox = this.gx[i + 1]! - this.gx[i]!, oz = this.gz[i + 1]! - this.gz[i]!, out = Math.sqrt(ox * ox + oz * oz) || 1;
        const turn = 2 * Math.acos(clamp((ox * this.nx[i]! + oz * this.nz[i]!) / out, -1, 1));
        this.pace[i] = clamp(turn > 1e-3 ? (TURN_ROOM * out * this.fastTurn) / turn : this.fast, this.cruise, this.fast);
      }
    }
    this.pace[n] = 0;
    this.restTime[n] = 0;
    if (n > 0) this.restTime[n - 1] = 0;
    for (let j = n - 2; j >= 0; j--) {
      const len = Math.sqrt(sq(this.gx[j + 1]! - this.gx[j]!) + sq(this.gy[j + 1]! - this.gy[j]!) + sq(this.gz[j + 1]! - this.gz[j]!));
      this.restTime[j] = this.restTime[j + 1]! + this.leg(len, this.pace[j]!, this.pace[j + 1]!);
    }
  }

  clear(): this {
    this.n = 0;
    this.version++;
    return this;
  }

  /** Adds a gate; a pass gate faces (nx, nz), which is made unit. Returns its index. */
  add(kind: number, x: number, y: number, z: number, nx = 0, nz = 1, hw = 2, hh = 2, radius = 1.5): number {
    const i = this.n;
    if (i >= MOST) return -1;
    const l = Math.sqrt(nx * nx + nz * nz) || 1;
    this.kind[i] = kind;
    this.gx[i] = x;
    this.gy[i] = y;
    this.gz[i] = z;
    this.nx[i] = nx / l;
    this.nz[i] = nz / l;
    this.hw[i] = hw;
    this.hh[i] = hh;
    this.radius[i] = radius;
    this.vx[i] = this.vy[i] = this.vz[i] = 0;
    this.n = i + 1;
    this.version++;
    return i;
  }

  /** Moves gate `i` (a catch's or a flight's body) without counting it a new course. */
  move(i: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    this.gx[i] = x;
    this.gy[i] = y;
    this.gz[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
  }

  /** Gates through each pass gate's face, faced from the one before (or from `fromX, fromZ` for the first). */
  faceAlong(fromX: number, fromZ: number): this {
    let px = fromX, pz = fromZ;
    for (let i = 0; i < this.n; i++) {
      if (this.kind[i] === GATE_PASS) {
        const nxt = i + 1 < this.n ? i + 1 : -1;
        // Facing the mean of the way in and the way out, so a slalom's gate is square to the line through it.
        let dx = this.gx[i]! - px, dz = this.gz[i]! - pz;
        const l = Math.sqrt(dx * dx + dz * dz) || 1;
        dx /= l;
        dz /= l;
        if (nxt >= 0) {
          let ox = this.gx[nxt]! - this.gx[i]!, oz = this.gz[nxt]! - this.gz[i]!;
          const lo = Math.sqrt(ox * ox + oz * oz) || 1;
          ox /= lo;
          oz /= lo;
          dx += ox;
          dz += oz;
        }
        const m = Math.sqrt(dx * dx + dz * dz) || 1;
        this.nx[i] = dx / m;
        this.nz[i] = dz / m;
      }
      px = this.gx[i]!;
      pz = this.gz[i]!;
    }
    this.version++;
    return this;
  }

  /** Metres from gate `i`'s middle through the middles of every gate after it. */
  after(i: number): number {
    if (this.restOf !== this.version) {
      this.restOf = this.version;
      this.rest[this.n] = 0;
      if (this.n > 0) this.rest[this.n - 1] = 0;
      for (let j = this.n - 2; j >= 0; j--) this.rest[j] = this.rest[j + 1]! + Math.sqrt(sq(this.gx[j + 1]! - this.gx[j]!) + sq(this.gy[j + 1]! - this.gy[j]!) + sq(this.gz[j + 1]! - this.gz[j]!));
    }
    return i < this.n ? this.rest[i]! : 0;
  }

  /** Whether gate `i` is one where arriving is the end of it (a stop, a landing, a catch), not a gate passed on the way. */
  done(i: number): boolean {
    return i >= this.n;
  }

  /** Where the flyer at `b` should steer for gate `i`, `t` seconds on (a moving gate is carried on by its velocity). */
  aim(i: number, b: Moving, t: number, out: Aim): Aim {
    out.flee = false;
    out.back = false;
    if (i >= this.n) {
      out.kind = GATE_STOP;
      out.gx = out.tx = out.ax = b.x;
      out.gy = out.ty = out.ay = b.y + this.h * 0.5;
      out.gz = out.tz = out.az = b.z;
      out.speed = 0;
      out.dist = 0;
      out.last = true;
      return out;
    }
    const kind = this.kind[i]!;
    const gx = this.gx[i]! + this.vx[i]! * t, gy = this.gy[i]! + this.vy[i]! * t, gz = this.gz[i]! + this.vz[i]! * t;
    out.kind = kind;
    out.gx = gx;
    out.gy = gy;
    out.gz = gz;
    out.last = i === this.n - 1;
    out.nx = this.nx[i]!;
    out.nz = this.nz[i]!;
    out.hw = this.hw[i]!;
    out.hh = this.hh[i]!;
    let tx = gx, ty = gy, tz = gz;
    if (kind === GATE_PASS) {
      const ux = -out.nz, uz = out.nx;
      const j = i + 1;
      const hasNext = j < this.n;
      // The line leans toward the next gate's side and height, within the opening less the body and a margin.
      const roomW = Math.max(0, this.hw[i]! - this.r - LINE_MARGIN), roomH = Math.max(0, this.hh[i]! - this.h * 0.5 - LINE_MARGIN);
      if (hasNext) {
        const side = (this.gx[j]! - gx) * ux + (this.gz[j]! - gz) * uz;
        const lean = clamp(side * LINE_SHARE, -roomW, roomW);
        tx += ux * lean;
        tz += uz * lean;
        ty += clamp((this.gy[j]! - gy) * LINE_SHARE, -roomH, roomH);
      }
      // Well off to the side of the line and near the face: first to a point before the gate, so it is crossed square.
      const ahead = (gx - b.x) * out.nx + (gz - b.z) * out.nz;
      if (ahead > 0) {
        const off = Math.abs((b.x - tx) * ux + (b.z - tz) * uz);
        const back = clamp(0.7 * off - 0.5 * roomW, 0, 4) * clamp(ahead / 3, 0, 1);
        tx -= out.nx * back;
        tz -= out.nz * back;
      }
      // Past the gate's face without passing it: back round to its front first.
      const front = -ahead;
      if ((front > -0.25 && Math.abs((b.x - gx) * ux + (b.z - gz) * uz) > this.hw[i]! - this.r * 0.5) || (this.backPast && (front > 0.5 || (front > -this.r - 1 && Math.abs(b.y + this.h * 0.5 - gy) > this.hh[i]!)))) {
        tx = gx - out.nx * APPROACH;
        tz = gz - out.nz * APPROACH;
        ty = gy;
        out.back = true;
      }
      if (hasNext) {
        out.ax = this.gx[j]!;
        out.ay = this.gy[j]!;
        out.az = this.gz[j]!;
      } else {
        out.ax = gx + out.nx * 20;
        out.ay = gy;
        out.az = gz + out.nz * 20;
      }
      out.speed = this.cruise;
    } else if (kind === GATE_FLEE) {
      // Away from the pursuer, level, as far again as is wanted.
      let dx = b.x - gx, dz = b.z - gz;
      const l = Math.sqrt(dx * dx + dz * dz) || 1;
      dx /= l;
      dz /= l;
      tx = b.x + dx * this.radius[i]!;
      tz = b.z + dz * this.radius[i]!;
      ty = b.y + this.h * 0.5;
      out.flee = true;
      out.fx = gx;
      out.fy = gy;
      out.fz = gz;
      out.ax = tx;
      out.ay = ty;
      out.az = tz;
      out.speed = this.cruise;
    } else {
      out.ax = tx;
      out.ay = ty;
      out.az = tz;
      out.speed = kind === GATE_CATCH || kind === GATE_NEAR ? this.cruise : 0;
    }
    out.tx = tx;
    out.ty = ty;
    out.tz = tz;
    out.dist = Math.sqrt(sq(tx - b.x) + sq(tz - b.z));
    return out;
  }

  /**
   * Whether a move from (x0, y0, z0) to `b` (feet) passed or reached gate `i`, `t` seconds on: through a pass gate's
   * opening from its front, or arrived at a stop, a landing or a catch. A flight is never passed.
   */
  passed(i: number, x0: number, y0: number, z0: number, b: Moving, t: number): boolean {
    if (i >= this.n) return false;
    const kind = this.kind[i]!;
    const gx = this.gx[i]! + this.vx[i]! * t, gy = this.gy[i]! + this.vy[i]! * t, gz = this.gz[i]! + this.vz[i]! * t;
    const mid = this.h * 0.5;
    if (kind === GATE_PASS) {
      const nx = this.nx[i]!, nz = this.nz[i]!;
      const d0 = (x0 - gx) * nx + (z0 - gz) * nz, d1 = (b.x - gx) * nx + (b.z - gz) * nz;
      if (!(d0 < 0 && d1 >= 0)) return false;
      const f = d0 / (d0 - d1);
      const x = x0 + (b.x - x0) * f, y = y0 + (b.y - y0) * f + mid, z = z0 + (b.z - z0) * f;
      const side = (x - gx) * -nz + (z - gz) * nx;
      return Math.abs(side) <= this.hw[i]! && Math.abs(y - gy) <= this.hh[i]!;
    }
    if (kind === GATE_FLEE) return false;
    if (kind === GATE_NEAR) return Math.sqrt(sq(b.x - gx) + sq(b.y + mid - gy) + sq(b.z - gz)) <= this.radius[i]!;
    const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    const r = this.radius[i]!;
    if (kind === GATE_CATCH) return Math.sqrt(sq(b.x - gx) + sq(b.y + mid - gy) + sq(b.z - gz)) <= r;
    if (kind === GATE_LAND) return Math.sqrt(sq(b.x - gx) + sq(b.z - gz)) <= r && Math.abs(b.y - gy) <= 0.3 && speed <= STILL;
    return Math.sqrt(sq(b.x - gx) + sq(b.y + mid - gy) + sq(b.z - gz)) <= r && speed <= STILL;
  }

  /**
   * Seconds left from `b` making for gate `i`, `t` seconds on, as far as the gate after it: the way at cruise, a climb at
   * the craft's climb or a descent at its descent where that is longer, and the time to swing the velocity onto the way wanted.
   */
  toGo(w: CollisionWorld, i: number, b: Moving, t: number, aim: Aim): number {
    if (i >= this.n) return 0;
    if (this.fasts) return this.toGoFast(w, i, b, t, aim);
    this.aim(i, b, t, aim);
    const kind = aim.kind, mid = b.y + this.h * 0.5;
    if (kind === GATE_FLEE) {
      const r = this.radius[i]!;
      const dx = b.x - aim.fx, dy = mid - aim.fy, dz = b.z - aim.fz, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      let left = Math.max(0, r - d) / this.cruise;
      // Out of its sight is worth a share of the distance still wanted.
      if (castWorld(w, aim.fx, aim.fy, aim.fz, -dx / d, -dy / d, -dz / d, d, true) !== 0) left -= SIGHT_WORTH;
      // Its velocity away from the pursuer, less the cruise, is the time it will take to open the gap.
      const away = (b.vx * dx + b.vz * dz) / d;
      return left + Math.max(0, this.cruise - away) / this.accel;
    }
    const dx = aim.tx - b.x, dz = aim.tz - b.z;
    let way = Math.sqrt(dx * dx + sq(aim.ty - mid) + dz * dz);
    // On through every gate after, from middle to middle: the same for a look that passed this gate and one that did not.
    if (kind === GATE_PASS && !aim.last) way += Math.sqrt(sq(aim.ax - aim.tx) + sq(aim.ay - aim.ty) + sq(aim.az - aim.tz)) + this.after(i + 1);
    const rise = aim.ty - mid;
    let left = Math.max(way / this.cruise, rise > 0 ? rise / this.climb : -rise / this.descent);
    // The velocity wanted here: along the way at the pace it should have, braking in time for a stop.
    const level = Math.sqrt(dx * dx + dz * dz);
    let pace = aim.speed;
    if (kind === GATE_STOP || kind === GATE_LAND) pace = Math.min(this.cruise, Math.sqrt(2 * this.accel * 0.5 * level));
    else if (kind === GATE_CATCH || kind === GATE_NEAR) pace = this.cruise;
    const ux = level > 1e-6 ? dx / level : aim.nx, uz = level > 1e-6 ? dz / level : aim.nz;
    left += Math.sqrt(sq(b.vx - ux * pace) + sq(b.vz - uz * pace)) / this.accel;
    if (kind === GATE_LAND && level < this.radius[i]!) left += Math.abs(b.vy) / this.accel;
    return left;
  }

  /**
   * `toGo` for a craft that goes faster than its cruise: each leg at the speed it can reach in it and still slow for the
   * gate at its end, the speed it has along the way kept; the velocity off the way, and any short of cruise, to swing on.
   */
  private toGoFast(w: CollisionWorld, i: number, b: Moving, t: number, aim: Aim): number {
    this.aim(i, b, t, aim);
    this.paces();
    const kind = aim.kind, mid = b.y + this.h * 0.5, c = this.cruise;
    if (kind === GATE_FLEE) {
      const r = this.radius[i]!;
      const dx = b.x - aim.fx, dy = mid - aim.fy, dz = b.z - aim.fz, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const away = (b.vx * dx + b.vz * dz) / d;
      let left = r > d ? this.leg(r - d, away, this.fast) : 0;
      if (castWorld(w, aim.fx, aim.fy, aim.fz, -dx / d, -dy / d, -dz / d, d, true) !== 0) left -= SIGHT_WORTH;
      return left + Math.max(0, c - away) / this.accel;
    }
    const dx = aim.tx - b.x, dz = aim.tz - b.z, rise = aim.ty - mid;
    const level = Math.sqrt(dx * dx + dz * dz), way = Math.sqrt(level * level + rise * rise);
    const ux = level > 1e-6 ? dx / level : aim.nx, uz = level > 1e-6 ? dz / level : aim.nz;
    const along = b.vx * ux + b.vz * uz, side = -b.vx * uz + b.vz * ux;
    const here = this.pace[i]!;
    let time = this.leg(way, along, here);
    if (kind === GATE_PASS && !aim.last) time += this.leg(Math.sqrt(sq(aim.ax - aim.tx) + sq(aim.ay - aim.ty) + sq(aim.az - aim.tz)), here, this.pace[i + 1]!) + this.restTime[i + 1]!;
    let left = Math.max(time, rise > 0 ? rise / this.climb : -rise / this.descent);
    // Slower than it should be: up to cruise, or to the pace that stops in time.
    const want = kind === GATE_STOP || kind === GATE_LAND ? Math.min(c, Math.sqrt(2 * this.accel * 0.5 * level)) : c;
    const under = Math.max(0, want - along);
    left += Math.sqrt(side * side + under * under) / this.accel;
    if (kind === GATE_LAND && level < this.radius[i]!) left += Math.abs(b.vy) / this.accel;
    return left;
  }
}

/** Of the leg out of a pass gate, the share a fast craft's turn through it may take. */
const TURN_ROOM = 0.5;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
