// The fields a body meets in one step, and the rule it meets them by. Server and client move bodies by these same lines,
// so only exactly rounded arithmetic and Math.sqrt here.
//
// The rule has no state. A body that does not pass a shell may not go from outside it to inside it (FIELD_BAR_IN), or
// from inside to outside (FIELD_BAR_OUT). A body already across is free, so one inside a shell as it rose may leave and
// not come back. Its distance is from the shell's middle to the nearest point of its capsule's axis.
//
// The steps reach this code only through a set's methods: a step whose world has no set (CollisionWorld.fields) never
// loads it, which keeps it out of the page's first frame until a session is told of a field.

import type { Registry } from "../content/registry.ts";
import { Body } from "./character.ts";
import { FIELD_BAR_IN, FIELD_BAR_OUT } from "./field-flags.ts";
import type { VehicleDefinition } from "./vehicle.ts";
import { vehicleStep } from "./vehicle-state.ts";

/**
 * Metres of give at a shell. A step is barred that would end nearer than R + r - FIELD_SKIN, and a body counts as outside
 * from R + r - 2 FIELD_SKIN, so one left in the band and rounded to float32 is still out.
 */
export const FIELD_SKIN = 0.01;
const OUT = 2 * FIELD_SKIN;

/** Where the last push left the body, and the unit way it was pushed. */
export const fieldOut = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, vx: 0, vy: 0, vz: 0 };

/** Where vehicles began their step, seven numbers each: place, then quaternion; a tractor's, then its trailer's. */
const began = new Float64Array(14);
/** A tractor and its trailer as they began a step, to hold the pair. */
const held2: [Body, Body] = [new Body(), new Body()];
const way0 = [0, 0, 1], way1 = [0, 0, 1];

/** The fields near a point that a pass does not pass, nearest shell first, each radius worked out for one tick. */
export class FieldSet {
  static readonly MOST = 8;
  n = 0;
  readonly id = new Int32Array(FieldSet.MOST);
  readonly x = new Float64Array(FieldSet.MOST);
  readonly y = new Float64Array(FieldSet.MOST);
  readonly z = new Float64Array(FieldSet.MOST);
  readonly r = new Float64Array(FieldSet.MOST);
  /** The radius the tick before: a growing shell carries a body on it, and swallows none. */
  readonly rWas = new Float64Array(FieldSet.MOST);
  readonly flags = new Uint8Array(FieldSet.MOST);
  /** Metres from the point to the shell: below 0 inside. */
  readonly gap = new Float64Array(FieldSet.MOST);
  /** fieldOut, where the steps read it. */
  readonly out = fieldOut;

  /** Makes this a copy of `from`, and returns it. */
  copy(from: FieldSet): this {
    this.n = from.n;
    this.id.set(from.id);
    this.x.set(from.x);
    this.y.set(from.y);
    this.z.set(from.z);
    this.r.set(from.r);
    this.rWas.set(from.rWas);
    this.flags.set(from.flags);
    this.gap.set(from.gap);
    return this;
  }

