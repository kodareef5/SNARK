// A city route for a suited flyer, drawn from a seed over what is built: streets flown and turned at their junctions, a
// stretch over a block at roof height, a gap between two buildings, and a landing on a roof or a street. Past its middle,
// at a seeded moment, the objective changes: the landing moves elsewhere, or a dinosaur comes into sight as the spot
// does it (server/flight-spot.ts). The flight lab's city family (tools/flight/city.ts) and the admin's `flyer city`
// (server/commands/flight.ts) both draw it here, so one seed is one route in both.

import { CHUNK_SIZE } from "../shared/coords.ts";
import { GATE_LAND, GATE_PASS } from "../shared/flight/course.ts";
import { Rng } from "../shared/rng.ts";
import { capsuleFree, type CollisionWorld } from "../shared/world/collide.ts";
import { castWorld, HIT_NONE, HIT_TERRAIN, rayHit } from "../shared/world/ray.ts";
import type { StructureStore } from "../shared/world/structures.ts";
import { drawSpot, type SpotDinosaur } from "./flight-spot.ts";

/** Metres of a cell of the grid the route is drawn on. */
const CELL = 2;
/** Heights over the ground the grid keeps a clearance at: the first is a low flyer's, under whose feet less stands. */
const LAYERS = [3, 9];
/** Metres kept from the edge of the ground the route is drawn on. */
const EDGE = 24;
/** Clearances from the nearest thing built, metres: a street's middle, and a leg all along it. */
const WIDE = 4.5, LANE = 2.5;
/** The most a roof crossed stands over the ground, and the most metres of it crossed: a suit climbs 40 m on a whole reserve, and boosts 110 m. */
const ROOF_MOST = 16, CROSS_MOST = 70;
/** The body the route is checked for: a person's radius and height, with a margin. */
const BODY_R = 0.5, BODY_H = 1.9;
/** The ground drawn on whole where a map is this small; else a window of WINDOW metres round the caller. */
const WHOLE = 640, WINDOW = 576;
/** Metres of the whole way, and of the way before the change. */
const WAY_LEAST = 400, WAY_MOST = 700, HALF_LEAST = 180, HALF_MOST = 450;
const DIRS = 16;
const DX = Array.from({ length: DIRS }, (_, k) => Math.sin((k / DIRS) * 2 * Math.PI));
const DZ = Array.from({ length: DIRS }, (_, k) => Math.cos((k / DIRS) * 2 * Math.PI));

export interface CityGate {
  kind: number;
  x: number;
  y: number;
  z: number;
  hw: number;
  hh: number;
  radius: number;
}

/** What a gate of a route is for. */
export type CityPart = "street" | "climb" | "roof" | "drop" | "into" | "gap" | "out" | "land";

/** The change of objective: the landing moved to (x, y, z) on a roof or a street, or a dinosaur seen. */
export type CityChange = { kind: "move"; x: number; y: number; z: number; roof: boolean } | SpotDinosaur;

export interface CityRoute {
  seed: number;
  /** Where the flyer starts in the air, its feet's height, and its heading in radians. */
  start: { x: number; y: number; z: number; yaw: number };
  gates: CityGate[];
  parts: CityPart[];
  /** The gates the way turns at by 45 degrees or more. */
  turns: number[];
  /** The change comes `delay` seconds after gate `half` is passed, or at `latest` seconds if it never is. */
  half: number;
  delay: number;
  latest: number;
  change: CityChange;
  /** Metres through every gate, and to gate `half`. */
  way: number;
  halfWay: number;
}

/** The ground a route is drawn on: each cell's terrain, the top of what is built there (-1e9 for none), its clearances. */
export class CityGrid {
  readonly x0: number;
  readonly z0: number;
  readonly cols: number;
  readonly rows: number;
  readonly ground: Float32Array;
  readonly top: Float32Array;
  /** By LAYERS: metres from the cell's middle to the nearest cell built that high, or to the window's edge less EDGE. */
  readonly clears: Float32Array[];

  constructor(w: CollisionWorld, x0: number, z0: number, sizeX: number, sizeZ: number) {
    this.x0 = x0;
    this.z0 = z0;
    this.cols = Math.floor(sizeX / CELL);
    this.rows = Math.floor(sizeZ / CELL);
    const n = this.cols * this.rows;
    this.ground = new Float32Array(n);
    this.top = new Float32Array(n);
    // Only what is built: trees and rocks are kept near players alone, so two worlds of a map would disagree on them.
    const built: CollisionWorld = { hf: w.hf, structs: w.structs };
    const edge = new Uint8Array(n);
    for (let j = 0; j < this.rows; j++) for (let i = 0; i < this.cols; i++) {
      const c = j * this.cols + i, x = x0 + (i + 0.5) * CELL, z = z0 + (j + 0.5) * CELL, g = w.hf.heightAt(x, z);
      const from = g + 250, hit = castWorld(built, x, from, z, 0, -1, 0, 300, true);
      this.ground[c] = g;
      this.top[c] = hit === HIT_NONE || hit === HIT_TERRAIN ? -1e9 : from - rayHit.t;
      edge[c] = Math.min(i, j, this.cols - 1 - i, this.rows - 1 - j) * CELL < EDGE ? 1 : 0;
    }
    this.clears = LAYERS.map((h) => this.distances((c) => edge[c] === 1 || this.top[c]! - this.ground[c]! >= h));
  }

