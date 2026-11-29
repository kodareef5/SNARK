// What the helicopter's model (shared/flight/heli-model.ts) meets: the world's pieces round it gathered once into a grid
// of their boxes, and each tick the rotor's disc, its other rotors and its hull's boxes tested against those near, and its
// skids set on what is under them. The shapes are read from the definition the real step sweeps (shared/world/vehicle-
// shapes.ts makes them so): the main rotor a disc tilted with the thrust, a rotor turned on its side a ball, the cabin
// with its engine and skids one box and the tail with its fins another, each grown to hold its tilt. Nothing is made
// per tick once a grid is made; a grid is made again when the craft flies out of it or what is built there changes.

import { CHUNK_SIZE } from "../coords.ts";
import type { RotorVehicleDefinition } from "../sim/vehicle.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { partSolid, Solid } from "../world/convex.ts";
import { frame, frameOf } from "../world/frame.ts";
import { Found, type StructureStore } from "../world/structures.ts";
import type { HeliBody, ModelGround, ModelStep } from "./heli-model.ts";

/** A helicopter's shapes in its own frame (x to its side, y up, z forward), from its definition. */
export interface HeliShapes {
  /** The main rotor: centre and radius. */
  discX: number;
  discY: number;
  discZ: number;
  disc: number;
  /** Rotors turned on their side, as balls: x, y, z, radius each. */
  readonly balls: Float64Array;
  /** The hull's boxes: centre x, y, z and half x, y, z each. */
  readonly boxes: Float64Array;
  /** The skids' corners, half across and half along, and where in `boxes` the box round them begins. */
  skidX: number;
  skidZ: number;
  skids: number;
  /** Metres round its mast's foot, level, that hold every part; what a rotor strike adds a radian a second of turn. */
  reach: number;
  span: number;
}

/** A rotor as the real sweep holds it, a 24-sided polygon round its disc, and a margin for what a tick's sweep covers. */
const rotorReach = (r: number): number => r / Math.cos(Math.PI / 24) + ROTOR_SKIN;
export const ROTOR_SKIN = 0.05;

const shapesOf = new WeakMap<RotorVehicleDefinition, HeliShapes>();

/** The shapes of `def`, read once. */
export function heliShapes(def: RotorVehicleDefinition): HeliShapes {
  let s = shapesOf.get(def);
  if (s) return s;
  const p = def.spec;
  const main = def.rotors.reduce((a, r) => (Math.abs(r.axis[1]) * r.radius > Math.abs(a.axis[1]) * a.radius ? r : a), def.rotors[0]!);
  const balls: number[] = [];
  for (const r of def.rotors) if (r !== main) balls.push(r.at[0], r.at[1], r.at[2], rotorReach(r.radius));
  // The cabin, engine, body and skids as one box; the tail's boom and fins as another.
  const box = (parts: readonly { readonly at: readonly number[]; readonly half: readonly number[] }[]): number[] => {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const b of parts) {
      x0 = Math.min(x0, b.at[0]! - b.half[0]!);
      y0 = Math.min(y0, b.at[1]! - b.half[1]!);
      z0 = Math.min(z0, b.at[2]! - b.half[2]!);
      x1 = Math.max(x1, b.at[0]! + b.half[0]!);
      y1 = Math.max(y1, b.at[1]! + b.half[1]!);
      z1 = Math.max(z1, b.at[2]! + b.half[2]!);
    }
    return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2];
  };
  // The cabin, its engine and mast each a box; the skids one box; the tail's boom one and its fins another.
  const parts: number[] = [];
  for (const b of [{ at: [0, (p.clearance + p.height) / 2, 0], half: [p.halfWidth, (p.height - p.clearance) / 2, p.halfLength] }, ...(p.engineBox ? [p.engineBox] : []), ...(p.bodyBoxes ?? [])]) parts.push(...box([b]));
  const skids = parts.length;
  parts.push(...box([-1, 1].map((side) => ({ at: [side * p.skidHalfWidth, 0.1, 0.05], half: [0.075, 0.075, p.skidHalfLength + 0.2] }))));
  const t = p.tail, tip = t.tipRadius ?? t.radius;
  parts.push(...box([{ at: t.from, half: [t.radius, t.radius, t.radius] }, { at: t.to, half: [tip, tip, tip] }]));
  if (t.boxes?.length) parts.push(...box(t.boxes));
  const boxes = parts;
  let reach = Math.hypot(main.at[0], main.at[2]) + main.radius;
  for (let i = 0; i < balls.length; i += 4) reach = Math.max(reach, Math.hypot(balls[i]!, balls[i + 2]!) + balls[i + 3]!);
  for (let i = 0; i < boxes.length; i += 6) reach = Math.max(reach, Math.hypot(Math.abs(boxes[i]!) + boxes[i + 3]!, Math.abs(boxes[i + 2]!) + boxes[i + 5]!));
  s = {
    discX: main.at[0], discY: main.at[1], discZ: main.at[2], disc: rotorReach(main.radius),
    balls: new Float64Array(balls), boxes: new Float64Array(boxes),
    skidX: p.skidHalfWidth, skidZ: p.skidHalfLength, skids,
    reach, span: Math.max(6, ...def.rotors.map((r) => r.radius + Math.hypot(r.at[0], r.at[1], r.at[2]))),
  };
  shapesOf.set(def, s);
  return s;
}

