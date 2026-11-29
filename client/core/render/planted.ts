// Feet that stay planted as a body turns where it stands. Each foot keeps its lag: how far it is behind the body's
// facing. While a foot is down every turn of the body adds to its lag, so it stays where it is on the ground; its leg is
// turned to reach the place the pose gives it, turned back by that lag. A step is the lag easing to nothing with the foot
// lifted. A body that has not turned has no lag and is posed as it would be without. Drawn only: the server's pose for a
// hit turns as one piece (planning/workstreams/planted-feet.md).

import { TICK_RATE } from "../../../shared/coords.ts";
import { quatAxis, quatMul, quatMulConj, quatRotate } from "../../../shared/math/quat.ts";
import { PI, TAU } from "../../../shared/math/scalar.ts";
import type { Pose } from "../../../shared/anim/clip.ts";
import { toward, twoBone } from "../../../shared/anim/ik.ts";
import type { PlantLeg } from "../../../shared/anim/rigs.ts";
import type { Skeleton, Solved } from "../../../shared/anim/skeleton.ts";

/** Radians of lag past which a foot steps, and the most a foot is left behind: past that it is dragged. */
const STEP_AT = 0.5;
const LAG_MOST = 1.2;
/**
 * Still for SETTLE seconds, turning slower than STILL_RATE radians a second, a foot more than SQUARE behind steps up, and
 * one less is let slide there.
 */
const SETTLE = 1;
const STILL_RATE = 0.1;
const SQUARE = 0.01;
/** A foot its leg falls short of by this share of the leg's length steps. */
const SHORT = 0.01;
/** Metres a planted leg stays short of straight: a survivor's idle stands 1.4 mm short. */
const MARGIN = 0.0004;
/** Seconds a step takes, shorter the faster the body turns, and the shortest. */
const SWING = 0.26;
const SWING_LEAST = 0.13;
/** How high a step lifts the foot, as a share of the leg's length, for a step of a fifth of a turn or more. */
const LIFT = 0.08;
const LIFT_FULL = 0.35;
/** Seconds the feet take to come most of the way back to the gait when the body walks. */
const LET_GO = 0.15;
/** Ticks between draws past which a body starts afresh, as its gait does. */
const GAP = 4;
/** A survivor's hips trail its feet's lag by this share, at most TRAIL_MOST radians, coming there over TRAIL_EASE seconds. */
const TRAIL_SHARE = 0.6;
const TRAIL_MOST = 0.6;
const TRAIL_EASE = 0.12;
/** Below NONE a lag and a trail are nothing; easing to nothing, they end at SNAP. */
const NONE = 1e-4;
const SNAP = 0.01;
/** The most legs a body plants. */
export const PLANT_LEGS = 8;

/** Its feet hold; they go back to the gait as it walks; they are let go at once. */
export const PLANT_HOLD = 0;
export const PLANT_EASE = 1;
export const PLANT_DROP = 2;

/** The legs of one skeleton that may plant, and for each the legs that may not be up while it is. */
export class PlantTable {
  readonly legs: readonly PlantLeg[];
  /** For each leg, a bit for each leg that keeps it down while that one is up: the nearest on its own side and on the other. */
  readonly near: Uint8Array;
  /** The most legs up at once. */
  readonly most: number;

  constructor(skel: Skeleton, legs: readonly PlantLeg[]) {
    this.legs = legs.slice(0, PLANT_LEGS);
    const n = this.legs.length, rest = skel.rest;
    this.near = new Uint8Array(n);
    this.most = Math.max(1, n >> 1);
    for (let i = 0; i < n; i++) {
      const e = this.legs[i]!.end * 3, side = rest[e]! >= 0;
      let same = -1, other = -1, sameAt = Infinity, otherAt = Infinity;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const f = this.legs[j]!.end * 3, dz = Math.abs(rest[f + 2]! - rest[e + 2]!);
        if ((rest[f]! >= 0) === side) { if (dz < sameAt) { sameAt = dz; same = j; } }
        else if (dz < otherAt) { otherAt = dz; other = j; }
      }
      // Two legs on one side, as a test rig has, keep each other down too.
      if (other < 0) other = same;
      if (same >= 0) this.near[i]! |= 1 << same;
      if (other >= 0) this.near[i]! |= 1 << other;
    }
  }
}

const tables = new WeakMap<Skeleton, PlantTable>();

/** The table of `skel`'s planted legs, made once. Null for one that plants none. */
export function plantTable(skel: Skeleton, legs: readonly PlantLeg[]): PlantTable | null {
  if (legs.length < 2) return null;
  let t = tables.get(skel);
  if (!t) tables.set(skel, (t = new PlantTable(skel, legs)));
  return t;
}