  /** Each cell's distance to the nearest blocked one, by two passes carrying the nearest found so far. */
  private distances(blocked: (c: number) => boolean): Float32Array {
    const { cols, rows } = this, n = cols * rows, si = new Int32Array(n).fill(-1), sj = new Int32Array(n).fill(-1), d2 = new Float64Array(n).fill(Infinity);
    for (let c = 0; c < n; c++) if (blocked(c)) {
      si[c] = c % cols;
      sj[c] = Math.floor(c / cols);
      d2[c] = 0;
    }
    const take = (i: number, j: number, ni: number, nj: number): void => {
      if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) return;
      const from = nj * cols + ni, c = j * cols + i;
      if (si[from]! < 0) return;
      const d = (si[from]! - i) ** 2 + (sj[from]! - j) ** 2;
      if (d < d2[c]!) {
        d2[c] = d;
        si[c] = si[from]!;
        sj[c] = sj[from]!;
      }
    };
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        take(i, j, i - 1, j);
        take(i, j, i - 1, j - 1);
        take(i, j, i, j - 1);
        take(i, j, i + 1, j - 1);
      }
      for (let i = cols - 1; i >= 0; i--) take(i, j, i + 1, j);
    }
    for (let j = rows - 1; j >= 0; j--) {
      for (let i = cols - 1; i >= 0; i--) {
        take(i, j, i + 1, j);
        take(i, j, i + 1, j + 1);
        take(i, j, i, j + 1);
        take(i, j, i - 1, j + 1);
      }
      for (let i = 0; i < cols; i++) take(i, j, i - 1, j);
    }
    const clear = new Float32Array(n);
    for (let c = 0; c < n; c++) clear[c] = d2[c] === 0 ? 0 : d2[c] === Infinity ? 1e3 : Math.sqrt(d2[c]!) * CELL - CELL / 2;
    return clear;
  }

  cell(x: number, z: number): number {
    const i = Math.floor((x - this.x0) / CELL), j = Math.floor((z - this.z0) / CELL);
    return i < 0 || j < 0 || i >= this.cols || j >= this.rows ? -1 : j * this.cols + i;
  }

  clearAt(x: number, z: number, layer = 0): number {
    const c = this.cell(x, z);
    return c < 0 ? 0 : this.clears[layer]![c]!;
  }

  groundAt(x: number, z: number): number {
    const c = this.cell(x, z);
    return c < 0 ? 0 : this.ground[c]!;
  }

  /** The top of what is built within `r` metres of (x, z), or the ground's height where there is nothing. */
  topNear(x: number, z: number, r: number): number {
    let most = -1e9;
    for (let dz = -r; dz <= r; dz += CELL) for (let dx = -r; dx <= r; dx += CELL) {
      const c = this.cell(x + dx, z + dz);
      if (c >= 0) most = Math.max(most, this.top[c]!, this.ground[c]!);
    }
    return most;
  }

  /** Whether a flyer at layer `layer` goes from (ax, az) to (bx, bz) keeping `need` metres from anything built all the way. */
  open(ax: number, az: number, bx: number, bz: number, need: number, layer = 0): boolean {
    const d = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(d));
    for (let s = 0; s <= steps; s++) if (this.clearAt(ax + ((bx - ax) * s) / steps, az + ((bz - az) * s) / steps, layer) < need) return false;
    return true;
  }
}

interface Spot2 {
  x: number;
  z: number;
}

/** A gap between two buildings at layer `layer`: from a street at `a` through its narrowest point `g` to a street at `b`. */
interface Gap {
  a: Spot2;
  g: Spot2;
  b: Spot2;
  layer: number;
  /** Half the metres between its walls where they stand closest. */
  half: number;
}

/** A way over a block: from a street at `p` along direction `k`, over its near edge at `u` and its far edge at `d` at height `y`, down to a street at `q`. */
interface Crossing {
  p: Spot2;
  u: Spot2;
  d: Spot2;
  q: Spot2;
  k: number;
  y: number;
}

/** A grid's gaps between buildings and ways over its blocks, and by cell the stretch of streets joined at LANE it is in (-1 none). */
export interface CityPlan {
  grid: CityGrid;
  gaps: Gap[];
  crossings: Crossing[];
  joined: Int32Array;
}