  /**
   * A substep from (x0, y0, z0) to (x1, y1, z1) of a capsule of radius r and height h, held to the shells that bar it: one
   * that would cross is set back on the shell, along the line from its middle. True where any moved it, with the place in
   * fieldOut and the way of the last push. With `level` (a body on foot's slope cosine), a shell too steep to stand on
   * sets it back level.
   */
  push(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, h: number, level = 0): boolean {
    let moved = false;
    let x = x1, y = y1, z = z1;
    for (let k = 0; k < this.n; k++) {
      if ((this.flags[k]! & (FIELD_BAR_IN | FIELD_BAR_OUT)) === 0) continue;
      const cx = this.x[k]!, cy = this.y[k]!, cz = this.z[k]!;
      const a2 = axisGap2(cx, cy, cz, x0, y0, z0, r, h);
      const b2 = axisGap2(cx, cy, cz, x, y, z, r, h);
      const ay = axisY;
      const target = held(this, k, a2, b2, r);
      if (target < 0) continue;
      const d1 = Math.sqrt(b2);
      // The way from the middle to the axis's nearest point; at the very middle, the way the step came from, else up.
      let ux = x - cx, uy = ay - cy, uz = z - cz;
      let l = d1;
      if (!(l > 1e-9)) {
        ux = x0 - cx;
        uy = y0 + r - cy;
        uz = z0 - cz;
        l = Math.sqrt(ux * ux + uy * uy + uz * uz);
        if (!(l > 1e-9)) {
          ux = uz = 0;
          uy = l = 1;
        }
      }
      const side = ux * ux + uz * uz;
      if (level > 0 && uy < level * l && side > 1e-12 && target * target > uy * uy) {
        // A body on foot meets a shell too steep to stand on as a wall: it is set back level, at the height it walks.
        const k2 = Math.sqrt((target * target - uy * uy) / side) - 1;
        x += ux * k2;
        z += uz * k2;
        const out = (target > d1 ? 1 : -1) / Math.sqrt(side);
        fieldOut.nx = ux * out;
        fieldOut.ny = 0;
        fieldOut.nz = uz * out;
      } else {
        const s2 = (target - d1) / l;
        x += ux * s2;
        y += uy * s2;
        z += uz * s2;
        const out = target > d1 ? 1 / l : -1 / l;
        fieldOut.nx = ux * out;
        fieldOut.ny = uy * out;
        fieldOut.nz = uz * out;
      }
      moved = true;
    }
    fieldOut.x = x;
    fieldOut.y = y;
    fieldOut.z = z;
    return moved;
  }

  /** Whether a substep from (x0, y0, z0) to (x1, y1, z1) crosses a shell that bars the capsule: the step is not taken. */
  bars(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, h: number): boolean {
    for (let k = 0; k < this.n; k++) {
      if ((this.flags[k]! & (FIELD_BAR_IN | FIELD_BAR_OUT)) === 0) continue;
      const cx = this.x[k]!, cy = this.y[k]!, cz = this.z[k]!;
      if (held(this, k, axisGap2(cx, cy, cz, x0, y0, z0, r, h), axisGap2(cx, cy, cz, x1, y1, z1, r, h), r) >= 0) return true;
    }
    return false;
  }

  /** Whether a body standing at (x, y, z) may be there at all: false inside a shell that bars its way in, for a place set from outside. */
  outside(x: number, y: number, z: number, r: number, h: number): boolean {
    for (let k = 0; k < this.n; k++) {
      if (!barsIn(this, k)) continue;
      const bar = this.r[k]! + r - FIELD_SKIN;
      if (axisGap2(this.x[k]!, this.y[k]!, this.z[k]!, x, y, z, r, h) < bar * bar) return false;
    }
    return true;
  }

  /** Whether a place set for a body that stood at (x0, y0, z0) puts it across a shell that bars it: a move outside its step. */
  across(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, h: number): boolean {
    for (let k = 0; k < this.n; k++) {
      const cx = this.x[k]!, cy = this.y[k]!, cz = this.z[k]!;
      if (held(this, k, axisGap2(cx, cy, cz, x0, y0, z0, r, h), axisGap2(cx, cy, cz, x1, y1, z1, r, h), r) >= 0) return true;
    }
    return false;
  }

  /**
   * The height a body's feet rest at on a shell's cap below (x, y, z), no lower than `lowest`, where the cap is level enough
   * (its up part at least `slope`) and the body is outside it; NaN for none.
   */
  rests(x: number, y: number, z: number, r: number, h: number, lowest: number, slope: number): number {
    let best = NaN;
    for (let k = 0; k < this.n; k++) {
      if (!barsIn(this, k)) continue;
      const cx = this.x[k]!, cy = this.y[k]!, cz = this.z[k]!, R = this.r[k]!;
      const reach = R + r;
      const out = reach - OUT;
      if (axisGap2(cx, cy, cz, x, y, z, r, h) < out * out) continue;
      const dx = x - cx, dz = z - cz;
      const q = reach * reach - dx * dx - dz * dz;
      if (!(q > 0)) continue;
      const up = Math.sqrt(q);
      if (up < slope * reach) continue;
      const feet = cy + up - r;
      if (feet > y + FIELD_SKIN || feet < lowest) continue;
      if (!(feet <= best)) best = feet;
    }
    return best;
  }