const reached = new Float64Array(6);
const spun = new Float64Array(3);
const up = new Float64Array(4), knee = new Float64Array(4), end = new Float64Array(4), turn = new Float64Array(4), q = new Float64Array(4);

/** What a client keeps of one body's planted feet between frames. */
export class Planted {
  /** Radians each foot is behind the facing, + while the body turns to its left. */
  readonly lag = new Float64Array(PLANT_LEGS);
  /** How far through its step a foot in the air is, 0 to 1, or -1 while it is down; the lag it lifted with, and its step's seconds. */
  readonly swing = new Float64Array(PLANT_LEGS).fill(-1);
  readonly from = new Float64Array(PLANT_LEGS);
  readonly length = new Float64Array(PLANT_LEGS);
  /** How far short of its lock each leg last fell, as a share of its length. */
  readonly short = new Float64Array(PLANT_LEGS);
  /** The facing and tick it last turned to; NaN before. */
  yaw = Number.NaN;
  tick = Number.NaN;
  /** The turn as last drawn, radians a second, + to its left, and seconds it has been near still. */
  rate = 0;
  still = 0;
  /** Radians a survivor's hips trail its facing (Gait.trail), eased. */
  trail = 0;

  /** Whether any foot is off its pose's place, or in the air, or the hips trail. */
  get active(): boolean {
    if (this.trail > NONE || this.trail < -NONE) return true;
    for (let i = 0; i < PLANT_LEGS; i++) if (this.swing[i]! >= 0 || this.lag[i]! > NONE || this.lag[i]! < -NONE) return true;
    return false;
  }

  /** Lets every foot go at once. */
  reset(): void {
    this.lag.fill(0);
    this.swing.fill(-1);
    this.short.fill(0);
    this.rate = this.still = this.trail = 0;
  }

  /**
   * Moves on to `yaw` radians at `tick` for the legs of `t`: holding, easing back to the gait or letting go as `mode`
   * says. A body seen afresh starts squared up. Returns whether it is still active.
   */
  turn(t: PlantTable, yaw: number, tick: number, mode: number): boolean {
    const ticks = tick - this.tick, was = this.yaw;
    if (ticks === 0 && yaw === was) return this.active;
    this.yaw = yaw;
    this.tick = tick;
    if (!(ticks > 0 && ticks <= GAP) || mode === PLANT_DROP) {
      this.reset();
      return false;
    }
    const seconds = ticks / TICK_RATE, n = t.legs.length;
    let d = yaw - was;
    d -= Math.floor((d + PI) / TAU) * TAU;
    this.rate = d / seconds;
    if (mode === PLANT_EASE) {
      const k = 1 - seconds / (LET_GO + seconds);
      for (let i = 0; i < n; i++) {
        this.swing[i] = -1;
        this.lag[i] = Math.abs(this.lag[i]! * k) > SNAP ? this.lag[i]! * k : 0;
      }
      this.trail = Math.abs(this.trail * k) > SNAP ? this.trail * k : 0;
      return this.active;
    }
    this.still = Math.abs(this.rate) < STILL_RATE ? this.still + seconds : 0;
    let upNow = 0, sum = 0;
    for (let i = 0; i < n; i++) {
      if (this.swing[i]! >= 0) {
        const s = this.swing[i]! + seconds / this.length[i]!;
        if (s >= 1) {
          this.swing[i] = -1;
          this.lag[i] = 0;
        } else {
          this.swing[i] = s;
          this.lag[i] = this.from[i]! * (1 - s * s * (3 - 2 * s));
          upNow++;
        }
      } else if (this.still >= SETTLE && Math.abs(this.lag[i]!) <= SQUARE) this.lag[i] = 0;
      else {
        const l = this.lag[i]! + d;
        this.lag[i] = l > LAG_MOST ? LAG_MOST : l < -LAG_MOST ? -LAG_MOST : l;
      }
    }
    // The foot most behind steps first, while none near it is up.
    while (upNow < t.most) {
      let pick = -1, most = 0;
      for (let i = 0; i < n; i++) {
        if (this.swing[i]! >= 0) continue;
        const l = Math.abs(this.lag[i]!);
        if (!(l > STEP_AT || this.short[i]! > SHORT && l > NONE || this.still >= SETTLE && l > SQUARE) || l <= most) continue;
        let blocked = false;
        for (let j = 0; j < n; j++) if ((t.near[i]! & (1 << j)) !== 0 && this.swing[j]! >= 0) blocked = true;
        if (!blocked) { pick = i; most = l; }
      }
      if (pick < 0) break;
      this.swing[pick] = 0;
      this.from[pick] = this.lag[pick]!;
      this.length[pick] = Math.max(SWING_LEAST, SWING / (1 + Math.abs(this.rate) / PI));
      upNow++;
    }
    for (let i = 0; i < n; i++) sum += this.lag[i]!;
    let want = (sum / n) * TRAIL_SHARE;
    want = want > TRAIL_MOST ? TRAIL_MOST : want < -TRAIL_MOST ? -TRAIL_MOST : want;
    this.trail += ((want - this.trail) * seconds) / (TRAIL_EASE + seconds);
    if (want === 0 && Math.abs(this.trail) <= SNAP) this.trail = 0;
    return this.active;
  }