/** Each cell's stretch of streets: the cells a low flyer reaches from it keeping LANE from anything built. */
function joinedOf(g: CityGrid): Int32Array {
  const clear = g.clears[0]!, n = clear.length, out = new Int32Array(n).fill(-1);
  let next = 0;
  for (let c0 = 0; c0 < n; c0++) {
    if (out[c0]! >= 0 || clear[c0]! < LANE) continue;
    const stack = [c0];
    out[c0] = next;
    while (stack.length) {
      const c = stack.pop()!, i = c % g.cols, j = (c - i) / g.cols;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ni = i + di, nj = j + dj, m = nj * g.cols + ni;
        if (ni >= 0 && nj >= 0 && ni < g.cols && nj < g.rows && out[m]! < 0 && clear[m]! >= LANE) {
          out[m] = next;
          stack.push(m);
        }
      }
    }
    next++;
  }
  return out;
}

/** A gap's gate: a body's middle this high over the ground at each layer, give or take GAP_HH. */
const gapHeight = (layer: number): number => (layer === 0 ? 4.5 : LAYERS[layer]! + 2.5);
const GAP_HH = 1.2;
/** Metres between the walls of a gap at most, low and higher up. */
const GAP_LOW = 16, GAP_HIGH = 20;

/**
 * The gaps: at each layer, a passage clear 15 m either way of a point, with walls on both sides no more than GAP_LOW
 * (GAP_HIGH higher up) apart for 6 m together and standing a metre over the gate; its gate set between the walls where
 * they stand closest, its ends where a low flyer comes in and goes out, each way through.
 */
function gapsOf(g: CityGrid): Gap[] {
  const out: Gap[] = [];
  for (let layer = 0; layer < LAYERS.length; layer++) {
    const wall = gapHeight(layer) + GAP_HH + 1, most = layer === 0 ? GAP_LOW : GAP_HIGH;
    for (let j = 0; j < g.rows; j += 3) for (let i = 0; i < g.cols; i += 3) {
      if (g.clears[layer]![j * g.cols + i]! < LANE) continue;
      const x = g.x0 + (i + 0.5) * CELL, z = g.z0 + (j + 0.5) * CELL;
      for (let k = 0; k < DIRS / 2; k++) {
        const at = (d: number): [number, number] => [x + DX[k]! * d, z + DZ[k]! * d];
        let least = Infinity;
        for (let d = -15; d <= 15 && least >= LANE; d++) least = Math.min(least, g.clearAt(...at(d), layer));
        // Too narrow to fly, or too wide anywhere along it for walls `most` apart.
        if (least < LANE || least > most / 2 + CELL) continue;
        // Metres to the first thing built that high across the way at d on side s, if it stands as high as a wall; else none.
        const side = (d: number, s: number): number => {
          const [px, pz] = at(d);
          for (let r = 1; r <= most; r++) {
            const cc = g.cell(px + DZ[k]! * s * r, pz - DX[k]! * s * r);
            if (cc >= 0 && g.top[cc]! - g.ground[cc]! >= LAYERS[layer]!) return g.top[cc]! - g.ground[cc]! >= wall ? r : Infinity;
          }
          return Infinity;
        };
        let best = Infinity, bestAt = 0, shift = 0, run = 0, walled = 0;
        for (let d = -15; d <= 15; d++) {
          const l = side(d, -1), r = side(d, 1);
          if (l + r > most) {
            run = 0;
            continue;
          }
          walled = Math.max(walled, ++run);
          if (l + r < best) [best, bestAt, shift] = [l + r, d, (r - l) / 2];
        }
        if (walled < 5) continue;
        const gx = x + DX[k]! * bestAt + DZ[k]! * shift, gz = z + DZ[k]! * bestAt - DX[k]! * shift;
        // One gap a passage: another within 30 m along the same way is the same gap.
        if (out.some((q) => q.layer === layer && Math.hypot(q.g.x - gx, q.g.z - gz) < 30 && turnOf(q.b.x - q.a.x, q.b.z - q.a.z, DX[k]!, DZ[k]!) % 180 < 30)) continue;
        // Each end 12 to 40 m from the gate, where a low flyer is in the street, the passage clear at its layer all the way.
        const end = (s: number): Spot2 | null => {
          for (let d = 12; d <= 40; d++) {
            const ex = gx + DX[k]! * s * d, ez = gz + DZ[k]! * s * d;
            if (g.clearAt(ex, ez, layer) < LANE) return null;
            if (g.clearAt(ex, ez) >= LANE + 1 && g.open(gx, gz, ex, ez, LANE, layer)) return { x: ex, z: ez };
          }
          return null;
        };
        const a = end(-1), b = end(1);
        if (!a || !b) continue;
        out.push({ a, g: { x: gx, z: gz }, b, layer, half: best / 2 }, { a: b, g: { x: gx, z: gz }, b: a, layer, half: best / 2 });
      }
    }
  }
  return out;
}

/**
 * The ways over a block: from a street a line that meets something built within 30 m, crosses 20 to CROSS_MOST metres of it
 * standing 6 to ROOF_MOST metres over the ground (courtyards and all) and comes down into a street 8 m wide or more.
 */