/** Floats a gathered box keeps: centre x, y, z, its x way (cos, sin), half x, y, z, level radius. */
const B = 9;
/** Metres a grid cell is, and cells a side. */
const CELL = 8;
const SIDE = 20;
const HALF = (CELL * SIDE) / 2;
/** Most boxes and most entries of the cells' lists. */
const MOST = 6000;
const ENTRIES = 40000;
/** Metres under and over the craft a grid holds what is built, and how far inside that band the craft must stay. */
const BAND_DOWN = 24;
const BAND_UP = 30;
const BAND_KEEP = 12;
/** Steps between looks at whether what is built in the grid changed. */
const RECHECK = 240;

const found = new Found(256);
/** The least speed a touch of the terrain is priced at. */
const GRAZE_UP = 0.6;
const hullSolid = new Solid();

/** The world round one helicopter's look-ahead, as boxes in a grid, and the tests of its shapes against them. */
export class HeliNear implements ModelGround {
  readonly shapes: HeliShapes;
  private world: CollisionWorld | null = null;
  private x0 = 0;
  private y0 = 0;
  private z0 = 0;
  private count = 0;
  private readonly box = new Float64Array(MOST * B);
  private readonly head = new Int32Array(SIDE * SIDE);
  private readonly top = new Float64Array(SIDE * SIDE);
  private readonly next = new Int32Array(ENTRIES);
  private readonly of = new Int32Array(ENTRIES);
  private entries = 0;
  /** The versions of the chunks the grid lies on, added, when it was made; steps since that was looked at. */
  private stamp = 0;
  private since = 0;
  /** Grids made, for counts. */
  made = 0;
  /** The hull's boxes where they are this step: middle x, y, z and half side, up, forward. */
  private readonly hull: Float64Array;

  constructor(shapes: HeliShapes) {
    this.shapes = shapes;
    this.hull = new Float64Array(shapes.boxes.length);
  }

  /** Makes the grid round (x, z) again where it does not hold the craft there, or what is built in it changed. */
  ensure(w: CollisionWorld, x: number, y: number, z: number, vx: number, vz: number): void {
    const r = this.shapes.reach + 2;
    if (w === this.world && x - r > this.x0 && z - r > this.z0 && x + r < this.x0 + 2 * HALF && z + r < this.z0 + 2 * HALF && y > this.y0 - BAND_DOWN + BAND_KEEP && y < this.y0 + BAND_UP - BAND_KEEP) {
      if (++this.since < RECHECK) return;
      this.since = 0;
      if (this.versions(w) === this.stamp) return;
    }
    // Centred a little ahead, where the looks will go.
    this.build(w, x + vx * 0.6 - HALF, y, z + vz * 0.6 - HALF);
  }