  /**
   * Turns the legs of `t` in `pose` so each foot is where its lag puts it, and returns whether it turned any: then the
   * pose is to be solved anew. `solved` holds the pose solved. The feet turn about the upright through (0, 0, `pivotZ`)
   * in model space, where the body stands when it is drawn pushed back from there. Its pose's own legs were carried round
   * its origin by `carried` radians and then moved by (`movedX`, `movedZ`) already: a survivor's hips' trail and the
   * shift that keeps its chest in place (shared/anim/pose.ts trailShift). Nothing is turned for a body that is not active.
   */
  fit(t: PlantTable, skel: Skeleton, pose: Pose, solved: Solved, pivotZ: number, carried = 0, movedX = 0, movedZ = 0): boolean {
    if (!this.active) return false;
    let turned = false;
    const pos = solved.pos, rot = solved.rot;
    for (let i = 0; i < t.legs.length; i++) {
      const leg = t.legs[i]!, r = leg.root * 3, k = leg.knee * 3, e = leg.end * 3;
      const angle = carried - this.lag[i]!;
      this.short[i] = 0;
      if (angle > -NONE && angle < NONE && this.swing[i]! < 0) continue;
      const rx = pos[r]!, ry = pos[r + 1]!, rz = pos[r + 2]!;
      const kx = pos[k]! - rx, ky = pos[k + 1]! - ry, kz = pos[k + 2]! - rz;
      const ex = pos[e]! - pos[k]!, ey = pos[e + 1]! - pos[k + 1]!, ez = pos[e + 2]! - pos[k + 2]!;
      const a = Math.sqrt(kx * kx + ky * ky + kz * kz), b = Math.sqrt(ex * ex + ey * ey + ez * ez);
      // The ankle where the pose has it, with the hips' carry taken back, turned about the pivot by its lag.
      const cb = Math.cos(carried), sb = Math.sin(carried);
      const fx = pos[e]! - movedX, fz = pos[e + 2]! - movedZ;
      const ox = cb * fx + sb * fz, oz = cb * fz - sb * fx - pivotZ;
      const c = Math.cos(-this.lag[i]!), s = Math.sin(-this.lag[i]!);
      const s01 = this.swing[i]!;
      const lift = s01 >= 0 ? LIFT * (a + b) * Math.sin(PI * s01) * Math.min(1, Math.abs(this.from[i]!) / LIFT_FULL) : 0;
      const gx = c * ox + s * oz, gy = pos[e + 1]! + lift, gz = pivotZ + c * oz - s * ox;
      // The knee goes half as far round as the foot.
      const ch = Math.cos(angle / 2), sh = Math.sin(angle / 2);
      const short = twoBone(reached, 0, rx, ry, rz, gx, gy, gz, a, b, ch * kx + sh * kz, ky, ch * kz - sh * kx, MARGIN);
      if (short < 0) continue;
      this.short[i] = short / (a + b);
      // The top of the leg, then the knee carried by it and turned on, then the foot turned by the angle about the upright.
      toward(turn, 0, kx, ky, kz, reached[3]! - rx, reached[4]! - ry, reached[5]! - rz);
      quatMul(up, 0, turn, 0, rot, leg.root * 4);
      quatMul(knee, 0, turn, 0, rot, leg.knee * 4);
      quatRotate(turn, 0, ex, ey, ez, spun, 0);
      toward(q, 0, spun[0]!, spun[1]!, spun[2]!, reached[0]! - reached[3]!, reached[1]! - reached[4]!, reached[2]! - reached[5]!);
      quatMul(knee, 0, q, 0, knee, 0);
      quatAxis(q, 0, 0, 1, 0, angle);
      quatMul(end, 0, q, 0, rot, leg.end * 4);
      const p = skel.parent[leg.root]!;
      if (p >= 0) quatMulConj(pose.rot, leg.root * 4, rot, p * 4, up, 0);
      else for (let j = 0; j < 4; j++) pose.rot[leg.root * 4 + j] = up[j]!;
      quatMulConj(pose.rot, leg.knee * 4, up, 0, knee, 0);
      quatMulConj(pose.rot, leg.end * 4, knee, 0, end, 0);
      turned = true;
    }
    return turned;
  }
}

