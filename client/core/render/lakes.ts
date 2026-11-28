// Water standing on its own surfaces, apart from the sea (shared/world/water.ts): lakes, ponds and a river's reaches,
// drawn as the sea is, see-through, with the lit tiers' WATER program seen from above and the flat plane from under
// water, in both depth ranges and to the end of the view. Water does not change, so the tiles of LAKE_TILE that hold
// some are made with the map, 256 m at a time. When ground arrives later, only the 256 m parts it touches are rebuilt,
// a few a frame (MAKE_MS), and the tile is put together again once they are done. Each body's squares are merged into
// rectangles at its surface, but for squares whose ground is all above it, since the flat plane is hidden only by the
// ground's depth; and a sheet of water down each step from a body to lower water beside it, a river's reach to the next
// or to the sea.
//
// The sea is one plane under everything, so it would show inside a body whose bed goes below it. A tile of the sea's
// (WATER_TILE) holding such a body is not drawn as the sea's mesh: the tile here that holds it draws the sea too, on every
// square of it that is no body's, on the map and past it. A tile is a level in a slot range of its own, its vertices
// stored within bounds of its own (AssetUpload `bounds`) from its corner and its lowest surface, and drawn with one
// instance at the origin.

import { CHUNK_SIZE } from "../../../shared/coords.ts";
import { INSTANCE_BYTES, VERTEX_BYTES } from "../../../shared/pack/pack.ts";
import { WATER_COLOR } from "../../../shared/pack/palette.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import type { MapWater } from "../../../shared/world/water.ts";
import type { Camera } from "./camera.ts";
import { FAR_BUFFER, FAR_TILE, FAR_TILE_METRES } from "./far.ts";
import { quadBytes, type FramePacket } from "./packet.ts";
import { WATER_TILE } from "./shading.ts";

/** Slots of tiles on the card start here, past the far city's (farcity.ts, 2^31 up to three times 2^30), and the near city's follow (nearcity.ts). */
export const LAKE_SLOTS = 3 * 2 ** 30;
export const LAKE_SLOT_SPAN = 2 ** 29;
/** The instance buffer every tile is drawn with: one instance at the origin. */
export const LAKE_BUFFER = FAR_BUFFER + 2;
/** A tile's side in metres, four of the sea's. */
const LAKE_TILE = 4 * WATER_TILE;
/** Half what a tile's vertices are stored within across: an eighth of a metre a step, so every square's corner is stored exactly. */
const ACROSS = 32767 / 8;
/** What the tiles hold on the card, as residency.ts reserves it. */
const RESERVE = "water";
/** A square's value in a tile's grid that is the sea's, past every body's number. */
const SEA = 65536;
/** A tile is made in parts of a far tile's side, PARTS a side. */
const PARTS = LAKE_TILE / FAR_TILE_METRES;
const WAYS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
/** Most ms a frame spends rebuilding parts after ground arrives. At least one part is rebuilt a frame. */
export const MAKE_MS = 2;
/** Numbers a face takes in a part's list: four corners of x, y, z. */
const FACE = 12;
const clock = (): number => (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now();

interface Tile {
  /** Its corner in the world. */
  readonly x: number;
  readonly z: number;
  /** What goes on the card: its vertices, drawn with the quads' indices (packet.ts quadIndices). */
  readonly data: Uint8Array;
  readonly indexCount: number;
  readonly indexBytes: 2 | 4;
  /** Where its vertices' heights start, the box that holds it, in the world, and the bounds they are stored within. */
  readonly base: number;
  readonly box: Float64Array;
  readonly bounds: { readonly center: readonly number[]; readonly half: readonly number[] };
  /** Its slot on the card, or -1. */
  slot: number;
}

/** The lowest ground, in metres, under the square of `size` metres whose corner is (x, z). */
function lowest(hf: Heightfield, x: number, z: number, size: number): number {
  const i1 = Math.min(hf.nx - 1, Math.ceil((x + size) / hf.cell));
  const j1 = Math.min(hf.nz - 1, Math.ceil((z + size) / hf.cell));
  const i0 = Math.max(0, Math.floor(x / hf.cell)), j0 = Math.max(0, Math.floor(z / hf.cell));
  const v = hf.view(i0, j0, i1, j1);
  let low = 65535;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) low = Math.min(low, v.heights[v.off + j * v.stride + i]!);
  return hf.minY + low * hf.stepY;
}

