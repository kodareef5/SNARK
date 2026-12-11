// A cut tree's draw as the rasterizer draws it: the twin of fell-cut.ts's texts. `begin` takes a draw's or a caster's
// twelve numbers, `place` makes of them what FELL_HEIGHT makes for an instance, and `corners` and `keeps` what the
// fragment texts make for a pixel of a triangle.

import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { FELL, FELL_EATEN, FELL_FLOATS, FELL_STUMPS, FELL_TOP, fellMode } from "../../client/core/render/fell-cut.ts";
import { HEART, eatenHeat, eatenRise } from "../../client/core/render/fell-face.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { CUT_HEIGHT_UNITS, CUT_SLOPE_UNITS, SIZE_UNITS } from "../../shared/world/nodes.ts";

/** A column is its box's half width this many times and this much more (fell-cut.ts fellColumn). */
const WIDER = 1.6, MARGIN = 0.15;

export class Felling {
  /** The draw's mode, 0 for none; whether its section is wood, and a palm's; its heat. */
  mode = 0;
  wood = false;
  palm = false;
  heat = 0;
  /** The plane from the eye: its unit normal, and how far along it the plane lies. The eye is `eye` metres over it. */
  readonly up = new Float64Array(3);
  private far = 0;
  eye = 0;
  /** Where the trunk's line crosses the plane, from the eye, and the core's radius; a way along the plane; the column's radius there and the heartwood's. */
  readonly at = new Float64Array(4);
  readonly along = new Float64Array(3);
  reach = 0;
  heart = 0;
  /** A top being eaten: the metres its plane is over the cut's, NaN for any other draw; and the metres the face's plane is over the draw's. */
  gap = Number.NaN;
  face = 0;
  /** Whether the face is only inside the column: not where a top being eaten is cut by its own plane. */
  columned = true;
  /** At the pixel `keeps` was last asked of: metres over the plane, inside the column, and from the trunk's line. */
  above = 0;
  inside = 0;
  off = 0;
  private size = 1;
  private row: Float32Array = new Float32Array(FELL_FLOATS);
  private o = 0;
  private positions: Float32Array = this.row;
  /** The mesh's place: three rows of four from its own space to the eye's. */
  private readonly m = new Float64Array(BONE_FLOATS);
  /** The triangle `corners` was given: its first corner, its two edges and their products, and the column at each corner. */
  private readonly tri = new Float64Array(18);

  /** Takes row `d` of `fell` (packet.ts drawFell, casterFell) for a mesh whose own vertices are `positions`. */
  begin(fell: Float32Array, d: number, positions: Float32Array): void {
    const code = fell[d * FELL_FLOATS + FELL.code]!;
    this.row = fell;
    this.o = d * FELL_FLOATS;
    this.positions = positions;
    this.mode = fellMode(code);
    this.wood = code < 0;
    this.palm = Math.floor(Math.abs(code)) >= 8;
    this.heat = this.mode === FELL_EATEN ? eatenHeat(fell[this.o + FELL.heat]!) : fell[this.o + FELL.heat]!;
  }

  /**
   * The instance at `at` of `data`, drawn at the offset (ox, oy, oz): stumps by the plane its regions hold, any other
   * by the draw's plane on its first bone of `bones`.
   */
  place(data: Uint8Array, at: number, ox: number, oy: number, oz: number, bones: Float32Array): void {
    if (this.mode === 0) return;
    const f = this.row, o = this.o, m = this.m, view = new DataView(data.buffer, data.byteOffset + at, INSTANCE_BYTES);
    let sx = f[o + FELL.plane]!, sz = f[o + FELL.plane + 1]!, h = f[o + FELL.plane + 2]!;
    if (this.mode === FELL_STUMPS) {
      const turn = (view.getUint16(12, true) / 65536) * Math.PI * 2, s = Math.sin(turn), c = Math.cos(turn), k = data[at + 19]! / SIZE_UNITS;
      const wx = (data[at + 16]! - 128) / CUT_SLOPE_UNITS, wz = (data[at + 17]! - 128) / CUT_SLOPE_UNITS;
      m.set([c * k, 0, s * k, view.getFloat32(0, true) + ox, 0, k, 0, view.getFloat32(4, true) + oy, -s * k, 0, c * k, view.getFloat32(8, true) + oz]);
      sx = wx * c - wz * s;
      sz = wx * s + wz * c;
      h = data[at + 15]! / (CUT_HEIGHT_UNITS * k);
    } else {
      const first = view.getUint16(12, true) * BONE_FLOATS;
      for (let i = 0; i < BONE_FLOATS; i++) m[i] = bones[first + i]!;
    }
    const size = Math.hypot(m[0]!, m[1]!, m[2]!), up = this.up, along = this.along;
    // The plane's normal and a way along it, turned with the mesh; a point of it, placed.
    for (let r = 0; r < 3; r++) {
      up[r] = -sx * m[r * 4]! + m[r * 4 + 1]! - sz * m[r * 4 + 2]!;
      along[r] = m[r * 4]!;
    }
    const ul = Math.hypot(up[0]!, up[1]!, up[2]!);
    // As fellHeight's `fg`: the mesh's upright, as long as the plane has risen, along the normal.
    const rise = this.mode === FELL_EATEN ? eatenRise(f[o + FELL.heat]!) : Number.NaN;
    this.gap = (rise * (up[0]! * m[1]! + up[1]! * m[5]! + up[2]! * m[9]!)) / ul;
    this.face = this.gap < 0 ? -this.gap : 0;
    this.columned = !(this.gap >= 0);
    // The face's plane crosses the trunk's line at the cut's height until the draw's own has come up to it.
    if (rise < 0) h -= rise;
    this.far = 0;
    for (let r = 0; r < 3; r++) {
      up[r]! /= ul;
      this.far += up[r]! * (m[r * 4 + 1]! * h + m[r * 4 + 3]!);
    }
    // The mesh's x laid on the plane, as the vertex text has it.
    const lean = along[0]! * up[0]! + along[1]! * up[1]! + along[2]! * up[2]!;
    for (let r = 0; r < 3; r++) along[r]! -= up[r]! * lean;
    const al = Math.hypot(along[0]!, along[1]!, along[2]!);
    for (let r = 0; r < 3; r++) along[r]! /= al;
    // `far` and `eye` are the draw's own plane's again.
    this.far -= this.face;
    this.eye = -this.far;
    const cx = f[o + FELL.line]!, cz = f[o + FELL.line + 1]!, lx = f[o + FELL.line + 2]!, lz = f[o + FELL.line + 3]!;
    const y = (h + sx * cx + sz * cz) / (1 - sx * lx - sz * lz), x = cx + lx * y, z = cz + lz * y;
    for (let r = 0; r < 3; r++) this.at[r] = m[r * 4]! * x + m[r * 4 + 1]! * y + m[r * 4 + 2]! * z + m[r * 4 + 3]!;
    const code = Math.abs(f[o + FELL.code]!);
    this.at[3] = (code - Math.floor(code)) * 8 * size;
    this.size = size;
    this.reach = Math.max(f[o + FELL.radii]!, f[o + FELL.radii + 1]! + f[o + FELL.radii + 2]! * y) * size;
    this.heart = (f[o + FELL.radii]! - MARGIN) * (HEART / WIDER) * size;
  }

