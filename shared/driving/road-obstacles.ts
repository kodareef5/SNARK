import { CHUNK_SIZE } from "../coords.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { frame, frameOf } from "../world/frame.ts";
import { shapeStamp } from "../world/path.ts";
import { chunkPlanes, PLANE_BYTES, planeMetres, type StreetSectors } from "../world/streets.ts";
import { Found } from "../world/structures.ts";
import { TOP_CELL, TOP_SIDE, Tops } from "../world/tops.ts";
import { opaqueRoadCell } from "./road-sight.ts";

const CORNERS = TOP_SIDE + 1;
const BUILT = 1, VISIBLE = 2, PASSABLE = 3, WHEEL_BLOCKED = 4;
const BODY_FROM = 0.3, BODY_TALL = 1.5, FLOOR_M = 0.6, DROP_M = 0.7;
const CLIMB_M = 0.15, LOW_M = 1, LAY_M = 0.5;

class Tile {
  readonly cells = new Uint8Array(TOP_SIDE * TOP_SIDE);
  floors?: Float32Array;
  low?: Uint8Array;
  streets?: StreetSectors;
  streetVersion = -1;
  kerbs?: Int8Array;
  structures = -1;
  nodes = -1;
  stamp = NaN;
}

/** A two-metre obstacle view shared by road sensors and brakes on one collision world. */
export class RoadObstacles {
  private readonly world: CollisionWorld;
  private readonly tops: Tops;
  private readonly found = new Found();
  private readonly dist = new Uint8Array(TOP_SIDE * TOP_SIDE * PLANE_BYTES);
  private readonly kinds = new Uint8Array(TOP_SIDE * TOP_SIDE * PLANE_BYTES);
  private readonly tiles: (Tile | undefined)[];

  constructor(world: CollisionWorld, tops = new Tops(world)) {
    this.world = world;
    this.tops = tops;
    this.tiles = new Array(tops.chunksX * tops.chunksZ);
  }

  builtAt(x: number, z: number): boolean { return this.at(x, z, false) === BUILT; }
  blockedAt(x: number, z: number): boolean { return this.at(x, z, true) !== PASSABLE; }

  stepInCell(x: number, z: number, side: number): boolean {
    if (!Number.isFinite(side) || side <= 0) return false;
    const half = side / 2;
    for (let dz = 1 - half; dz < half; dz += TOP_CELL) {
      for (let dx = 1 - half; dx < half; dx += TOP_CELL) {
        if (this.at(x + dx, z + dz, true) === WHEEL_BLOCKED) return true;
      }
    }
    return false;
  }

  streetCost(x: number, z: number, walks: number, lawns: number): number {
    const hf = this.world.hf, streets = hf.streets;
    if (!streets || !Number.isFinite(x + z) || x < 0 || z < 0 || x >= hf.sizeX || z >= hf.sizeZ) return 0;
    const ix = Math.floor(x / TOP_CELL), iz = Math.floor(z / TOP_CELL);
    const cx = Math.floor(ix / TOP_SIDE), cz = Math.floor(iz / TOP_SIDE);
    const tile = this.tiles[cz * this.tops.chunksX + cx] ??= new Tile();
    if (tile.streets !== streets || tile.streetVersion !== streets.version) {
      tile.streets = streets;
      tile.streetVersion = streets.version;
      tile.kerbs = undefined;
      if (chunkPlanes(streets, cx, cz, this.dist, this.kinds)) {
        for (let i = 0; i < TOP_SIDE * TOP_SIDE; i++) {
          const b = i * PLANE_BYTES;
          if (!this.dist[b] && !this.kinds[b]) continue;
          const kerbs = tile.kerbs ??= new Int8Array(TOP_SIDE * TOP_SIDE);
          kerbs[i] = Math.sign(Math.round(planeMetres(this.dist[b]!) * 8));
        }
      }
    }
    if (!tile.kerbs) return 0;
    const kerb = tile.kerbs[(iz % TOP_SIDE) * TOP_SIDE + ix % TOP_SIDE]!;
    return kerb < 0 ? 0 : kerb > 0 ? walks : lawns;
  }