  /** Drops the part of a velocity going into the shell fieldOut was last pushed off, into fieldOut's velocity. */
  slide(vx: number, vy: number, vz: number): void {
    const into = vx * fieldOut.nx + vy * fieldOut.ny + vz * fieldOut.nz;
    if (into < 0) {
      vx -= fieldOut.nx * into;
      vy -= fieldOut.ny * into;
      vz -= fieldOut.nz * into;
    }
    fieldOut.vx = vx;
    fieldOut.vy = vy;
    fieldOut.vz = vz;
  }

  /**
   * A hull, a capsule of radius r along a0-b0 before its step and a1-b1 after, held to the shells that bar it: one it would
   * cross moves it back on the shell, along the line from the shell's middle. True where any moved it, with the move in
   * fieldOut's x, y, z and the way of the last push in its nx, ny, nz.
   */
  hullPush(a0x: number, a0y: number, a0z: number, b0x: number, b0y: number, b0z: number, a1x: number, a1y: number, a1z: number, b1x: number, b1y: number, b1z: number, r: number): boolean {
    let mx = 0, my = 0, mz = 0, moved = false;
    for (let k = 0; k < this.n; k++) {
      if ((this.flags[k]! & (FIELD_BAR_IN | FIELD_BAR_OUT)) === 0) continue;
      const cx = this.x[k]!, cy = this.y[k]!, cz = this.z[k]!;
      const a2 = segGap2(cx, cy, cz, a0x, a0y, a0z, b0x, b0y, b0z);
      const b2 = segGap2(cx, cy, cz, a1x + mx, a1y + my, a1z + mz, b1x + mx, b1y + my, b1z + mz);
      const target = held(this, k, a2, b2, r);
      if (target < 0) continue;
      const d1 = Math.sqrt(b2);
      let ux = segAt[0]! - cx, uy = segAt[1]! - cy, uz = segAt[2]! - cz, l = d1;
      if (!(l > 1e-9)) {
        ux = (a0x + b0x) * 0.5 - cx;
        uy = (a0y + b0y) * 0.5 - cy;
        uz = (a0z + b0z) * 0.5 - cz;
        l = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
      }
      const s = (target - d1) / l;
      mx += ux * s;
      my += uy * s;
      mz += uz * s;
      const out = target > d1 ? 1 / l : -1 / l;
      fieldOut.nx = ux * out;
      fieldOut.ny = uy * out;
      fieldOut.nz = uz * out;
      moved = true;
    }
    fieldOut.x = mx;
    fieldOut.y = my;
    fieldOut.z = mz;
    return moved;
  }

  /** Whether a hull moved from a0-b0 to a1-b1 crosses a shell that bars it. */
  hullBars(a0x: number, a0y: number, a0z: number, b0x: number, b0y: number, b0z: number, a1x: number, a1y: number, a1z: number, b1x: number, b1y: number, b1z: number, r: number): boolean {
    for (let k = 0; k < this.n; k++) {
      if ((this.flags[k]! & (FIELD_BAR_IN | FIELD_BAR_OUT)) === 0) continue;
      const cx = this.x[k]!, cy = this.y[k]!, cz = this.z[k]!;
      if (held(this, k, segGap2(cx, cy, cz, a0x, a0y, a0z, b0x, b0y, b0z), segGap2(cx, cy, cz, a1x, a1y, a1z, b1x, b1y, b1z), r) >= 0) return true;
    }
    return false;
  }

  /**
   * A body set down straddling a shell that bars it (a ragdoll getting up against it) is set back wholly outside, as a
   * step's push sets it, so it counts as outside; one deeper in than its radius is left inside. True where it moved, with
   * the place in fieldOut.
   */
  setOut(x: number, y: number, z: number, r: number, h: number): boolean {
    let moved = false;
    for (let k = 0; k < this.n; k++) {
      if (!barsIn(this, k)) continue;
      const cx = this.x[k]!, cy = this.y[k]!, cz = this.z[k]!, R = this.r[k]!;
      const d2 = axisGap2(cx, cy, cz, x, y, z, r, h);
      const out = R + r, deep = R - r;
      if (d2 >= out * out || (deep > 0 && d2 < deep * deep)) continue;
      const d = Math.sqrt(d2);
      let ux = x - cx, uy = axisY - cy, uz = z - cz;
      const l = d > 1e-9 ? d : 1;
      if (!(d > 1e-9)) [ux, uy, uz] = [0, 1, 0];
      const s = (out - d) / l;
      x += ux * s;
      y += uy * s;
      z += uz * s;
      moved = true;
    }
    fieldOut.x = x;
    fieldOut.y = y;
    fieldOut.z = z;
    return moved;
  }