function crossingsOf(g: CityGrid): Crossing[] {
  const out: Crossing[] = [], kept = new Set<string>();
  for (let j = 0; j < g.rows; j += 4) for (let i = 0; i < g.cols; i += 4) {
    const c = j * g.cols + i;
    if (g.clears[0]![c]! < WIDE) continue;
    const x = g.x0 + (i + 0.5) * CELL, z = g.z0 + (j + 0.5) * CELL;
    for (let k = 0; k < DIRS; k++) {
      const at = (s: number): [number, number] => [x + DX[k]! * s, z + DZ[k]! * s];
      const built = (s: number): boolean => {
        const cc = g.cell(...at(s));
        return cc < 0 || g.top[cc]! - g.ground[cc]! >= LAYERS[0]!;
      };
      let s = 0;
      while (s < 30 && !built(s + 1)) s++;
      if (s >= 30 || s < 3) continue;
      const enter = s + 1;
      let top = -1e9, wide = 0;
      for (s = enter; s < enter + 160 && wide < 8 && g.cell(...at(s)) >= 0; s++) {
        top = Math.max(top, g.topNear(...at(s), 2));
        wide = g.clearAt(...at(s)) >= WIDE ? wide + 1 : 0;
      }
      const leave = s - wide, long = leave - enter, ground = g.groundAt(...at(enter));
      if (wide < 8 || long < 20 || long > CROSS_MOST || top - ground > ROOF_MOST || top - ground < 6) continue;
      const [qx, qz] = at(leave + 8);
      if (g.clearAt(qx, qz) < LANE || !g.open(x, z, ...at(enter - 3), LANE)) continue;
      const [ux, uz] = at(enter - 3), [dx, dz] = at(leave + 2);
      const key = `${Math.round(ux / 10)},${Math.round(uz / 10)},${k}`;
      if (kept.has(key)) continue;
      kept.add(key);
      out.push({ p: { x, z }, u: { x: ux, z: uz }, d: { x: dx, z: dz }, q: { x: qx, z: qz }, k, y: top + 4.5 });
    }
  }
  return out;
}

const plans = new WeakMap<StructureStore, Map<string, { count: number; plan: CityPlan }>>();

/** The ground a route about (x, z) is drawn on: a small map whole, else a window round the point, on chunk lines. */
function windowOf(w: CollisionWorld, x: number, z: number): [number, number, number, number] {
  const sx = w.hf.sizeX, sz = w.hf.sizeZ;
  if (sx <= WHOLE && sz <= WHOLE) return [0, 0, sx, sz];
  const at = (v: number, size: number) => Math.max(0, Math.min(size - WINDOW, Math.round((v - WINDOW / 2) / CHUNK_SIZE) * CHUNK_SIZE));
  return [at(x, sx), at(z, sz), Math.min(WINDOW, sx), Math.min(WINDOW, sz)];
}

/** The gaps and the ways over blocks of the ground about (x, z), found once while nothing is built or taken there. */
export function cityPlan(w: CollisionWorld, x = 0, z = 0): CityPlan {
  const [x0, z0, sx, sz] = windowOf(w, x, z), key = `${x0},${z0},${sx},${sz}`;
  let byWindow = plans.get(w.structs);
  if (!byWindow) plans.set(w.structs, (byWindow = new Map()));
  const had = byWindow.get(key);
  if (had && had.count === w.structs.count) return had.plan;
  const grid = new CityGrid(w, x0, z0, sx, sz);
  const plan = { grid, gaps: gapsOf(grid), crossings: crossingsOf(grid), joined: joinedOf(grid) };
  byWindow.set(key, { count: w.structs.count, plan });
  return plan;
}

/** Degrees between headings (ax, az) and (bx, bz), 0 to 180. */
function turnOf(ax: number, az: number, bx: number, bz: number): number {
  const a = Math.atan2(ax, az), b = Math.atan2(bx, bz);
  return Math.abs((Math.atan2(Math.sin(b - a), Math.cos(b - a)) * 180) / Math.PI);
}

/** A step's price over the metres it covers: dearer near walls, so a way keeps to a street's middle; and dearer where the route has been. */
const NEAR_WALL = 6, BEEN = 30;