  private at(x: number, z: number, forWheels: boolean): number {
    const w = this.world;
    if (!Number.isFinite(x + z) || x < 0 || z < 0 || x >= w.hf.sizeX || z >= w.hf.sizeZ) return BUILT;
    const ix = Math.floor(x / TOP_CELL), iz = Math.floor(z / TOP_CELL);
    const cx = Math.floor(ix / TOP_SIDE), cz = Math.floor(iz / TOP_SIDE);
    const tile = this.tiles[cz * this.tops.chunksX + cx] ??= new Tile();
    const nodes = w.nodes?.shapes ?? -1, x0 = cx * CHUNK_SIZE, z0 = cz * CHUNK_SIZE;
    if (tile.structures !== w.structs.shapes || tile.nodes !== nodes) {
      const stamp = shapeStamp(w, x0 - TOP_CELL, z0 - TOP_CELL, x0 + CHUNK_SIZE + TOP_CELL, z0 + CHUNK_SIZE + TOP_CELL);
      if (tile.stamp !== stamp) {
        tile.cells.fill(0);
        tile.floors?.fill(NaN);
        tile.low = undefined;
        this.tops.refresh(x0, z0, x0 + CHUNK_SIZE - 1, z0 + CHUNK_SIZE - 1);
        tile.stamp = stamp;
      }
      tile.structures = w.structs.shapes;
      tile.nodes = nodes;
    }
    const i = ix % TOP_SIDE, j = iz % TOP_SIDE, c = j * TOP_SIDE + i;
    let kind = tile.cells[c]!;
    if (!kind) {
      const mx = (ix + 0.5) * TOP_CELL, mz = (iz + 0.5) * TOP_CELL, feet = w.hf.heightAt(mx, mz) + BODY_FROM;
      kind = tile.cells[c] = opaqueRoadCell(w, this.tops, ix, iz, mx, mz, feet) ? BUILT : VISIBLE;
    }
    if (!forWheels || kind !== VISIBLE) return kind;
    const floors = tile.floors ??= new Float32Array(CORNERS * CORNERS).fill(NaN);
    const sw = this.floor(floors, i, j, x0, z0), se = this.floor(floors, i + 1, j, x0, z0);
    const nw = this.floor(floors, i, j + 1, x0, z0), ne = this.floor(floors, i + 1, j + 1, x0, z0);
    const drop = Math.abs(sw - se) >= DROP_M || Math.abs(nw - ne) >= DROP_M || Math.abs(sw - nw) >= DROP_M || Math.abs(se - ne) >= DROP_M;
    if (drop) return tile.cells[c] = WHEEL_BLOCKED;
    if (!tile.low) this.layLow(x0, z0, tile.low = new Uint8Array(TOP_SIDE * TOP_SIDE));
    return tile.cells[c] = tile.low[c] ? WHEEL_BLOCKED : PASSABLE;
  }

  private floor(floors: Float32Array, i: number, j: number, x0: number, z0: number): number {
    const k = j * CORNERS + i;
    if (!Number.isNaN(floors[k])) return floors[k]!;
    const x = x0 + i * TOP_CELL, z = z0 + j * TOP_CELL;
    const g = this.world.hf.heightAt(x, z), top = this.tops.topAt(x + 0.01, z + 0.01);
    floors[k] = top > g - FLOOR_M && top <= g + FLOOR_M ? Math.max(g, top) : g;
    return floors[k]!;
  }

  /** Lays on the tile's cells the boxes of solid pieces that are no road and stand over the ground by more than a wheel climbs, under Tops' notice. */
  private layLow(x0: number, z0: number, low: Uint8Array): void {
    const st = this.world.structs, parts = st.parts, box = parts.box, hf = this.world.hf, n = st.query(x0, z0, x0 + CHUNK_SIZE, z0 + CHUNK_SIZE, this.found);
    for (let q = 0; q < n; q++) {
      const ref = this.found.refs[q]!, row = st.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff, kind = row.kind[slot]!;
      if (st.isSoft(kind) || parts.vehicleSurface?.[kind]) continue;
      frameOf(row.yaw[slot]!, row.twAt(slot));
      const s = frame.sin, c = frame.cos, wide = frame.stretch, sx = row.x[slot]!, sy = row.y[slot]!, sz = row.z[slot]!;
      for (let p = parts.start[kind]! * 6, end = parts.start[kind + 1]! * 6; p < end; p += 6) {
        if (2 * box[p + 4]! > LOW_M) continue;
        const bx = box[p]! * wide, bz = box[p + 2]! * wide, hx = box[p + 3]! * wide, hz = box[p + 5]! * wide;
        const top = sy + box[p + 1]! + box[p + 4]!, bottom = sy + box[p + 1]! - box[p + 4]!;
        if (top - hf.heightAt(sx + c * bx + s * bz, sz - s * bx + c * bz) > LOW_M) continue;
        const nx = Math.max(1, Math.ceil((2 * hx) / LAY_M)), nz = Math.max(1, Math.ceil((2 * hz) / LAY_M));
        for (let a = 0; a <= nx; a++) for (let b = 0; b <= nz; b++) {
          const fx = bx - hx + (2 * hx * a) / nx, fz = bz - hz + (2 * hz * b) / nz, x = sx + c * fx + s * fz, z = sz - s * fx + c * fz;
          const i = Math.floor((x - x0) / TOP_CELL), j = Math.floor((z - z0) / TOP_CELL), cell = j * TOP_SIDE + i;
          if (i < 0 || j < 0 || i >= TOP_SIDE || j >= TOP_SIDE || low[cell] !== 0) continue;
          const g = hf.heightAt(x, z);
          if (top - g <= CLIMB_M || bottom - g >= BODY_FROM + BODY_TALL) continue;
          low[cell] = 1;
        }
      }
    }
  }
}