  /** Keeps where vehicle `b` begins its step, as slot `k` (0, or 1 for a trailer), for `vehicle` to hold it from. */
  begin(b: Body, k = 0): void {
    const o = k * 7;
    began[o] = b.x;
    began[o + 1] = b.y;
    began[o + 2] = b.z;
    began[o + 3] = b.vehicleQx;
    began[o + 4] = b.vehicleQy;
    began[o + 5] = b.vehicleQz;
    began[o + 6] = b.vehicleQw;
  }

  /**
   * A vehicle meets a shell it may not cross as a capsule along its length, as wide as its half width: set back on the
   * shell, losing its speed into it. True where it was held, at the shell or where it began (slot `k` of `begin`).
   */
  vehicle(b: Body, def: VehicleDefinition, k = 0): boolean {
    const o = k * 7, x0 = began[o]!, y0 = began[o + 1]!, z0 = began[o + 2]!;
    const { r, half } = hullShape(def);
    ahead(began[o + 3]!, began[o + 4]!, began[o + 5]!, began[o + 6]!, way0);
    ahead(b.vehicleQx, b.vehicleQy, b.vehicleQz, b.vehicleQw, way1);
    const [f0x, f0y, f0z, f1x, f1y, f1z] = [way0[0]! * half, way0[1]! * half, way0[2]! * half, way1[0]! * half, way1[1]! * half, way1[2]! * half];
    if (!this.hullBars(x0 - f0x, y0 - f0y, z0 - f0z, x0 + f0x, y0 + f0y, z0 + f0z, b.x - f1x, b.y - f1y, b.z - f1z, b.x + f1x, b.y + f1y, b.z + f1z, r)) return false;
    this.hullPush(x0 - f0x, y0 - f0y, z0 - f0z, x0 + f0x, y0 + f0y, z0 + f0z, b.x - f1x, b.y - f1y, b.z - f1z, b.x + f1x, b.y + f1y, b.z + f1z, r);
    const [mx, my, mz] = [fieldOut.x, fieldOut.y, fieldOut.z];
    const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    const [nx, ny, nz] = [b.x + mx, b.y + my, b.z + mz];
    if (this.hullBars(x0 - f0x, y0 - f0y, z0 - f0z, x0 + f0x, y0 + f0y, z0 + f0z, nx - f1x, ny - f1y, nz - f1z, nx + f1x, ny + f1y, nz + f1z, r)) {
      [b.x, b.y, b.z] = [x0, y0, z0];
      b.vx = b.vy = b.vz = 0;
    } else {
      this.slide(b.vx, b.vy, b.vz);
      b.x = Math.fround(nx);
      b.y = Math.fround(ny);
      b.z = Math.fround(nz);
      b.vx = Math.fround(fieldOut.vx);
      b.vy = Math.fround(fieldOut.vy);
      b.vz = Math.fround(fieldOut.vz);
    }
    const lost = speed - Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    vehicleStep.blocked = "field";
    if (lost > vehicleStep.impactSpeed) vehicleStep.impactSpeed = lost;
    return true;
  }

  /** Keeps a tractor and its trailer as they begin a step, for `pair`. */
  beginPair(b: Body, trailer: Body): void {
    this.begin(b, 0);
    this.begin(trailer, 1);
    held2[0].copy(b);
    held2[1].copy(trailer);
  }

  /** The pair is held as one: a trailer that may not go on holds its tractor where both began. */
  pair(b: Body, def: VehicleDefinition, trailer: Body, trailerDef: VehicleDefinition): void {
    this.vehicle(b, def, 0);
    if (!this.vehicle(trailer, trailerDef, 1)) return;
    b.copy(held2[0]);
    trailer.copy(held2[1]);
    b.vx = b.vy = b.vz = trailer.vx = trailer.vy = trailer.vz = 0;
    vehicleStep.blocked = "field";
  }
}