/** The cheapest way along the streets from one point to another, kept LANE from anything built, its cells' middles in order; null for none. */
function streetWay(g: CityGrid, ax: number, az: number, bx: number, bz: number, been: Uint8Array, shut: Uint8Array | null = null): Spot2[] | null {
  const clear = g.clears[0]!, n = clear.length, from = g.cell(ax, az), to = g.cell(bx, bz);
  if (from < 0 || to < 0 || clear[from]! < LANE || clear[to]! < LANE) return null;
  const cost = new Float64Array(n).fill(Infinity), back = new Int32Array(n).fill(-1);
  const heap: number[] = [], key: number[] = [];
  const pushHeap = (c: number, v: number): void => {
    heap.push(c);
    key.push(v);
    for (let i = heap.length - 1; i > 0; ) {
      const up = (i - 1) >> 1;
      if (key[up]! <= key[i]!) break;
      [heap[up], heap[i]] = [heap[i]!, heap[up]!];
      [key[up], key[i]] = [key[i]!, key[up]!];
      i = up;
    }
  };
  const popHeap = (): number => {
    const top = heap[0]!, lastC = heap.pop()!, lastK = key.pop()!;
    if (heap.length) {
      heap[0] = lastC;
      key[0] = lastK;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && key[l]! < key[m]!) m = l;
        if (r < heap.length && key[r]! < key[m]!) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        [key[m], key[i]] = [key[i]!, key[m]!];
        i = m;
      }
    }
    return top;
  };
  cost[from] = 0;
  pushHeap(from, 0);
  const cols = g.cols;
  while (heap.length) {
    const c = popHeap();
    if (c === to) break;
    const i = c % cols, j = (c - i) / cols, here = cost[c]!;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= cols || nj >= g.rows) continue;
      const m = nj * cols + ni, cl = clear[m]!;
      if (cl < LANE || shut?.[m]) continue;
      const step = (di && dj ? Math.SQRT2 : 1) * CELL, v = here + step * (1 + NEAR_WALL / cl + (been[m] ? BEEN : 0));
      if (v < cost[m]!) {
        cost[m] = v;
        back[m] = c;
        pushHeap(m, v);
      }
    }
  }
  if (back[to]! < 0 && to !== from) return null;
  const cells: number[] = [];
  for (let c = to; c >= 0; c = back[c]!) cells.push(c);
  cells.reverse();
  return cells.map((c) => ({ x: g.x0 + ((c % cols) + 0.5) * CELL, z: g.z0 + (Math.floor(c / cols) + 0.5) * CELL }));
}

/** A way's corners: from each point on to the farthest it sees with LANE clear, no further than 200 m; small bends folded in. */
function corners(g: CityGrid, way: readonly Spot2[]): Spot2[] {
  const out = [way[0]!];
  for (let i = 0; i < way.length - 1; ) {
    let j = i + 1;
    while (j + 1 < way.length && Math.hypot(way[j + 1]!.x - way[i]!.x, way[j + 1]!.z - way[i]!.z) <= 200 && g.open(way[i]!.x, way[i]!.z, way[j + 1]!.x, way[j + 1]!.z, LANE)) j++;
    out.push(way[j]!);
    i = j;
  }
  // A bend under 15 degrees whose neighbours see each other is no corner.
  for (let i = 1; i + 1 < out.length; ) {
    const a = out[i - 1]!, b = out[i]!, c = out[i + 1]!;
    if (turnOf(b.x - a.x, b.z - a.z, c.x - b.x, c.z - b.z) < 15 && g.open(a.x, a.z, c.x, c.z, LANE) && Math.hypot(c.x - a.x, c.z - a.z) <= 200) out.splice(i, 1);
    else i++;
  }
  return out;
}

interface Point {
  x: number;
  y: number;
  z: number;
  part: CityPart | "start";
  hw: number;
  hh: number;
}

/** A route being drawn: its points so far, the start first, and the cells its streets have been through. */
class Draft {
  readonly pts: Point[] = [];
  readonly g: CityGrid;
  readonly been: Uint8Array;
  constructor(g: CityGrid) {
    this.g = g;
    this.been = new Uint8Array(g.clears[0]!.length);
  }
  get last(): Point {
    return this.pts[this.pts.length - 1]!;
  }
  way(): number {
    let d = 0;
    for (let i = 1; i < this.pts.length; i++) d += Math.hypot(this.pts[i]!.x - this.pts[i - 1]!.x, this.pts[i]!.y - this.pts[i - 1]!.y, this.pts[i]!.z - this.pts[i - 1]!.z);
    return d;
  }
  /** The heading into the last point; none at the start. */
  heading(): [number, number] | null {
    const a = this.pts[this.pts.length - 2], b = this.last;
    return a ? [b.x - a.x, b.z - a.z] : null;
  }
  /** The turn at the last point onto a leg toward (x, z); 0 at the start. */
  turnTo(x: number, z: number): number {
    const a = this.pts[this.pts.length - 2], b = this.last;
    return a ? turnOf(b.x - a.x, b.z - a.z, x - b.x, z - b.z) : 0;
  }
  push(x: number, y: number, z: number, part: CityPart | "start", hw = 3, hh = 3): void {
    this.pts.push({ x, y, z, part, hw, hh });
  }
  /** A low gate in a street at (x, z): a body's middle 4 to 7 m over the ground, as wide as the street lets it be. */
  street(rng: Rng, x: number, z: number, part: CityPart = "street"): void {
    this.push(x, this.g.groundAt(x, z) + rng.range(4, 7), z, part, Math.max(2, Math.min(6, this.g.clearAt(x, z) - 1)), 3);
  }
  /** Along the streets from the last point to (x, z), not through cells `shut`, a gate at each corner and none at the end; false where there is no way or it turns back on itself. */
  streets(rng: Rng, x: number, z: number, shut: Uint8Array | null = null): boolean {
    const way = streetWay(this.g, this.last.x, this.last.z, x, z, this.been, shut);
    if (!way) return false;
    const c = corners(this.g, way);
    // A corner a few metres short of the end bends the way in by chance: it goes where the corner before sees the end.
    while (c.length > 2 && Math.hypot(x - c[c.length - 2]!.x, z - c[c.length - 2]!.z) < 12 && this.g.open(c[c.length - 3]!.x, c[c.length - 3]!.z, x, z, LANE)) c.splice(c.length - 2, 1);
    if (c.length >= 2 && this.turnTo(c[1]!.x, c[1]!.z) > 135) return false;
    for (const q of way) {
      // The street's whole width counts as been along, so the route does not fly back up it.
      for (let dz = -6; dz <= 6; dz += CELL) for (let dx = -6; dx <= 6; dx += CELL) {
        const cell = this.g.cell(q.x + dx, q.z + dz);
        if (cell >= 0) this.been[cell] = 1;
      }
    }
    for (let i = 1; i + 1 < c.length; i++) {
      if (this.turnTo(c[i]!.x, c[i]!.z) > 135) return false;
      this.street(rng, c[i]!.x, c[i]!.z);
    }
    return c.length < 2 || this.turnTo(x, z) <= 135;
  }
}

