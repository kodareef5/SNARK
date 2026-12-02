// What is built, as a height map a pilot can read: per 2 m cell the highest built surface (a ray down) and the lowest
// underside over the ground (a ray up, for gaps and overhangs), one tile a chunk, in decimetres. A tile is cast only
// where the structure grid holds pieces, and kept until the shape of a chunk within reach of it changes. Built pieces
// only: trees and rocks are kept near players alone, so two worlds of one map would disagree on them.

import { CHUNK_SIZE } from "../coords.ts";
import type { CollisionWorld } from "./collide.ts";
import { frame, frameOf } from "./frame.ts";
import { shapeStamp } from "./path.ts";
import { castWorld, HIT_NONE, HIT_TERRAIN, rayHit } from "./ray.ts";
import { Found } from "./structures.ts";

/** Metres of a cell, and cells a side of a tile. */
export const TOP_CELL = 2;
export const TOP_SIDE = CHUNK_SIZE / TOP_CELL;
/** A cell with nothing built: no top, and nothing overhead. */
export const TOP_NONE = -32768;
export const UNDER_OPEN = 32767;
/** Metres over the ground an underside must be cast from, and the least height of a top under which one is looked for. */
const UNDER_FROM = 0.3, UNDER_LEAST = 3;
/** Metres up a ray meets a piece within that began inside it. */
const SOLID = 0.01;
/** Metres of the reach of a piece into the tiles beside its chunk, for the stamp a tile is kept by. */
const REACH = CHUNK_SIZE / 2;
/** Cells a side of the ring a tile casts round itself, for its dilated copy. */
const RING = TOP_SIDE + 2;
/** Metres of a box's half thickness below which rays a cell apart may pass it by: such a box is laid on every cell it covers. */
const THIN = TOP_CELL / 2;
/** Square metres of a convex part's box in the world under which it is laid so too: a big one (a ramp, a sloped roof) the rays see. */
const SMALL_HULL = 16;
const SIXTY = Math.sqrt(3) / 2;

const dm = (m: number): number => m * 10;

/** One chunk's cells: top and underside in decimetres, and each widened by the cells beside it (the most top, the least underside). */
export class TopTile {
  readonly top = new Int16Array(TOP_SIDE * TOP_SIDE);
  readonly under = new Int16Array(TOP_SIDE * TOP_SIDE);
  readonly topWide = new Int16Array(TOP_SIDE * TOP_SIDE);
  readonly underWide = new Int16Array(TOP_SIDE * TOP_SIDE);
  stamp = 0;
  /** Rays cast to build it. */
  casts = 0;
}

/** Counts of the work done, for the bench. */
export interface TopsCounts {
  tiles: number;
  casts: number;
}

/** The height map of a world's built pieces, built tile by tile as it is read. */
export class Tops {
  readonly w: CollisionWorld;
  readonly chunksX: number;
  readonly chunksZ: number;
  readonly counts: TopsCounts = { tiles: 0, casts: 0 };
  private readonly tiles: (TopTile | null)[];
  private readonly ringTop = new Int16Array(RING * RING);
  private readonly ringUnder = new Int16Array(RING * RING);
  /** The ring's tops as the rays found them, and for the thin pieces laid: which cells they met, which they shut, the lowest bottom hung. */
  private readonly ringRay = new Int16Array(RING * RING);
  private readonly laid = new Uint8Array(RING * RING);
  private readonly solid = new Uint8Array(RING * RING);
  private readonly bottom = new Int16Array(RING * RING);
  /** The tile of the last cell looked up. */
  private at = new TopTile();
  private readonly found = new Found();

  constructor(w: CollisionWorld) {
    this.w = { hf: w.hf, structs: w.structs };
    this.chunksX = w.structs.dims.chunksX;
    this.chunksZ = w.structs.dims.chunksZ;
    this.tiles = new Array(this.chunksX * this.chunksZ).fill(null);
  }

  /** The tile of chunk (cx, cz), cast now if it was never cast. */
  tile(cx: number, cz: number): TopTile {
    const k = cz * this.chunksX + cx;
    return this.tiles[k] ?? this.build(cx, cz, (this.tiles[k] = new TopTile()));
  }