export class Lakes {
  /** The pack mesh a draw names (far.ts FAR_MESH), whose bounds the tiles' own stand in for. */
  readonly mesh: number;
  /** Bytes of tiles on the card. */
  bytes = 0;
  /** Each tile that holds a body's squares, by its number among the map's tiles row by row, and what it draws, or null for nothing. */
  private readonly keys: number[] = [];
  private readonly tiles: (Tile | null)[] = [];
  /** By `keys`: each of the tile's parts' faces (FACE numbers each, x and z from the tile's corner), or null for none. */
  private readonly faces: (Float64Array | null)[][] = [];
  /** By `keys`: 1 for each part to rebuild, how many of them, and whether a rebuilt part came out different. */
  private readonly stale: Uint8Array[] = [];
  private readonly staleCount: Int32Array;
  private readonly changed: Uint8Array;
  /** Scratch for building one part: its grid of squares, which are merged already, and its faces. */
  private readonly grid: Int32Array;
  private readonly used: Uint8Array;
  private readonly pos: number[] = [];
  /** Scratch copy of `holes` from before a change. */
  private readonly holesWas: Uint8Array;
  /** Ms a frame may spend rebuilding parts. Infinity rebuilds everything in the frame the ground arrives. */
  makeMs = MAKE_MS;
  /** Ms the last update spent measuring changed ground, and rebuilding parts. */
  measuredMs = 0;
  rebuiltMs = 0;
  /** By the sea's tile over the map, row by row, 1 where the tiles here draw the sea. */
  private readonly holes: Uint8Array;
  private readonly seaX: number;
  private readonly seaZ: number;
  private next = 0;
  private sent = false;
  private readonly hf: Heightfield;
  private readonly water: MapWater;
  /** The body squares whose ground goes under their surface. */
  private readonly wet: Uint8Array;
  /** The parts, by their number among the map's row by row, that hold a body's squares. */
  private readonly parts = new Set<number>();
  private readonly partsX: number;
  private readonly tilesX: number;
  /** The heightfield's changes taken in. */
  private seen: number;

  constructor(hf: Heightfield, water: MapWater, mesh: number) {
    this.mesh = mesh;
    this.hf = hf;
    this.water = water;
    const dims = hf.dims;
    this.seaX = Math.ceil(hf.sizeX / WATER_TILE);
    this.seaZ = Math.ceil(hf.sizeZ / WATER_TILE);
    this.holes = new Uint8Array(this.seaX * this.seaZ);
    this.wet = new Uint8Array(water.squares.length);
    this.partsX = Math.ceil(dims.chunksX / FAR_TILE);
    this.tilesX = Math.ceil(hf.sizeX / LAKE_TILE);
    for (const c of water.chunks()) {
      const x0 = (c % dims.chunksX) * CHUNK_SIZE, z0 = Math.floor(c / dims.chunksX) * CHUNK_SIZE;
      this.parts.add(Math.floor(z0 / FAR_TILE_METRES) * this.partsX + Math.floor(x0 / FAR_TILE_METRES));
      const t = Math.floor(z0 / LAKE_TILE) * this.tilesX + Math.floor(x0 / LAKE_TILE);
      if (!this.keys.includes(t)) this.keys.push(t);
    }
    this.staleCount = new Int32Array(this.keys.length);
    this.changed = new Uint8Array(this.keys.length);
    const n = FAR_TILE_METRES / water.cell;
    this.grid = new Int32Array(n * n);
    this.used = new Uint8Array(n * n);
    this.holesWas = new Uint8Array(this.holes.length);
    this.measure(0, 0, dims.chunksX, dims.chunksZ);
    // With the map, every part of every tile is built at once.
    for (let k = 0; k < this.keys.length; k++) {
      this.faces.push(new Array<Float64Array | null>(PARTS * PARTS).fill(null));
      this.stale.push(new Uint8Array(PARTS * PARTS));
      for (let part = 0; part < PARTS * PARTS; part++) this.buildPart(k, part);
      this.tiles.push(this.assemble(k));
    }
    this.seen = hf.changes.length;
  }