/** A flat roof 6 m across at (x, z), 6 to 40 m up, where a body fits: its top, else NaN. */
function roofAt(w: CollisionWorld, g: CityGrid, x: number, z: number): number {
  const c = g.cell(x, z);
  if (c < 0) return NaN;
  const top = g.top[c]!, ground = g.ground[c]!;
  if (top - ground < 6 || top - ground > 40) return NaN;
  for (let dz = -CELL; dz <= CELL; dz += CELL) for (let dx = -CELL; dx <= CELL; dx += CELL) {
    const k = g.cell(x + dx, z + dz);
    if (k < 0 || Math.abs(g.top[k]! - top) > 0.4) return NaN;
  }
  // Solid under the whole of a body's feet: a ruin's top is beams with holes between as often as a floor.
  const built = { hf: w.hf, structs: w.structs };
  for (let dz = -0.75; dz <= 0.75; dz += 0.25) for (let dx = -0.75; dx <= 0.75; dx += 0.25) {
    const hit = castWorld(built, x + dx, top + 1, z + dz, 0, -1, 0, 3, true);
    if (hit === HIT_NONE || hit === HIT_TERRAIN || Math.abs(top + 1 - rayHit.t - top) > 0.3) return NaN;
  }
  return capsuleFree(built, x, top + 0.05, z, BODY_R, BODY_H) ? top : NaN;
}

/** A place to land `near` to `far` metres from (x, z), on a roof or in a street as `roof` says, open to the sky; `away` keeps it that far off a point. */
function landing(rng: Rng, w: CollisionWorld, g: CityGrid, x: number, z: number, near: number, far: number, roof: boolean, away?: [number, number, number]): [number, number, number] | null {
  const built = { hf: w.hf, structs: w.structs };
  for (let tries = 0; tries < 400; tries++) {
    const a = rng.float() * 2 * Math.PI, r = rng.range(near, far), px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
    if (away && Math.hypot(px - away[0], pz - away[1]) < away[2]) continue;
    if (roof) {
      const top = roofAt(w, g, px, pz);
      if (top === top) return [px, top, pz];
    } else if (g.clearAt(px, pz) >= WIDE && capsuleFree(built, px, w.hf.heightAt(px, pz) + 0.05, pz, BODY_R, BODY_H)) return [px, w.hf.heightAt(px, pz), pz];
  }
  return null;
}

/** A street point `near` to `far` metres from (x, z) in a seeded direction, within 100 degrees of `ahead` if given, joined to it by the streets; null after many tries. */
function streetNear(rng: Rng, p: CityPlan, x: number, z: number, near: number, far: number, ahead: [number, number] | null = null): Spot2 | null {
  const g = p.grid, from = p.joined[g.cell(x, z)] ?? -1;
  for (let tries = 0; tries < 200; tries++) {
    const a = rng.float() * 2 * Math.PI, r = rng.range(near, far), px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r, c = g.cell(px, pz);
    if (ahead && turnOf(ahead[0], ahead[1], px - x, pz - z) > 100) continue;
    if (c >= 0 && g.clears[0]![c]! >= WIDE && p.joined[c] === from) return { x: px, z: pz };
  }
  return null;
}

/** Whether a body flies the straight line from `a` to `b` (feet) free of anything built. */
function lineFree(w: CollisionWorld, a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): boolean {
  const built = { hf: w.hf, structs: w.structs }, d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), steps = Math.max(1, Math.ceil(d));
  for (let s = 0; s <= steps; s++) {
    const f = s / steps;
    if (!capsuleFree(built, a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f, BODY_R, BODY_H)) return false;
  }
  return true;
}

/** Seeds of city routes start here, apart from every other draw. */
const CITY_SEED = 7_340_000;