  private versions(w: CollisionWorld): number {
    let v = 0;
    for (let k = 0; k < 2; k++) {
      const store = k === 0 ? w.structs : w.nodes;
      if (!store) continue;
      const cx0 = Math.max(0, Math.floor(this.x0 / CHUNK_SIZE)), cx1 = Math.min(store.dims.chunksX - 1, Math.floor((this.x0 + 2 * HALF) / CHUNK_SIZE));
      const cz0 = Math.max(0, Math.floor(this.z0 / CHUNK_SIZE)), cz1 = Math.min(store.dims.chunksZ - 1, Math.floor((this.z0 + 2 * HALF) / CHUNK_SIZE));
      for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) v += store.chunks[cz * store.dims.chunksX + cx]?.version ?? 0;
    }
    return v;
  }

  private build(w: CollisionWorld, x0: number, y0: number, z0: number): void {
    this.world = w;
    this.x0 = x0;
    this.y0 = y0;
    this.z0 = z0;
    this.count = this.entries = 0;
    this.head.fill(-1);
    this.top.fill(-Infinity);
    this.made++;
    this.since = 0;
    this.stamp = this.versions(w);
    this.gather(w.structs);
    if (w.nodes) this.gather(w.nodes);
    HeliNear.builds++;
  }

  /** Grids made by every helicopter's model: for counts beside the look's steps. */
  static builds = 0;

  private gather(store: StructureStore): void {
    const n = store.query(this.x0, this.z0, this.x0 + 2 * HALF, this.z0 + 2 * HALF, found, this.y0 - BAND_DOWN, this.y0 + BAND_UP);
    const parts = store.parts, boxes = parts.box, hulls = parts.hulls;
    for (let i = 0; i < n; i++) {
      const ref = found.refs[i]!, t = store.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff, kind = t.kind[slot]!;
      if (store.isSoft(kind)) continue;
      const sx = t.x[slot]!, sy = t.y[slot]!, sz = t.z[slot]!, yaw = t.yaw[slot]!, tw = t.twAt(slot);
      frameOf(yaw, tw);
      const c = frame.cos, s = frame.sin, wide = frame.stretch;
      for (let p = parts.start[kind]! * 6, end = parts.start[kind + 1]! * 6; p < end; p += 6) {
        const lx = boxes[p]! * wide, lz = boxes[p + 2]! * wide;
        this.add(sx + c * lx + s * lz, sy + boxes[p + 1]!, sz - s * lx + c * lz, c, s, boxes[p + 3]! * wide, boxes[p + 4]!, boxes[p + 5]! * wide);
      }
      if (hulls) {
        // A convex part as the level box round its corners: a ramp's or a roof's slope is a step to the model.
        for (let h = hulls.start[kind]!, end = hulls.start[kind + 1]!; h < end; h++) {
          partSolid(hulls, h, yaw, tw, sx, sy, sz, hullSolid);
          let ax = Infinity, ay = Infinity, az = Infinity, bx = -Infinity, by = -Infinity, bz = -Infinity;
          for (let k = 0; k < hullSolid.corners * 3; k += 3) {
            const px = hullSolid.at[k]!, py = hullSolid.at[k + 1]!, pz = hullSolid.at[k + 2]!;
            if (px < ax) ax = px;
            if (px > bx) bx = px;
            if (py < ay) ay = py;
            if (py > by) by = py;
            if (pz < az) az = pz;
            if (pz > bz) bz = pz;
          }
          if (ax <= bx) this.add((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, 1, 0, (bx - ax) / 2, (by - ay) / 2, (bz - az) / 2);
        }
      }
    }
  }

  /** Keeps one box, in every cell that a craft anywhere in it could reach it from. */
  private add(x: number, y: number, z: number, c: number, s: number, hx: number, hy: number, hz: number): void {
    if (this.count >= MOST) return;
    const i = this.count++, o = i * B, b = this.box, rb = Math.sqrt(hx * hx + hz * hz);
    b[o] = x;
    b[o + 1] = y;
    b[o + 2] = z;
    b[o + 3] = c;
    b[o + 4] = s;
    b[o + 5] = hx;
    b[o + 6] = hy;
    b[o + 7] = hz;
    b[o + 8] = rb;
    const r = rb + this.shapes.reach + 1;
    const i0 = Math.max(0, Math.floor((x - r - this.x0) / CELL)), i1 = Math.min(SIDE - 1, Math.floor((x + r - this.x0) / CELL));
    const j0 = Math.max(0, Math.floor((z - r - this.z0) / CELL)), j1 = Math.min(SIDE - 1, Math.floor((z + r - this.z0) / CELL));
    for (let j = j0; j <= j1; j++) {
      for (let k = i0; k <= i1; k++) {
        if (this.entries >= ENTRIES) return;
        const cell = j * SIDE + k, e = this.entries++;
        this.of[e] = i;
        this.next[e] = this.head[cell]!;
        this.head[cell] = e;
        if (y + hy > this.top[cell]!) this.top[cell] = y + hy;
      }
    }
  }

  private cell(x: number, z: number): number {
    const i = Math.floor((x - this.x0) / CELL), j = Math.floor((z - this.z0) / CELL);
    return i < 0 || j < 0 || i >= SIDE || j >= SIDE ? -1 : j * SIDE + i;
  }

  /** The height the skids stand at round (x, z) facing `yaw`, from `y` down at most `reach`: each corner on terrain or a box's top. */
  under(x: number, y: number, z: number, yaw: number, reach: number): number {
    const w = this.world!, hf = w.hf, cell = this.cell(x, z);
    const ground = hf.heightAt(x, z), top = cell < 0 ? -Infinity : this.top[cell]!;
    // Nothing within reach under it: well over the ground here and over every top in its cell.
    if (y - reach > ground + 2 && y - reach > top) return -Infinity;
    const sx = this.shapes.skidX, sz = this.shapes.skidZ, sn = Math.sin(yaw), cs = Math.cos(yaw);
    let sum = 0, h0 = 0, h1 = 0, h2 = 0, h3 = 0;
    for (let k = 0; k < 4; k++) {
      const lx = k & 1 ? sx : -sx, lz = k & 2 ? sz : -sz;
      const px = x + cs * lx + sn * lz, pz = z - sn * lx + cs * lz;
      let h = hf.heightAt(px, pz);
      if (h > y) h = -Infinity;
      if (cell >= 0) {
        const b = this.box;
        for (let e = this.head[cell]!; e >= 0; e = this.next[e]!) {
          const o = this.of[e]! * B, t = b[o + 1]! + b[o + 6]!;
          if (t <= h || t > y) continue;
          const dx = px - b[o]!, dz = pz - b[o + 2]!, c = b[o + 3]!, s = b[o + 4]!;
          if (Math.abs(c * dx - s * dz) <= b[o + 5]! && Math.abs(s * dx + c * dz) <= b[o + 7]!) h = t;
        }
      }
      if (h < y - reach) return -Infinity;
      sum += h;
      if (k === 0) h0 = h;
      else if (k === 1) h1 = h;
      else if (k === 2) h2 = h;
      else h3 = h;
    }
    // As the real support asks: the four corners on one plane.
    if (Math.abs(h0 + h3 - h1 - h2) > 0.12) return -Infinity;
    return sum / 4;
  }

  tip(s: HeliBody): number {
    const b = this.shapes.boxes, k = this.shapes.skids, qx = s.qx, qy = s.qy, qz = s.qz, qw = s.qw;
    const r10 = 2 * (qx * qy + qz * qw), r11 = 1 - 2 * (qx * qx + qz * qz), r12 = 2 * (qy * qz - qx * qw);
    const low = r10 * b[k]! + r11 * b[k + 1]! + r12 * b[k + 2]! - (Math.abs(r10) * b[k + 3]! + Math.abs(r11) * b[k + 4]! + Math.abs(r12) * b[k + 5]!);
    return b[k + 1]! - b[k + 4]! - low;
  }

  /**
   * What the model's craft `s` strikes where it is now: the rotor's disc tilted with its thrust, its other rotors and its
   * hull's boxes against the boxes near and the terrain, into `out` (blocked, a rotor's, and the speed into it). Touching
   * what the skids stand on is not a strike.
   */
  strike(s: HeliBody, out: ModelStep): void {
    const w = this.world!, sh = this.shapes, hf = w.hf;
    const sn = Math.sin(s.yaw), cs = Math.cos(s.yaw);
    // The attitude as a turn of the craft's frame (side, up, forward) from level at its heading.
    const qx = s.qx, qy = s.qy, qz = s.qz, qw = s.qw;
    const r00 = 1 - 2 * (qy * qy + qz * qz), r01 = 2 * (qx * qy - qz * qw), r02 = 2 * (qx * qz + qy * qw);
    const r10 = 2 * (qx * qy + qz * qw), r11 = 1 - 2 * (qx * qx + qz * qz), r12 = 2 * (qy * qz - qx * qw);
    const r20 = 2 * (qx * qz - qy * qw), r21 = 2 * (qy * qz + qx * qw), r22 = 1 - 2 * (qx * qx + qy * qy);
    const m00 = cs * r00 - sn * r20, m01 = cs * r01 - sn * r21, m02 = cs * r02 - sn * r22;
    const m10 = r10, m11 = r11, m12 = r12;
    const m20 = sn * r00 + cs * r20, m21 = sn * r01 + cs * r21, m22 = sn * r02 + cs * r22;
    // The thrust's way up in the world, and the disc's middle.
    const ux = m01 * cs + m21 * sn, uy = m11, uz = -m01 * sn + m21 * cs;
    const dS = m00 * sh.discX + m01 * sh.discY + m02 * sh.discZ, dU = m10 * sh.discX + m11 * sh.discY + m12 * sh.discZ, dF = m20 * sh.discX + m21 * sh.discY + m22 * sh.discZ;
    const cx = s.x + dS * cs + dF * sn, cy = s.y + dU, cz = s.z - dS * sn + dF * cs;
    const R = sh.disc, slope = Math.sqrt(ux * ux + uz * uz) / uy;
    // The hull's boxes where they are now: middle, and half sizes grown to hold the tilt.
    const hb = this.hull;
    for (let k = 0, o = 0; k < sh.boxes.length; k += 6, o += 6) {
      const X = sh.boxes[k]!, Y = sh.boxes[k + 1]!, Z = sh.boxes[k + 2]!, HX = sh.boxes[k + 3]!, HY = sh.boxes[k + 4]!, HZ = sh.boxes[k + 5]!;
      const pS = m00 * X + m01 * Y + m02 * Z, pU = m10 * X + m11 * Y + m12 * Z, pF = m20 * X + m21 * Y + m22 * Z;
      hb[o] = s.x + pS * cs + pF * sn;
      hb[o + 1] = s.y + pU;
      hb[o + 2] = s.z - pS * sn + pF * cs;
      hb[o + 3] = Math.abs(m00) * HX + Math.abs(m01) * HY + Math.abs(m02) * HZ;
      hb[o + 4] = Math.abs(m10) * HX + Math.abs(m11) * HY + Math.abs(m12) * HZ;
      hb[o + 5] = Math.abs(m20) * HX + Math.abs(m21) * HY + Math.abs(m22) * HZ;
    }
    // How low and how high any part reaches: a piece wholly under or over that is met by none.
    let low = cy - R * slope, high = cy + R * slope;
    for (let k = 0; k < hb.length; k += 6) {
      if (hb[k + 1]! - hb[k + 4]! < low) low = hb[k + 1]! - hb[k + 4]!;
      if (hb[k + 1]! + hb[k + 4]! > high) high = hb[k + 1]! + hb[k + 4]!;
    }
    for (let k = 0; k < sh.balls.length; k += 4) {
      const r = sh.balls[k + 3]!, y = s.y + m10 * sh.balls[k]! + m11 * sh.balls[k + 1]! + m12 * sh.balls[k + 2]!;
      if (y - r < low) low = y - r;
      if (y + r > high) high = y + r;
    }
    let hit = 0, rotor = false, why: string | null = null;
    // Well over the ground under its middle, no part of it reaches the terrain.
    const clear = low > hf.heightAt(s.x, s.z) + sh.reach;
    // The terrain under the disc's lowest edge and under the hull.
    if (!clear) {
      const g = Math.sqrt(ux * ux + uz * uz) || 1, lx = cx + (ux / g) * R, lz = cz + (uz / g) * R;
      if (cy - R * slope < hf.heightAt(lx, lz)) {
        hit = Math.max(hit, -s.vy, Math.sqrt(s.vx * s.vx + s.vz * s.vz) * 0.5);
        rotor = true;
        why = "rotor on terrain";
      }
    }
    // The map's edge stands as a wall to every part.
    if (cx - R < 0 || cz - R < 0 || cx + R > hf.sizeX || cz + R > hf.sizeZ) {
      hit = Math.max(hit, Math.sqrt(s.vx * s.vx + s.vz * s.vz), 1);
      rotor = true;
      why = "map edge";
    }
    const cell = this.cell(s.x, s.z);
    if (cell >= 0) {
      const b = this.box, reach = sh.reach;
      // A strike is priced at the whole speed: the real step stops the craft dead against most of what it meets.
      const speed = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
      const angular = Math.sqrt(s.pitchRate * s.pitchRate + s.rollRate * s.rollRate + s.yawRate * s.yawRate) * sh.span;
      for (let e = this.head[cell]!; e >= 0; e = this.next[e]!) {
        const o = this.of[e]! * B, bx = b[o]!, by = b[o + 1]!, bz = b[o + 2]!, c = b[o + 3]!, bs = b[o + 4]!;
        const hx = b[o + 5]!, hy = b[o + 6]!, hz = b[o + 7]!, rb = b[o + 8]!;
        let dx = s.x - bx, dz = s.z - bz;
        if (by - hy > high || by + hy < low || dx * dx + dz * dz > (rb + reach) * (rb + reach)) continue;
        // The disc: near enough level, then the plane's heights over the part of the box's floor within it. That part
        // lies from the nearest distance d out to R along the way to the nearest point, within the root of R² - d²
        // across, and on the box's floor.
        dx = cx - bx;
        dz = cz - bz;
        let lx = c * dx - bs * dz, lz = bs * dx + c * dz;
        let qx = lx < -hx ? -hx : lx > hx ? hx : lx, qz = lz < -hz ? -hz : lz > hz ? hz : lz;
        const near2 = (lx - qx) * (lx - qx) + (lz - qz) * (lz - qz);
        if (near2 < R * R) {
          let lo = cy - R * slope, hi = cy + R * slope;
          const d = Math.sqrt(near2);
          if (d > 1e-6) {
            // The way out to the nearest point, in the world, and the plane's fall along it and across it.
            const ex = lx - qx, ez = lz - qz, nx = -(c * ex + bs * ez) / d, nz = -(-bs * ex + c * ez) / d;
            const gn = (ux * nx + uz * nz) / uy, gt = Math.abs(ux * -nz + uz * nx) / uy, across = gt * Math.sqrt(R * R - near2);
            const a = gn * d, b = gn * R;
            lo = Math.max(lo, cy - (a > b ? a : b) - across);
            hi = Math.min(hi, cy - (a < b ? a : b) + across);
          }
          // And within the plane's heights over the whole floor of the box.
          const y0 = cy - (ux * (bx - cx) + uz * (bz - cz)) / uy, spread = (Math.abs(ux * c - uz * bs) * hx + Math.abs(ux * bs + uz * c) * hz) / uy;
          lo = Math.max(lo, y0 - spread);
          hi = Math.min(hi, y0 + spread);
          if (lo - 0.05 < by + hy && hi + 0.05 > by - hy) {
            hit = Math.max(hit, speed + angular, 1);
            rotor = true;
            why = "rotor";
          }
        }
        // Rotors on their side.
        for (let k = 0; k < sh.balls.length; k += 4) {
          const pS = m00 * sh.balls[k]! + m01 * sh.balls[k + 1]! + m02 * sh.balls[k + 2]!, pU = m10 * sh.balls[k]! + m11 * sh.balls[k + 1]! + m12 * sh.balls[k + 2]!, pF = m20 * sh.balls[k]! + m21 * sh.balls[k + 1]! + m22 * sh.balls[k + 2]!;
          const px = s.x + pS * cs + pF * sn, py = s.y + pU, pz = s.z - pS * sn + pF * cs, r = sh.balls[k + 3]!;
          dx = px - bx;
          dz = pz - bz;
          lx = c * dx - bs * dz;
          lz = bs * dx + c * dz;
          qx = lx < -hx ? -hx : lx > hx ? hx : lx;
          qz = lz < -hz ? -hz : lz > hz ? hz : lz;
          const ly = py - by, qy = ly < -hy ? -hy : ly > hy ? hy : ly;
          if ((lx - qx) ** 2 + (ly - qy) ** 2 + (lz - qz) ** 2 < r * r) {
            hit = Math.max(hit, speed + angular, 1);
            rotor = true;
            why = "side rotor";
          }
        }
        // The hull's boxes: their heights first, then the two level rectangles on each one's ways.
        for (let k = 0; k < hb.length; k += 6) {
          const py = hb[k + 1]!, aU = hb[k + 4]!, deep = Math.min(py + aU, by + hy) - Math.max(py - aU, by - hy);
          if (deep <= 0.03) continue;
          const aS = hb[k + 3]!, aF = hb[k + 5]!;
          dx = hb[k]! - bx;
          dz = hb[k + 2]! - bz;
          lx = c * dx - bs * dz;
          lz = bs * dx + c * dz;
          // The craft's side and forward ways in the box's frame.
          const ax = c * cs + bs * sn, az = bs * cs - c * sn, fx = c * sn - bs * cs, fz = bs * sn + c * cs;
          if (Math.abs(lx) > hx + aS * Math.abs(ax) + aF * Math.abs(fx)) continue;
          if (Math.abs(lz) > hz + aS * Math.abs(az) + aF * Math.abs(fz)) continue;
          if (Math.abs(lx * ax + lz * az) > hx * Math.abs(ax) + hz * Math.abs(az) + aS) continue;
          if (Math.abs(lx * fx + lz * fz) > hx * Math.abs(fx) + hz * Math.abs(fz) + aF) continue;
          // Through the grown boxes' tests: the box as it is turned, against the piece, on every way that may part them.
          const k6 = k;
          if (apart(bx, by, bz, c, bs, hx, hy, hz, hb[k6]!, hb[k6 + 1]!, hb[k6 + 2]!, r00, r10, r20, r01, r11, r21, r02, r12, r22, sh.boxes[k6 + 3]!, sh.boxes[k6 + 4]!, sh.boxes[k6 + 5]!)) continue;
          if (speed > hit) hit = speed;
          why ??= "hull";
        }
      }
    }
    // The hull's boxes under the terrain, where it is not standing on it: its tail, pitched up, first of all.
    if (!s.grounded && !clear) {
      for (let k = 0; k < hb.length; k += 6) if (hb[k + 1]! - hb[k + 4]! < hf.heightAt(hb[k]!, hb[k + 2]!) - 0.05) hit = Math.max(hit, -s.vy, GRAZE_UP);
    }
    if (hit > 0 || rotor) {
      out.blocked = why ?? "hull on terrain";
      out.rotorHit = out.rotorHit || rotor;
      out.impactSpeed = Math.max(out.impactSpeed, hit);
    }
  }
}