  /**
   * The body squares of chunks cx0, cz0 up to cx1, cz1 whose ground goes under their surface, and the sea's tiles that
   * meet them where a body's ground goes under the sea, from the ground as it is.
   */
  private measure(cx0: number, cz0: number, cx1: number, cz1: number): void {
    const { hf, water, holes, wet } = this;
    const { cell, side, surface } = water;
    const dims = hf.dims;
    const per = WATER_TILE / CHUNK_SIZE;
    const sx0 = Math.floor(cx0 / per), sz0 = Math.floor(cz0 / per), sx1 = Math.ceil(cx1 / per), sz1 = Math.ceil(cz1 / per);
    for (let sz = sz0; sz < sz1; sz++) holes.fill(0, sz * this.seaX + sx0, sz * this.seaX + sx1);
    // Every square of the sea's tiles met is looked at again for their holes, and those of the chunks given for being wet.
    for (let cz = sz0 * per; cz < Math.min(dims.chunksZ, sz1 * per); cz++) {
      for (let cx = sx0 * per; cx < Math.min(dims.chunksX, sx1 * per); cx++) {
        const at = water.block[cz * dims.chunksX + cx]!;
        if (at < 0) continue;
        const inside = cx >= cx0 && cx < cx1 && cz >= cz0 && cz < cz1;
        for (let s = 0; s < side * side; s++) {
          const b = water.squares[at + s]!;
          if (b === 0) continue;
          const x = cx * CHUNK_SIZE + (s % side) * cell, z = cz * CHUNK_SIZE + Math.floor(s / side) * cell;
          const low = lowest(hf, x, z, cell);
          if (inside) wet[at + s] = low < surface[b]! ? 1 : 0;
          if (low < hf.seaLevel) holes[Math.floor(z / WATER_TILE) * this.seaX + Math.floor(x / WATER_TILE)] = 1;
        }
      }
    }
  }

  /**
   * Builds the faces of part `part` of tile `k` from the ground as it is now. A part has faces if it holds a body's
   * squares, or lies in a sea tile this class draws the sea of. Returns whether the faces differ from the last build.
   */
  private buildPart(k: number, part: number): boolean {
    const hf = this.hf, t = this.keys[k]!, pos = this.pos, list = this.faces[k]!;
    const tx = (t % this.tilesX) * LAKE_TILE, tz = Math.floor(t / this.tilesX) * LAKE_TILE;
    const x = tx + (part % PARTS) * FAR_TILE_METRES, z = tz + Math.floor(part / PARTS) * FAR_TILE_METRES;
    pos.length = 0;
    if (this.holed(Math.floor(x / WATER_TILE), Math.floor(z / WATER_TILE)) || (x < hf.sizeX && z < hf.sizeZ && this.parts.has((z / FAR_TILE_METRES) * this.partsX + x / FAR_TILE_METRES))) this.part(hf, this.water, this.wet, x, z, x - tx, z - tz, pos);
    const was = list[part] ?? null;
    let same = (was ? was.length : 0) === pos.length;
    for (let i = 0; same && i < pos.length; i++) same = was![i] === pos[i];
    if (!same) list[part] = pos.length > 0 ? Float64Array.from(pos) : null;
    return !same;
  }