/** Over crossing `c` from the last point: along the streets to its start, a climb to the near edge, over to the far edge, down into the street. */
function overBlock(rng: Rng, d: Draft, c: Crossing): boolean {
  const g = d.g;
  if (!d.streets(rng, c.p.x, c.p.z)) return false;
  // The way in turns onto the crossing at its start, unless the route is already heading over.
  if (Math.hypot(c.p.x - d.last.x, c.p.z - d.last.z) > 3) d.street(rng, c.p.x, c.p.z);
  if (d.turnTo(c.u.x, c.u.z) > 135) return false;
  // The climb begins on the way in: the last point is raised to a slope it can fly.
  const from = d.last;
  from.y = Math.max(from.y, c.y - 0.8 * Math.hypot(c.u.x - from.x, c.u.z - from.z));
  d.push(c.u.x, c.y, c.u.z, "climb", 5, 2.5);
  d.push(c.d.x, c.y, c.d.z, "roof", 5, 2.5);
  d.push(c.q.x, Math.max(g.groundAt(c.q.x, c.q.z) + 5, c.y - 0.9 * Math.hypot(c.q.x - c.d.x, c.q.z - c.d.z)), c.q.z, "drop", Math.max(2, Math.min(5, g.clearAt(c.q.x, c.q.z) - 1)), 3);
  return true;
}

/** Through gap `q` from the last point: along the streets to its mouth, its narrowest point, and out the far end. */
function throughGap(rng: Rng, d: Draft, q: Gap): boolean {
  const g = d.g, shut = new Uint8Array(g.clears[0]!.length);
  // The way to the mouth comes along the street, not through the gap from its far end.
  const len = Math.hypot(q.b.x - q.a.x, q.b.z - q.a.z), ux = (q.b.x - q.a.x) / len, uz = (q.b.z - q.a.z) / len;
  for (let s = 4; s <= len; s += 1) for (let r = -(q.half + 3); r <= q.half + 3; r += 1) {
    const c = g.cell(q.a.x + ux * s + uz * r, q.a.z + uz * s - ux * r);
    if (c >= 0) shut[c] = 1;
  }
  if (!d.streets(rng, q.a.x, q.a.z, shut)) return false;
  const y = g.groundAt(q.g.x, q.g.z) + gapHeight(q.layer), hw = Math.max(1, q.half - 1.5);
  if (q.layer === 0) d.street(rng, q.a.x, q.a.z, "into");
  else d.push(q.a.x, y, q.a.z, "into", Math.max(2, Math.min(5, g.clearAt(q.a.x, q.a.z) - 1)), 3);
  if (d.turnTo(q.g.x, q.g.z) > 110) return false;
  // A gap above the lowest layer is flown at its height, over the lower roofs: the way in climbs to it.
  if (q.layer > 0) {
    const from = d.pts[d.pts.length - 2]!;
    from.y = Math.max(from.y, y - 0.8 * Math.hypot(q.a.x - from.x, q.a.z - from.z));
  }
  d.push(q.g.x, y, q.g.z, "gap", hw, GAP_HH);
  d.push(q.b.x, q.layer === 0 ? g.groundAt(q.b.x, q.b.z) + 5 : y, q.b.z, "out", Math.max(2, Math.min(5, g.clearAt(q.b.x, q.b.z) - 1)), 3);
  return true;
}