  /** Casts again each tile over the rectangle whose chunks within reach have changed shape since it was cast; returns how many. */
  refresh(minX: number, minZ: number, maxX: number, maxZ: number): number {
    let n = 0;
    const cx0 = Math.max(0, Math.floor(minX / CHUNK_SIZE)), cz0 = Math.max(0, Math.floor(minZ / CHUNK_SIZE));
    const cx1 = Math.min(this.chunksX - 1, Math.floor(maxX / CHUNK_SIZE)), cz1 = Math.min(this.chunksZ - 1, Math.floor(maxZ / CHUNK_SIZE));
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const t = this.tiles[cz * this.chunksX + cx];
      if (!t) {
        this.tile(cx, cz);
        n++;
      } else if (t.stamp !== this.stampOf(cx, cz)) {
        this.build(cx, cz, t);
        n++;
      }
    }
    return n;
  }

  private stampOf(cx: number, cz: number): number {
    const x0 = cx * CHUNK_SIZE, z0 = cz * CHUNK_SIZE;
    return shapeStamp(this.w, x0 - REACH, z0 - REACH, x0 + CHUNK_SIZE + REACH, z0 + CHUNK_SIZE + REACH);
  }

  private build(cx: number, cz: number, t: TopTile): TopTile {
    const { hf, structs } = this.w, w = this.w, rt = this.ringTop, ru = this.ringUnder;
    const x0 = cx * CHUNK_SIZE - TOP_CELL, z0 = cz * CHUNK_SIZE - TOP_CELL, half = TOP_CELL / 2;
    let casts = 0;
    for (let j = 0; j < RING; j++) for (let i = 0; i < RING; i++) {
      const k = j * RING + i, x = x0 + (i + 0.5) * TOP_CELL, z = z0 + (j + 0.5) * TOP_CELL;
      rt[k] = TOP_NONE;
      ru[k] = UNDER_OPEN;
      if (x < 0 || z < 0 || x > hf.sizeX || z > hf.sizeZ) continue;
      const most = structs.topIn(x - half, z - half, x + half, z + half);
      if (most === -Infinity) continue;
      const g = hf.heightAt(x, z), from = most + 0.5;
      if (from <= g) continue;
      casts++;
      const hit = castWorld(w, x, from, z, 0, -1, 0, from - g + 1, true);
      if (hit === HIT_NONE || hit === HIT_TERRAIN) continue;
      const top = from - rayHit.t;
      rt[k] = Math.min(32766, Math.ceil(dm(top)));
      if (top - g <= UNDER_LEAST) {
        ru[k] = TOP_NONE;
        continue;
      }
      casts++;
      const up = castWorld(w, x, g + UNDER_FROM, z, 0, 1, 0, top - g, true);
      // Cast from inside a piece, the column is solid from the ground.
      ru[k] = up === HIT_NONE || up === HIT_TERRAIN ? rt[k]! : rayHit.t < SOLID ? TOP_NONE : Math.max(-32767, Math.floor(dm(g + UNDER_FROM + rayHit.t)));
    }
    this.ringRay.set(rt);
    this.laid.fill(0);
    this.solid.fill(0);
    this.bottom.fill(UNDER_OPEN);
    this.thin(x0, z0);
    this.undersides(x0, z0);
    for (let j = 0; j < TOP_SIDE; j++) for (let i = 0; i < TOP_SIDE; i++) {
      const c = j * TOP_SIDE + i, r = (j + 1) * RING + i + 1;
      t.top[c] = rt[r]!;
      t.under[c] = ru[r]!;
      let hi = TOP_NONE, lo = UNDER_OPEN;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const q = r + dj * RING + di;
        if (rt[q]! > hi) hi = rt[q]!;
        if (ru[q]! < lo) lo = ru[q]!;
      }
      t.topWide[c] = hi;
      t.underWide[c] = lo;
    }
    t.stamp = this.stampOf(cx, cz);
    t.casts = casts;
    this.counts.tiles++;
    this.counts.casts += casts;
    return t;
  }

  /**
   * The ring from (x0, z0) raised to the top of each thin box over it (a pole, a parapet, a rail, a beam), which rays a
   * cell apart may pass by: every cell the box's footprint meets takes its top.
   */
  private thin(x0: number, z0: number): void {
    const structs = this.w.structs, side = RING * TOP_CELL, found = this.found;
    const n = structs.query(x0, z0, x0 + side, z0 + side, found);
    const parts = structs.parts, box = parts.box;
    for (let q = 0; q < n; q++) {
      const ref = found.refs[q]!, t = structs.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff, kind = t.kind[slot]!;
      if (structs.isSoft(kind)) continue;
      frameOf(t.yaw[slot]!, t.twAt(slot));
      const c = frame.cos, s = frame.sin, wide = frame.stretch, sx = t.x[slot]!, sy = t.y[slot]!, sz = t.z[slot]!;
      const hulls = parts.hulls;
      for (let hp = hulls ? hulls.start[kind]! : 0, end = hulls ? hulls.start[kind + 1]! : 0; hp < end; hp++) {
        // A small convex part (a leaning pole, a sign), laid on the cells its box in the world meets.
        let lo = Infinity, hi = -Infinity, ax = Infinity, bx = -Infinity, az = Infinity, bz = -Infinity;
        for (let k = hulls!.corner[hp]!; k < hulls!.corner[hp + 1]!; k++) {
          // As hullPoint places a corner: a part on the sixty lattice leans its second axis.
          const a = hulls!.at[k * 3]!, y = hulls!.at[k * 3 + 1]!, b = hulls!.at[k * 3 + 2]!, sixty = hulls!.sixty[hp] === 1;
          const lx = (sixty ? a + b * 0.5 : a) * wide, lz = (sixty ? b * SIXTY : b) * wide, wx = sx + c * lx + s * lz, wz = sz - s * lx + c * lz;
          lo = Math.min(lo, sy + y);
          hi = Math.max(hi, sy + y);
          ax = Math.min(ax, wx);
          bx = Math.max(bx, wx);
          az = Math.min(az, wz);
          bz = Math.max(bz, wz);
        }
        if ((bx - ax) * (bz - az) > SMALL_HULL) continue;
        this.lay(x0, z0, (ax + bx) / 2, (az + bz) / 2, 1, 0, (bx - ax) / 2, (bz - az) / 2, hi, lo);
      }
      for (let p = parts.start[kind]! * 6, end = parts.start[kind + 1]! * 6; p < end; p += 6) {
        const hx = box[p + 3]! * wide, hz = box[p + 5]! * wide;
        if (hx >= THIN && hz >= THIN) continue;
        // The box's middle and half sides in the world: its frame's +X is (c, -s), its +Z is (s, c).
        const lx = box[p]! * wide, lz = box[p + 2]! * wide, mx = sx + c * lx + s * lz, mz = sz - s * lx + c * lz;
        this.lay(x0, z0, mx, mz, c, s, hx, hz, sy + box[p + 1]! + box[p + 4]!, sy + box[p + 1]! - box[p + 4]!);
      }
    }
  }

  /** Lays a box (middle, its frame's +X (c, -s), half sides, top and bottom) on every cell of the ring from (x0, z0) it meets. */
  private lay(x0: number, z0: number, mx: number, mz: number, c: number, s: number, hx: number, hz: number, top: number, bottom: number): void {
    const rt = this.ringTop, hf = this.w.hf;
    const ex = Math.abs(c) * hx + Math.abs(s) * hz, ez = Math.abs(s) * hx + Math.abs(c) * hz;
    const i0 = Math.max(0, Math.floor((mx - ex - x0) / TOP_CELL)), i1 = Math.min(RING - 1, Math.floor((mx + ex - x0) / TOP_CELL));
    const j0 = Math.max(0, Math.floor((mz - ez - z0) / TOP_CELL)), j1 = Math.min(RING - 1, Math.floor((mz + ez - z0) / TOP_CELL));
    const high = Math.min(32766, Math.ceil(dm(top))), half = TOP_CELL / 2, reach = half * (Math.abs(c) + Math.abs(s));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * RING + i;
      // The cell's middle against the box along the box's own sides: it meets the box if within half a cell more.
      const cx = x0 + (i + 0.5) * TOP_CELL - mx, cz = z0 + (j + 0.5) * TOP_CELL - mz;
      const ax = c * cx - s * cz, az = s * cx + c * cz;
      if (Math.abs(ax) > hx + reach || Math.abs(az) > hz + reach) continue;
      const g = hf.heightAt(x0 + (i + 0.5) * TOP_CELL, z0 + (j + 0.5) * TOP_CELL);
      if (high > rt[k]!) rt[k] = high;
      this.laid[k] = 1;
      // What stands tall from the ground shuts the column; what hangs up off it leaves room under its bottom.
      if (top - g <= UNDER_LEAST) continue;
      if (bottom - g <= UNDER_LEAST) this.solid[k] = 1;
      else this.bottom[k] = Math.min(this.bottom[k]!, Math.floor(dm(bottom)));
    }
  }

  /** The ring's undersides where thin pieces were laid: shut by one from the ground, else the lowest hung over the rays' own. */
  private undersides(x0: number, z0: number): void {
    const rt = this.ringTop, ru = this.ringUnder, ray = this.ringRay, hf = this.w.hf;
    for (let k = 0; k < RING * RING; k++) {
      if (!this.laid[k]) continue;
      const g = dm(hf.heightAt(x0 + ((k % RING) + 0.5) * TOP_CELL, z0 + (Math.floor(k / RING) + 0.5) * TOP_CELL));
      // The rays' underside counts only where they found a tall top: under low clutter or nothing, the hung piece's bottom is the room.
      const rays = ray[k] !== TOP_NONE && ray[k]! > g + dm(UNDER_LEAST) ? ru[k]! : UNDER_OPEN;
      if (this.solid[k] || (rays === TOP_NONE)) ru[k] = TOP_NONE;
      else ru[k] = Math.min(rays, this.bottom[k]!);
      if (rt[k]! <= g + dm(UNDER_LEAST)) ru[k] = TOP_NONE;
    }
  }

  /** Cell (i, j)'s place in its tile, its tile in `at`; -1 outside the world. */
  private cellAt(i: number, j: number): number {
    const cx = i >> 5, cz = j >> 5;
    if (i < 0 || j < 0 || cx >= this.chunksX || cz >= this.chunksZ) return -1;
    this.at = this.tile(cx, cz);
    return (j & (TOP_SIDE - 1)) * TOP_SIDE + (i & (TOP_SIDE - 1));
  }

  /** The highest built surface over (x, z), metres; -Infinity where nothing is built. */
  topAt(x: number, z: number, wide = false): number {
    const c = this.cellAt(Math.floor(x / TOP_CELL), Math.floor(z / TOP_CELL));
    if (c < 0) return -Infinity;
    const v = (wide ? this.at.topWide : this.at.top)[c]!;
    return v === TOP_NONE ? -Infinity : v / 10;
  }

  /** The lowest underside over the ground at (x, z), metres: Infinity where nothing is overhead, -Infinity where it is solid. */
  underAt(x: number, z: number, wide = false): number {
    const c = this.cellAt(Math.floor(x / TOP_CELL), Math.floor(z / TOP_CELL));
    if (c < 0) return -Infinity;
    const v = (wide ? this.at.underWide : this.at.under)[c]!;
    return v === UNDER_OPEN ? Infinity : v === TOP_NONE ? -Infinity : v / 10;
  }

  groundAt(x: number, z: number): number {
    return this.w.hf.heightAt(x, z);
  }

  /** Whether cell (i, j) leaves a body from feet height `y` to `y + h` free: nothing built, over its top, or under its underside. */
  cellFree(i: number, j: number, y: number, h: number, wide = false): boolean {
    const c = this.cellAt(i, j);
    if (c < 0) return false;
    const top = (wide ? this.at.topWide : this.at.top)[c]!;
    // Tops are rounded up to the decimetre: a body standing on one is at it, a decimetre under the number.
    if (top === TOP_NONE || dm(y) >= top - 1) return true;
    const under = (wide ? this.at.underWide : this.at.under)[c]!;
    return under !== TOP_NONE && dm(y + h) <= under;
  }

  /** Whether a body of radius `r` and height `h`, feet at (x, y, z), is free of what the map holds: every cell under its square, and the ground. */
  free(x: number, y: number, z: number, r: number, h: number): boolean {
    if (y < this.w.hf.heightAt(x, z) - 0.05) return false;
    const i0 = Math.floor((x - r) / TOP_CELL), i1 = Math.floor((x + r) / TOP_CELL), j0 = Math.floor((z - r) / TOP_CELL), j1 = Math.floor((z + r) / TOP_CELL);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (!this.cellFree(i, j, y, h)) return false;
    return true;
  }

  /** Whether the body is free with the dilated copy: a cell's margin of room about it. */
  freeWide(x: number, y: number, z: number, h: number): boolean {
    return y >= this.w.hf.heightAt(x, z) - 0.05 && this.cellFree(Math.floor(x / TOP_CELL), Math.floor(z / TOP_CELL), y, h, true);
  }

  /** Whether the body flies the straight line from feet (ax, ay, az) to (bx, by, bz) free: tested each half cell along it and each metre up or down. */
  lineFree(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, h: number): boolean {
    const d = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az)), steps = Math.max(1, Math.ceil(d / (TOP_CELL / 2)), Math.ceil(Math.abs(by - ay)));
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      if (!this.free(ax + (bx - ax) * f, ay + (by - ay) * f, az + (bz - az) * f, r, h)) return false;
    }
    return true;
  }
}