/** The square of the metres from (cx, cy, cz) to the axis of a capsule with feet at (x, y, z), radius r, height h; its nearest point's height in axisY. */
function axisGap2(cx: number, cy: number, cz: number, x: number, y: number, z: number, r: number, h: number): number {
  const lo = y + r;
  const hi = h > r + r ? y + h - r : lo;
  const ty = cy < lo ? lo : cy > hi ? hi : cy;
  axisY = ty;
  const dx = x - cx, dy = ty - cy, dz = z - cz;
  return dx * dx + dy * dy + dz * dz;
}
let axisY = 0;

/**
 * Where row k of the set holds a capsule going from squared distance a2 to b2 of its middle: R + r for one barred going
 * in, R - r for one barred going out, or -1 where it may go. Squares, so a step that meets nothing takes no root.
 */
function held(set: FieldSet, k: number, a2: number, b2: number, r: number): number {
  const flags = set.flags[k]!, R = set.r[k]!, was = set.rWas[k]!;
  if ((flags & FIELD_BAR_IN) !== 0) {
    const out = (was < R ? was : R) + r - OUT, bar = R + r - FIELD_SKIN;
    if ((out <= 0 || a2 >= out * out) && b2 < bar * bar) return R + r;
  }
  if ((flags & FIELD_BAR_OUT) !== 0 && R > r) {
    const inside = (was > R ? was : R) - r + OUT, bar = R - r + FIELD_SKIN;
    if (a2 <= inside * inside && b2 > bar * bar) return R - r;
  }
  return -1;
}

/** Whether row k of the set bars a body going from outside its shell to inside, or from inside to out. */
const barsIn = (set: FieldSet, k: number): boolean => (set.flags[k]! & FIELD_BAR_IN) !== 0;

/** The square of the metres from (cx, cy, cz) to the segment a-b; its nearest point in segAt. */
function segGap2(cx: number, cy: number, cz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const l2 = ux * ux + uy * uy + uz * uz;
  let s = l2 > 0 ? ((cx - ax) * ux + (cy - ay) * uy + (cz - az) * uz) / l2 : 0;
  s = s < 0 ? 0 : s > 1 ? 1 : s;
  segAt[0] = ax + ux * s;
  segAt[1] = ay + uy * s;
  segAt[2] = az + uz * s;
  const dx = segAt[0] - cx, dy = segAt[1] - cy, dz = segAt[2] - cz;
  return dx * dx + dy * dy + dz * dz;
}
const segAt = [0, 0, 0];

/** The metres from a vehicle's middle its hull reaches: what the shells it meets are gathered within. */
export function hullReach(def: VehicleDefinition): number {
  const spec = def.spec as { halfWidth?: number; halfLength?: number; height?: number };
  return Math.max(spec.halfWidth ?? 1, spec.halfLength ?? 1, (spec.height ?? 2) * 0.5);
}

/** The hull's capsule: its radius, and the half length of its line along the vehicle's way. */
export function hullShape(def: VehicleDefinition): { r: number; half: number } {
  const spec = def.spec as { halfWidth?: number; halfLength?: number };
  const r = spec.halfWidth ?? 1, l = spec.halfLength ?? 1;
  return { r, half: l > r ? l - r : 0 };
}

/** The unit way a vehicle's quaternion points its length. */
function ahead(qx: number, qy: number, qz: number, qw: number, out: number[]): void {
  out[0] = 2 * (qx * qz + qw * qy);
  out[1] = 2 * (qy * qz - qw * qx);
  out[2] = 1 - 2 * (qx * qx + qy * qy);
}

const reaches = new WeakMap<Registry, Float32Array>();
/**
 * The metres about a body of `kind` its step gathers shells within, as its own radius: a vehicle's hull, and a tractor's
 * the longest trailer it may tow besides. Server and client ask the same.
 */
export function fieldRadiusOf(reg: Registry, kind: number): number {
  let r = reaches.get(reg);
  if (!r) {
    let trailer = 0;
    for (const def of reg.vehicle) if (def && (def.spec as { kingpin?: unknown }).kingpin) trailer = Math.max(trailer, 2 * hullReach(def) + 2);
    r = Float32Array.from(reg.bodyRadius, (radius, k) => {
      const def = reg.vehicle[k];
      if (!def) return radius;
      return Math.max(radius, hullReach(def) + ((def.spec as { fifthWheel?: unknown }).fifthWheel ? trailer : 0));
    });
    reaches.set(reg, r);
  }
  return r[kind]!;
}