/** One try at a route: null where the draw ran into a dead end. */
function drawOnce(rng: Rng, w: CollisionWorld, p: CityPlan, seed: number): CityRoute | null {
  const g = p.grid, d = new Draft(g);
  if (p.gaps.length === 0 || p.crossings.length === 0) return null;
  // A gap, and a way over a block 40 to 160 m on from it or before it, in a seeded order.
  const gap = p.gaps[rng.int(p.gaps.length)]!, gapFirst = rng.int(2) === 0;
  const joined = (q: Spot2): number => p.joined[g.cell(q.x, q.z)] ?? -1;
  // The second lies ahead of the way out of the first, not back past it.
  const near = p.crossings.filter((c) => {
    const [from, to, out] = gapFirst ? [gap.b, c.p, [gap.b.x - gap.g.x, gap.b.z - gap.g.z]] : [c.q, gap.a, [c.q.x - c.d.x, c.q.z - c.d.z]];
    const apart = Math.hypot(to.x - from.x, to.z - from.z);
    return apart >= 40 && apart <= 160 && turnOf(out[0]!, out[1]!, to.x - from.x, to.z - from.z) <= 100 && joined(from) >= 0 && joined(from) === joined(to);
  });
  if (near.length === 0) return null;
  const cross = near[rng.int(near.length)]!, first = gapFirst ? gap.a : cross.p;
  // The start: 50 to 130 m off the first of them, a street or two away.
  const s = streetNear(rng, p, first.x, first.z, 50, 130);
  if (!s) return null;
  d.push(s.x, g.groundAt(s.x, s.z) + rng.range(3, 6), s.z, "start");
  for (const feature of gapFirst ? [() => throughGap(rng, d, gap), () => overBlock(rng, d, cross)] : [() => overBlock(rng, d, cross), () => throughGap(rng, d, gap)]) {
    if (!feature()) return null;
  }
  const half = d.pts.length - 2, halfWay = d.way();
  if (halfWay < HALF_LEAST || halfWay > HALF_MOST) return null;
  // On along the streets about as far again, to a landing on a roof or in a street.
  const rest = Math.min(WAY_MOST - 40, Math.max(WAY_LEAST + 20, halfWay * rng.range(1.8, 2.2))) - halfWay;
  const e = streetNear(rng, p, d.last.x, d.last.z, rest * 0.5, rest * 0.85, d.heading());
  if (!e || !d.streets(rng, e.x, e.z)) return null;
  const roof = rng.int(2) === 0, built = { hf: w.hf, structs: w.structs };
  if (roof) {
    const end = d.last, at = landing(rng, w, g, e.x, e.z, 10, 40, true);
    if (!at) return null;
    d.street(rng, e.x, e.z);
    // Nothing on the way there stands higher than a few metres over the roof.
    const steps = Math.ceil(Math.hypot(at[0] - e.x, at[2] - e.z));
    for (let k = 1; k < steps; k++) if (g.topNear(e.x + ((at[0] - e.x) * k) / steps, e.z + ((at[2] - e.z) * k) / steps, 1) > at[1] + 3) return null;
    if (d.pts.length > 2 && end === d.last) return null;
    d.push(at[0], at[1], at[2], "land", 2, 2);
  } else {
    if (!capsuleFree(built, e.x, w.hf.heightAt(e.x, e.z) + 0.05, e.z, BODY_R, BODY_H)) return null;
    d.push(e.x, w.hf.heightAt(e.x, e.z), e.z, "land", 2, 2);
  }
  const way = d.way();
  if (way < WAY_LEAST || way > WAY_MOST) return null;
  // Every leg but the last onto a roof is flown free of anything built along its straight line: a gate's height is a body's middle.
  const feet = (q: Point) => ({ x: q.x, y: q.part === "start" || q.part === "land" ? q.y : q.y - BODY_H / 2, z: q.z });
  for (let i = 1; i < d.pts.length; i++) if (!(roof && i === d.pts.length - 1) && !lineFree(w, feet(d.pts[i - 1]!), feet(d.pts[i]!))) return null;
  const gates: CityGate[] = d.pts.slice(1).map((q) => ({ kind: q.part === "land" ? GATE_LAND : GATE_PASS, x: q.x, y: q.y, z: q.z, hw: q.hw, hh: q.hh, radius: q.part === "land" ? (roof ? 2 : 3) : 0 }));
  const turns: number[] = [];
  for (let i = 0; i + 1 < gates.length; i++) {
    const prev = d.pts[i]!, q = gates[i]!, next = gates[i + 1]!;
    if (turnOf(q.x - prev.x, q.z - prev.z, next.x - q.x, next.z - q.z) >= 45) turns.push(i);
  }
  // Streets turned at junctions before the change, and after it.
  const streetTurns = turns.filter((i) => d.pts[i + 1]!.part === "street");
  if (streetTurns.filter((i) => i <= half).length < 1 || streetTurns.filter((i) => i > half).length < 1 || turns.length < 4) return null;
  // Odd seeds move the landing; even ones bring a dinosaur, a threat and a quarry by turns.
  let change: CityChange;
  const mid = gates[half]!, last = gates[gates.length - 1]!;
  if (seed % 2 === 1) {
    const toRoof = rng.int(2) === 0;
    const at = landing(rng, w, g, mid.x, mid.z, 110, 220, toRoof, [last.x, last.z, 90]);
    if (!at) return null;
    change = { kind: "move", x: at[0], y: at[1], z: at[2], roof: toRoof };
  } else change = drawSpot(rng, seed % 4 === 2 ? "threat" : "quarry", rng.int(2) === 0);
  const start = d.pts[0]!, r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    seed, start: { x: r2(start.x), y: r2(start.y), z: r2(start.z), yaw: r2(Math.atan2(d.pts[1]!.x - start.x, d.pts[1]!.z - start.z)) },
    gates: gates.map((q) => ({ ...q, x: r2(q.x), y: r2(q.y), z: r2(q.z), hw: r2(q.hw), hh: r2(q.hh) })),
    parts: d.pts.slice(1).map((q) => q.part as CityPart), turns, half,
    // A second or two after the middle's gate is passed, or at a slow flyer's pace to it if it never is.
    delay: r2(rng.range(1, 2.5)), latest: r2(halfWay / 4 + 10),
    change, way: Math.round(way), halfWay: Math.round(halfWay),
  };
}

/** The route of `seed` over the ground about (x, z), or why there is none. */
export function drawCity(w: CollisionWorld, seed: number, x = 0, z = 0): CityRoute | string {
  const p = cityPlan(w, x, z);
  if (p.gaps.length === 0 || p.crossings.length === 0) return "no gaps or blocks here to fly";
  const rng = new Rng(CITY_SEED + seed);
  for (let tries = 0; tries < 1500; tries++) {
    const r = drawOnce(rng, w, p, seed);
    if (r) return r;
  }
  return "no route found through these streets";
}