  /** Marks every part that overlaps the rectangle (x0, z0) to (x1, z1), in metres, to be rebuilt. */
  private markStale(x0: number, z0: number, x1: number, z1: number): void {
    for (let k = 0; k < this.keys.length; k++) {
      const t = this.keys[k]!, tx = (t % this.tilesX) * LAKE_TILE, tz = Math.floor(t / this.tilesX) * LAKE_TILE;
      if (!(tx < x1 && tx + LAKE_TILE > x0 && tz < z1 && tz + LAKE_TILE > z0)) continue;
      const i0 = Math.max(0, Math.floor((x0 - tx) / FAR_TILE_METRES)), i1 = Math.min(PARTS - 1, Math.ceil((x1 - tx) / FAR_TILE_METRES) - 1);
      const j0 = Math.max(0, Math.floor((z0 - tz) / FAR_TILE_METRES)), j1 = Math.min(PARTS - 1, Math.ceil((z1 - tz) / FAR_TILE_METRES) - 1);
      const stale = this.stale[k]!;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          if (stale[j * PARTS + i] === 1) continue;
          stale[j * PARTS + i] = 1;
          this.staleCount[k] = this.staleCount[k]! + 1;
        }
      }
    }
  }

  /**
   * Takes in ground that changed. Its squares are measured again at once. Then the parts that read it are rebuilt, at
   * least one a frame and for `makeMs` at most: those within a square of the change, and those of a sea tile whose hole
   * it changed. A tile is put together again when its last stale part is rebuilt; until then its old mesh is drawn.
   */
  private take(p: FramePacket): void {
    const c = this.hf.changes, start = clock();
    for (; this.seen < c.length; this.seen += 4) {
      const cx0 = c[this.seen]!, cz0 = c[this.seen + 1]!, cx1 = c[this.seen + 2]!, cz1 = c[this.seen + 3]!;
      this.holesWas.set(this.holes);
      this.measure(cx0, cz0, cx1, cz1);
      const reach = this.water.cell;
      this.markStale(cx0 * CHUNK_SIZE - reach, cz0 * CHUNK_SIZE - reach, cx1 * CHUNK_SIZE + reach, cz1 * CHUNK_SIZE + reach);
      for (let s = 0; s < this.holes.length; s++) {
        if (this.holesWas[s] === this.holes[s]) continue;
        const sx = (s % this.seaX) * WATER_TILE, sz = Math.floor(s / this.seaX) * WATER_TILE;
        this.markStale(sx, sz, sx + WATER_TILE, sz + WATER_TILE);
      }
    }
    const measured = clock();
    this.measuredMs = measured - start;
    for (let once = true; once || clock() - measured < this.makeMs; once = false) {
      let k = 0;
      while (k < this.keys.length && this.staleCount[k] === 0) k++;
      if (k === this.keys.length) break;
      const stale = this.stale[k]!, part = stale.indexOf(1);
      stale[part] = 0;
      if (this.buildPart(k, part)) this.changed[k] = 1;
      this.staleCount[k] = this.staleCount[k]! - 1;
      if (this.staleCount[k]! > 0 || this.changed[k] === 0) continue;
      this.changed[k] = 0;
      const old = this.tiles[k];
      if (old && old.slot >= 0) p.assetDrops.push(old.slot);
      this.tiles[k] = this.assemble(k);
    }
    this.rebuiltMs = clock() - measured;
  }

  /** Parts still waiting to be rebuilt. */
  get pending(): number {
    let n = 0;
    for (let k = 0; k < this.staleCount.length; k++) n += this.staleCount[k]!;
    return n;
  }

  /** Whether the sea's tile (tx, tz), its corner at WATER_TILE times them, is drawn here and not as the sea's mesh. */
  holed(tx: number, tz: number): boolean {
    return tx >= 0 && tz >= 0 && tx < this.seaX && tz < this.seaZ && this.holes[tz * this.seaX + tx] === 1;
  }

  /** After a lost context: every tile and the instance buffer go on the card again. */
  reset(): void {
    for (const tile of this.tiles) if (tile) tile.slot = -1;
    this.sent = false;
  }

  /**
   * Puts the tiles within `reach` of the camera at (x, z) on the card, and lets go of those a tile farther. Uploads and
   * drops go into the packet, and what they weigh is spent and reserved in `budget`.
   */
  update(p: FramePacket, budget: { spend(bytes: number): void; reserve(name: string, bytes: number): void }, x: number, z: number, reach: number): void {
    this.take(p);
    let bytes = 0;
    for (const tile of this.tiles) {
      if (!tile) continue;
      const off = Math.hypot(Math.max(tile.x - x, x - tile.x - LAKE_TILE, 0), Math.max(tile.z - z, z - tile.z - LAKE_TILE, 0));
      if (tile.slot >= 0 && off > reach + LAKE_TILE) {
        p.assetDrops.push(tile.slot);
        tile.slot = -1;
      } else if (tile.slot < 0 && off <= reach) {
        tile.slot = LAKE_SLOTS + this.next;
        this.next = (this.next + 1) % LAKE_SLOT_SPAN;
        p.assetUploads.push({ slot: tile.slot, mesh: this.mesh, level: 0, data: tile.data, indexCount: tile.indexCount, indexBytes: tile.indexBytes, quads: true, bounds: tile.bounds });
        budget.spend(tile.data.length);
      }
      if (tile.slot >= 0) bytes += tile.data.length;
    }
    if (bytes > 0 && !this.sent) {
      p.uploads.push({ buffer: LAKE_BUFFER, data: new Uint8Array(INSTANCE_BYTES), slots: new Uint16Array(1) });
      this.sent = true;
    }
    if (bytes !== this.bytes) budget.reserve(RESERVE, bytes);
    this.bytes = bytes;
  }

  /**
   * Calls `put` for each tile on the card whose nearest point is within `reach` of the camera and in its view: the
   * tile's slot and triangles, where its corner is from the camera, and the depth ranges its box is in.
   */
  draw(cam: Camera, reach: number, put: (slot: number, triangles: number, ox: number, oy: number, oz: number, passes: number) => void): void {
    for (const tile of this.tiles) {
      if (!tile || tile.slot < 0) continue;
      const b = tile.box;
      const ax = b[0]! - cam.x, ay = b[1]! - cam.y, az = b[2]! - cam.z, bx = b[3]! - cam.x, by = b[4]! - cam.y, bz = b[5]! - cam.z;
      const near = Math.hypot(Math.max(ax, -bx, 0), Math.max(ay, -by, 0), Math.max(az, -bz, 0));
      if (near >= reach || !cam.boxVisible(ax, ay, az, bx, by, bz)) continue;
      put(tile.slot, tile.indexCount / 3, tile.x - cam.x, tile.base - cam.y, tile.z - cam.z, cam.passes(ax, ay, az, bx, by, bz));
    }
  }

  /**
   * Adds to `pos` the faces of the part whose corner is (ox, oz), x and z from (ox - dx, oz - dz) and y in the world.
   * `wet` marks the body squares that hold water.
   */
  private part(hf: Heightfield, water: MapWater, wet: Uint8Array, ox: number, oz: number, dx: number, dz: number, pos: number[]): void {
    const { cell, side, surface, dims } = water;
    const sea = hf.seaLevel;
    const n = FAR_TILE_METRES / cell;
    // Each square's water: a body's number where it holds some, SEA where the tile draws the sea, else 0.
    const grid = this.grid;
    grid.fill(this.holed(Math.floor(ox / WATER_TILE), Math.floor(oz / WATER_TILE)) ? SEA : 0);
    for (let cz = oz / CHUNK_SIZE; cz < Math.min(oz / CHUNK_SIZE + FAR_TILE, dims.chunksZ); cz++) {
      for (let cx = ox / CHUNK_SIZE; cx < Math.min(ox / CHUNK_SIZE + FAR_TILE, dims.chunksX); cx++) {
        const at = water.block[cz * dims.chunksX + cx]!;
        if (at < 0) continue;
        const i0 = (cx * CHUNK_SIZE - ox) / cell, j0 = (cz * CHUNK_SIZE - oz) / cell;
        for (let s = 0; s < side * side; s++) {
          if (water.squares[at + s] === 0) continue;
          grid[(j0 + Math.floor(s / side)) * n + i0 + (s % side)] = wet[at + s] === 1 ? water.squares[at + s]! : 0;
        }
      }
    }
    const level = (v: number): number => (v === SEA ? sea : surface[v]!);
    /** The surface of the water on the square whose corner is (x, z), -Infinity where it holds none. */
    const waterOn = (x: number, z: number): number => {
      if (x < 0 || z < 0 || x >= hf.sizeX || z >= hf.sizeZ) return sea;
      const b = water.bodyAt(x + cell / 2, z + cell / 2);
      const top = b === 0 ? sea : surface[b]!;
      return top > -Infinity && lowest(hf, x, z, cell) < top ? top : -Infinity;
    };
    // A face is a corner and two edges, x and z from the part's corner, y in the world.
    const face = (x: number, y: number, z: number, ux: number, uy: number, uz: number, vx: number, vy: number, vz: number): void => {
      x += dx;
      z += dz;
      pos.push(x, y, z, x + ux, y + uy, z + uz, x + ux + vx, y + uy + vy, z + uz + vz, x + vx, y + vy, z + vz);
    };
    // The squares of one water merged into rectangles, facing up.
    const used = this.used;
    used.fill(0);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const c = j * n + i;
        const v = grid[c]!;
        if (v === 0 || used[c] === 1) continue;
        let w = 1;
        while (i + w < n && grid[c + w] === v && used[c + w] === 0) w++;
        let d = 1;
        grow: while (j + d < n) {
          for (let k = 0; k < w; k++) if (grid[(j + d) * n + i + k] !== v || used[(j + d) * n + i + k] === 1) break grow;
          d++;
        }
        for (let k = 0; k < d; k++) used.fill(1, (j + k) * n + i, (j + k) * n + i + w);
        face(i * cell, level(v), j * cell, 0, 0, d * cell, w * cell, 0, 0);
      }
    }
    // A sheet down each side of a body's square that has lower water beside it, merged along its row.
    for (const way of WAYS) {
      const di = way[0], dj = way[1];
      for (let line = 0; line < n; line++) {
        let from = -1;
        let top = 0;
        let foot = 0;
        for (let step = 0; step <= n; step++) {
          let t = -Infinity;
          let f = -Infinity;
          if (step < n) {
            const i = di !== 0 ? line : step;
            const j = di !== 0 ? step : line;
            const v = grid[j * n + i]!;
            const ni = i + di;
            const nj = j + dj;
            if (v !== 0 && v !== SEA && (ni < 0 || nj < 0 || ni >= n || nj >= n || grid[nj * n + ni] !== v)) {
              const below = waterOn(ox + ni * cell, oz + nj * cell);
              if (below > -Infinity && below < surface[v]!) {
                t = surface[v]!;
                f = below;
              }
            }
          }
          if (from >= 0 && t === top && f === foot) continue;
          if (from >= 0) {
            const a = from * cell, e = step * cell;
            if (di !== 0) face((line + (di > 0 ? 1 : 0)) * cell, foot, a, 0, top - foot, 0, 0, 0, e - a);
            else face(a, foot, (line + (dj > 0 ? 1 : 0)) * cell, 0, top - foot, 0, e - a, 0, 0);
          }
          from = t > -Infinity ? step : -1;
          top = t;
          foot = f;
        }
      }
    }
  }

  /** Tile `k` put together from its parts' faces, in the parts' order, or null where it has none. */
  private assemble(k: number): Tile | null {
    const parts = this.faces[k]!, t = this.keys[k]!;
    const ox = (t % this.tilesX) * LAKE_TILE, oz = Math.floor(t / this.tilesX) * LAKE_TILE;
    let numbers = 0;
    for (const f of parts) if (f) numbers += f.length;
    const faces = numbers / FACE;
    if (faces === 0) return null;
    const box = Float64Array.of(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity);
    for (const f of parts) {
      if (!f) continue;
      for (let i = 0; i < f.length; i++) {
        box[i % 3] = Math.min(box[i % 3]!, f[i]!);
        box[(i % 3) + 3] = Math.max(box[(i % 3) + 3]!, f[i]!);
      }
    }
    const base = box[1]!;
    const up = Math.max(1, box[4]! - base) / 2;
    const bounds = { center: [ACROSS, up, ACROSS], half: [ACROSS, up, ACROSS] };
    box[0] = box[0]! + ox;
    box[2] = box[2]! + oz;
    box[3] = box[3]! + ox;
    box[5] = box[5]! + oz;
    const data = new Uint8Array(faces * 4 * VERTEX_BYTES);
    const view = new DataView(data.buffer);
    const q = (v: number, a: number): number => Math.max(-32767, Math.min(32767, Math.round(((v - bounds.center[a]!) / bounds.half[a]!) * 32767)));
    let v = 0;
    for (const f of parts) {
      if (!f) continue;
      for (let i = 0; i < f.length; i += 3, v++) {
        const o = v * VERTEX_BYTES;
        view.setInt16(o, q(f[i]!, 0), true);
        view.setInt16(o + 2, q(f[i + 1]! - base, 1), true);
        view.setInt16(o + 4, q(f[i + 2]!, 2), true);
        data[o + 6] = WATER_COLOR;
      }
    }
    return { x: ox, z: oz, data, indexCount: faces * 6, indexBytes: quadBytes(faces), base, box, bounds, slot: -1 };
  }
}