const A = new Float64Array(9), Rm = new Float64Array(9), Ra = new Float64Array(9), T = new Float64Array(3), Ha = new Float64Array(3), Hb = new Float64Array(3);

/**
 * Whether a piece's box (middle, its x way (c, 0, -s), half sizes) and a hull box (middle, its three ways as the
 * columns given, half sizes) stand apart on any of the fifteen ways that can part two boxes.
 */
function apart(ax: number, ay: number, az: number, c: number, s: number, hx: number, hy: number, hz: number, px: number, py: number, pz: number,
  b00: number, b10: number, b20: number, b01: number, b11: number, b21: number, b02: number, b12: number, b22: number, HX: number, HY: number, HZ: number): boolean {
  // The piece's ways as rows.
  A[0] = c; A[1] = 0; A[2] = -s;
  A[3] = 0; A[4] = 1; A[5] = 0;
  A[6] = s; A[7] = 0; A[8] = c;
  Ha[0] = hx; Ha[1] = hy; Ha[2] = hz;
  Hb[0] = HX; Hb[1] = HY; Hb[2] = HZ;
  const dx = px - ax, dy = py - ay, dz = pz - az;
  for (let i = 0; i < 3; i++) {
    const a0 = A[i * 3]!, a1 = A[i * 3 + 1]!, a2 = A[i * 3 + 2]!;
    Rm[i * 3] = a0 * b00 + a1 * b10 + a2 * b20;
    Rm[i * 3 + 1] = a0 * b01 + a1 * b11 + a2 * b21;
    Rm[i * 3 + 2] = a0 * b02 + a1 * b12 + a2 * b22;
    for (let j = 0; j < 3; j++) Ra[i * 3 + j] = Math.abs(Rm[i * 3 + j]!) + 1e-9;
    T[i] = dx * a0 + dy * a1 + dz * a2;
  }
  for (let i = 0; i < 3; i++) if (Math.abs(T[i]!) > Ha[i]! + Hb[0]! * Ra[i * 3]! + Hb[1]! * Ra[i * 3 + 1]! + Hb[2]! * Ra[i * 3 + 2]!) return true;
  for (let j = 0; j < 3; j++) {
    const t = T[0]! * Rm[j]! + T[1]! * Rm[3 + j]! + T[2]! * Rm[6 + j]!;
    if (Math.abs(t) > Ha[0]! * Ra[j]! + Ha[1]! * Ra[3 + j]! + Ha[2]! * Ra[6 + j]! + Hb[j]!) return true;
  }
  for (let i = 0; i < 3; i++) {
    const i1 = (i + 1) % 3, i2 = (i + 2) % 3;
    for (let j = 0; j < 3; j++) {
      const j1 = (j + 1) % 3, j2 = (j + 2) % 3;
      const t = Math.abs(T[i2]! * Rm[i1 * 3 + j]! - T[i1]! * Rm[i2 * 3 + j]!);
      if (t > Ha[i1]! * Ra[i2 * 3 + j]! + Ha[i2]! * Ra[i1 * 3 + j]! + Hb[j1]! * Ra[i * 3 + j2]! + Hb[j2]! * Ra[i * 3 + j1]!) return true;
    }
  }
  return false;
}