  /** Metres inside the column of vertex `v` of the mesh, in its own size. */
  column(v: number): number {
    const f = this.row, o = this.o, p = this.positions, x = p[v * 3]!, y = p[v * 3 + 1]!, z = p[v * 3 + 2]!;
    return Math.max(f[o + FELL.radii]!, f[o + FELL.radii + 1]! + f[o + FELL.radii + 2]! * y) - Math.hypot(x - f[o + FELL.line]! - f[o + FELL.line + 2]! * y, z - f[o + FELL.line + 1]! - f[o + FELL.line + 3]! * y);
  }

  /** Metres from the trunk's line of vertex `v`, at the tree's size. */
  private from(v: number): number {
    const f = this.row, o = this.o, p = this.positions, y = p[v * 3 + 1]!;
    return Math.hypot(p[v * 3]! - f[o + FELL.line]! - f[o + FELL.line + 2]! * y, p[v * 3 + 2]! - f[o + FELL.line + 1]! - f[o + FELL.line + 3]! * y) * this.size;
  }

  /** Metres over the plane of a point from the eye. */
  over(x: number, y: number, z: number): number {
    return this.up[0]! * x + this.up[1]! * y + this.up[2]! * z - this.far;
  }

  /** How far inside what the draw keeps a point `above` the plane and `inside` the column lies: under 0, it is dropped. */
  kept(above: number, inside: number): number {
    return this.mode === FELL_EATEN ? Math.min(above, Math.max(above + this.gap, -inside)) : this.mode === FELL_TOP ? Math.max(above, -inside) : Math.min(-above, inside);
  }

  /** Takes the triangle of vertices ia, ib, ic, whose places from the eye are in `pos`. */
  corners(pos: Float32Array, ia: number, ib: number, ic: number): void {
    const t = this.tri;
    for (let k = 0; k < 3; k++) {
      t[k] = pos[ia * 3 + k]!;
      t[3 + k] = pos[ib * 3 + k]! - t[k]!;
      t[6 + k] = pos[ic * 3 + k]! - t[k]!;
    }
    t[9] = t[3]! * t[3]! + t[4]! * t[4]! + t[5]! * t[5]!;
    t[10] = t[3]! * t[6]! + t[4]! * t[7]! + t[5]! * t[8]!;
    t[11] = t[6]! * t[6]! + t[7]! * t[7]! + t[8]! * t[8]!;
    t[12] = this.column(ia);
    t[13] = this.column(ib);
    t[14] = this.column(ic);
    t[15] = this.from(ia);
    t[16] = this.from(ib);
    t[17] = this.from(ic);
  }

  /**
   * How far inside what the draw keeps the point (x, y, z) of the triangle lies, and sets `above` and `inside` for it:
   * the plane's distance as it is there, the column's as the card carries it from the corners.
   */
  keeps(x: number, y: number, z: number): number {
    const t = this.tri, px = x - t[0]!, py = y - t[1]!, pz = z - t[2]!;
    const d20 = px * t[3]! + py * t[4]! + pz * t[5]!, d21 = px * t[6]! + py * t[7]! + pz * t[8]!, det = t[9]! * t[11]! - t[10]! * t[10]!;
    const v = det === 0 ? 0 : (t[11]! * d20 - t[10]! * d21) / det, w = det === 0 ? 0 : (t[9]! * d21 - t[10]! * d20) / det;
    this.above = this.over(x, y, z);
    this.inside = t[12]! + (t[13]! - t[12]!) * v + (t[14]! - t[12]!) * w;
    this.off = t[15]! + (t[16]! - t[15]!) * v + (t[17]! - t[15]!) * w;
    return this.kept(this.above, this.inside);
  }
}
