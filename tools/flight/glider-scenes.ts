// The glider lab's scenes: each a civilian carrying a frond glider, high up with its glider folded, a course and a time
// limit, every measure drawn from its seed. A family has one thing that makes the flying hard. A scene is plain data, so
// it prints, saves and replays alike; tools/flight/glider-lab.ts builds and plays it. Every scene has a way: what the
// glider's measured envelope (tools/flight/glider-envelope.ts) can fly, and in the streets one a planner found.

import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { GATE_LAND, GATE_PASS } from "../../shared/flight/course.ts";
import { gliderEnvelope, heightFor as heightOf, reachOf } from "../../shared/flight/glider-measure.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { Rng } from "../../shared/rng.ts";
import { capsuleFree, groundUnder } from "../../shared/world/collide.ts";
import { castWorld, rayHit } from "../../shared/world/ray.ts";
import { miamiSlice } from "../../tests/fixtures/cityslice.ts";
import { lab } from "../decide/world.ts";
import type { GateSpec, Piece } from "./scenes.ts";

export interface GliderScene {
  family: string;
  seed: number;
  map: { kind: "flat" | "miami"; chunks: number };
  pieces: Piece[];
  /** Where it starts, `y` metres over the ground there, its glider folded, still, facing `yaw`. */
  start: { x: number; y: number; z: number; yaw: number };
  /** Stamina points it starts with. */
  stamina: number;
  gates: GateSpec[];
  /** Ticks the scene is played for at most, seconds of its way at trim (the bound), and the level metres of the way. */
  limit: number;
  bound: number;
  way: number;
  /** For a goal out of reach: metres from it the best glide comes down, and the metres more a play may come down. */
  ideal?: number;
  slack?: number;
}

export const GLIDER_FAMILIES = ["range", "streets", "roof", "dive", "far", "tired", "steep"] as const;
export type GliderFamily = (typeof GLIDER_FAMILIES)[number];

/** Seeds of each family start here, so two families never share a scene's seed. */
const FAMILY_SEED = 7_000_000;
/** How a civilian glides on the core content as it is, measured once: the scenes are drawn for it, whatever a play then tunes. */
const ENV = gliderEnvelope(coreRegistry().move[coreRegistry().index.get("core:civilian")!]!);
export const RATIO = ENV.ratio;

/** Level metres a glide from still reaches from `h` metres up. */
export function reach(h: number): number {
  return reachOf(ENV, h);
}

/** Metres up a glide from still needs to reach `d` level metres off: the inverse of `reach`. */
export function heightFor(d: number): number {
  return heightOf(ENV, d);
}

/** A local frame: metres along the way (`f`) and to its left (`l`), from an origin, the way at angle `a` (0 is +z). */
class Frame {
  readonly x0: number;
  readonly z0: number;
  readonly fx: number;
  readonly fz: number;
  constructor(x0: number, z0: number, a: number) {
    this.x0 = x0;
    this.z0 = z0;
    this.fx = Math.sin(a);
    this.fz = Math.cos(a);
  }
  x(f: number, l: number): number { return this.x0 + this.fx * f - this.fz * l; }
  z(f: number, l: number): number { return this.z0 + this.fz * f + this.fx * l; }
  get yaw(): number { return Math.atan2(this.fx, this.fz); }
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** The scene of `family` drawn from `seed`. */
export function gliderScene(family: GliderFamily, seed: number): GliderScene {
  const rng = new Rng(FAMILY_SEED * (GLIDER_FAMILIES.indexOf(family) + 1) + seed);
  return MAKERS[family](rng, seed);
}

export function gliderScenes(families: readonly GliderFamily[], n: number, first = 1): GliderScene[] {
  const out: GliderScene[] = [];
  for (const f of families) for (let k = 0; k < n; k++) out.push(gliderScene(f, first + k));
  return out;
}

/** A frame on flat ground of `chunks` with its way starting 40 m in from an edge, along a quarter turn, and a scene on it. */
function flat(family: string, seed: number, rng: Rng, chunks = 8): { fr: Frame; s: GliderScene } {
  const side = chunks * CHUNK_SIZE, q = rng.int(4);
  const a = (q * Math.PI) / 2, fx = Math.round(Math.sin(a)), fz = Math.round(Math.cos(a));
  const fr = new Frame(side / 2 - fx * (side / 2 - 40), side / 2 - fz * (side / 2 - 40), a);
  // It starts facing up to a right angle off the way, so that it turns first.
  const yaw = fr.yaw + rng.range(-1.5, 1.5);
  return { fr, s: { family, seed, map: { kind: "flat", chunks }, pieces: [], start: { x: fr.x(0, 0), y: 0, z: fr.z(0, 0), yaw }, stamina: 100, gates: [], limit: 0, bound: 0, way: 0 } };
}

/** The way through the gates in level metres, its bound at trim, and a limit of three times it and `more` seconds. */
function finish(s: GliderScene, more = 10): GliderScene {
  let way = 0, x = s.start.x, z = s.start.z;
  for (const g of s.gates) {
    way += Math.hypot(g.x - x, g.z - z);
    x = g.x;
    z = g.z;
  }
  s.way = round(way);
  s.bound = round(way / 10);
  s.limit = Math.round((3 * s.bound + more) * TICK_RATE);
  return s;
}

const land = (x: number, y: number, z: number, radius: number): GateSpec => ({ kind: GATE_LAND, x, y, z, hw: 2, hh: 2, radius });

const MAKERS: Record<GliderFamily, (rng: Rng, seed: number) => GliderScene> = {
  // From a height to a landing near the edge of its reach, over open ground.
  range(rng, seed) {
    const { fr, s } = flat("range", seed, rng);
    const h = rng.range(15, 50), d = reach(h) * rng.range(0.7, 0.9), l = rng.range(-0.2, 0.2) * d;
    s.start.y = h;
    s.gates = [land(fr.x(d, l), 0, fr.z(d, l), 3)];
    return finish(s);
  },

  // Between the Miami slice's buildings, by a way a planner found, through gates at its bends, to a landing in a street.
  streets(rng, seed) {
    return streets(rng, seed);
  },

  // A landing on a small roof: the flare's timing is the test.
  roof(rng, seed) {
    const { fr, s } = flat("roof", seed, rng);
    const k = 2 + rng.int(2), storeys = 1 + rng.int(5), top = 2 * storeys;
    const d = rng.range(25, 60), l = rng.range(-10, 10);
    const cx = fr.x(d, l), cz = fr.z(d, l);
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) for (let r = 0; r < storeys; r++) {
      s.pieces.push({ id: "core:block", x: cx + 2 * i - (k - 1), y: 1 + 2 * r, z: cz + 2 * j - (k - 1), yaw: 0 });
    }
    // The roof lies at a half to most of its reach.
    s.start.y = top + heightFor(d / rng.range(0.5, 0.85));
    s.gates = [land(cx, top, cz, k - 0.7)];
    return finish(s);
  },

  // A dive: under a deck too low for a glide from that height, then floated level to a landing beyond it; or over a wall
  // kept high for, then down to a landing close behind it.
  dive(rng, seed) {
    const { fr, s } = flat("dive", seed, rng);
    const at = rng.range(25, 40), l = rng.range(-3, 3);
    if (seed % 2 === 1) {
      const under = rng.range(3, 4.5), wide = 15 + 3 * rng.int(4), storeys = 2 + rng.int(2);
      for (let x = -wide / 2 + 1.5; x <= wide / 2 - 1.5 + 1e-6; x += 3) s.pieces.push({ id: "core:ceiling", x: fr.x(at, x), y: under + 0.1, z: fr.z(at, x), yaw: fr.yaw });
      for (let x = -wide / 2 + 1.5; x <= wide / 2 - 1.5 + 1e-6; x += 3) for (let r = 0; r < storeys; r++) s.pieces.push({ id: "core:wall", x: fr.x(at, x), y: under + 0.2 + 1.5 + 3 * r, z: fr.z(at, x), yaw: fr.yaw });
      for (const x of [-wide / 2 - 0.3, wide / 2 + 0.3]) s.pieces.push({ id: "core:pillar", x: fr.x(at, x), y: 3, z: fr.z(at, x), yaw: 0 });
      // From this height a glide at trim comes to the deck well above the opening under it.
      s.start.y = under + (at / RATIO) * rng.range(1.7, 2.4);
      const beyond = at + rng.range(9, 16);
      s.gates = [
        { kind: GATE_PASS, x: fr.x(at, l), y: under / 2, z: fr.z(at, l), hw: 2, hh: under / 2 - 0.05, radius: 0 },
        land(fr.x(beyond, l), 0, fr.z(beyond, l), 3),
      ];
    } else {
      const storeys = 2 + rng.int(2), top = 3 * storeys, half = 20;
      for (let x = -half + 1.5; x <= half - 1.5 + 1e-6; x += 3) for (let r = 0; r < storeys; r++) s.pieces.push({ id: "core:wall", x: fr.x(at, x), y: 1.5 + 3 * r, z: fr.z(at, x), yaw: fr.yaw });
      // Enough to clear the wall with a little to spare, and a landing close behind it.
      s.start.y = top + 1.6 + heightFor(at) * rng.range(1.1, 1.3);
      const behind = at + rng.range(7, 14);
      s.gates = [
        { kind: GATE_PASS, x: fr.x(at, l), y: top + 2.7, z: fr.z(at, l), hw: 4, hh: 1.5, radius: 0 },
        land(fr.x(behind, l), 0, fr.z(behind, l), 3),
      ];
    }
    return finish(s);
  },

  // A landing beyond its reach: the right answer is to glide its best toward it and come down unhurt as near as it can.
  far(rng, seed) {
    const { fr, s } = flat("far", seed, rng);
    const h = rng.range(12, 35), r = reach(h), d = r * rng.range(1.3, 2);
    s.start.y = h;
    s.gates = [land(fr.x(d, 0), 0, fr.z(d, 0), 3)];
    s.ideal = round(d - r);
    s.slack = round(Math.max(8, 0.12 * r));
    finish(s);
    s.bound = 0;
    s.limit = Math.round((r / 10 + 20) * TICK_RATE);
    return s;
  },

  // A landing far below and near, as the admin's `glider 60` gives: the height is shed by turning, not by stopping.
  steep(rng, seed) {
    const { fr, s } = flat("steep", seed, rng);
    const h = rng.range(35, 80), d = rng.range(12, 40), l = rng.range(-0.3, 0.3) * d;
    s.start.y = h;
    s.gates = [land(fr.x(d, l), 0, fr.z(d, l), 3)];
    finish(s);
    // Its bound is a spiral down at trim's sink.
    s.bound = round(h / ENV.trimSink);
    s.limit = Math.round((2 * s.bound + 20) * TICK_RATE);
    return s;
  },

  // High up on little stamina, a landing far off: before its stamina is spent and the glider folds, it must come down.
  tired(rng, seed) {
    const { fr, s } = flat("tired", seed, rng, 12);
    const h = rng.range(100, 180);
    s.start.y = h;
    s.stamina = Math.round(rng.range(0.12 * h + 18, 0.45 * h));
    const d = rng.range(650, 690);
    s.gates = [land(fr.x(d, 0), 0, fr.z(d, 0), 3)];
    finish(s);
    s.bound = 0;
    s.limit = 150 * TICK_RATE;
    return s;
  },
};

// The streets: a skyline of the Miami slice, cells of CELL metres, and a planner over it.

const CELL = 2;
interface Sky {
  n: number;
  ground: Float32Array;
  /** The highest thing in each cell and the cells beside it, so a way kept clear of it keeps a metre or two from a wall. */
  top: Float32Array;
  wet: Uint8Array;
  /** A body stands free at the cell's middle with a metre round it. */
  free: Uint8Array;
}
let sky: Sky | null = null;

/** The Miami slice's skyline, made once a process. */
function skyline(): Sky {
  if (sky) return sky;
  const m = miamiSlice().map;
  const l = lab(m, 1), w = l.world;
  const n = Math.floor(w.hf.sizeX / CELL);
  const raw = new Float32Array(n * n), ground = new Float32Array(n * n), wet = new Uint8Array(n * n), free = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * CELL, z = (j + 0.5) * CELL, g = groundUnder(w.hf, x, z, 0.3);
    ground[j * n + i] = g;
    raw[j * n + i] = castWorld(w, x, 400, z, 0, -1, 0, 400, true) !== 0 ? Math.max(g, 400 - rayHit.t) : g;
    wet[j * n + i] = w.hf.waterAt(x, z) > g + 0.2 ? 1 : 0;
    free[j * n + i] = capsuleFree(w, x, g + 0.05, z, 1.3, 1.8) ? 1 : 0;
  }
  l.host.shutdown();
  const top = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let t = -Infinity;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const a = Math.min(n - 1, Math.max(0, i + di)), b = Math.min(n - 1, Math.max(0, j + dj));
      t = Math.max(t, raw[b * n + a]!);
    }
    top[j * n + i] = t;
  }
  sky = { n, ground, top, wet, free };
  return sky;
}

/** A street cell with room to land on: nothing built in it or the two cells round it, and dry. */
function open(k: Sky, i: number, j: number): boolean {
  if (i < 3 || j < 3 || i >= k.n - 3 || j >= k.n - 3) return false;
  for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
    const c = (j + dj) * k.n + i + di;
    if (k.top[c]! - k.ground[c]! > 0.3 || k.wet[c] || !k.free[c]) return false;
  }
  return true;
}

function streets(rng: Rng, seed: number): GliderScene {
  const k = skyline(), n = k.n;
  const margin = Math.ceil(20 / CELL);
  for (let tries = 0; tries < 400; tries++) {
    const si = margin + rng.int(n - 2 * margin), sj = margin + rng.int(n - 2 * margin);
    const h = rng.range(22, 40), ratio = rng.range(3.4, 4.1);
    if (!open(k, si, sj)) continue;
    const g0 = k.ground[sj * n + si]!;
    // Most height at each cell is the shortest way to it: a way passes where its feet, at `ratio`, clear what is there.
    const dist = new Float64Array(n * n).fill(Infinity), from = new Int32Array(n * n).fill(-1);
    const heap = new Heap();
    dist[sj * n + si] = 0;
    heap.push(sj * n + si, 0);
    while (heap.size > 0) {
      const c = heap.pop(), d = dist[c]!;
      if (d !== heap.lastKey) continue;
      const ci = c % n, cj = (c - ci) / n;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (di === 0 && dj === 0) continue;
        const a = ci + di, b = cj + dj;
        if (a < margin || b < margin || a >= n - margin || b >= n - margin) continue;
        const o = b * n + a, nd = d + CELL * Math.hypot(di, dj);
        if (nd >= dist[o]! || g0 + h - nd / ratio < k.top[o]! + 1.2) continue;
        dist[o] = nd;
        from[o] = c;
        heap.push(o, nd);
      }
    }
    // A landing where the way at `ratio` comes down to the street, far enough that the way is not a straight one.
    const goals: number[] = [];
    for (let c = 0; c < n * n; c++) {
      const d = dist[c]!;
      if (!(d < Infinity) || g0 + h - d / ratio > k.ground[c]! + 3 || d < ratio * (h - 6)) continue;
      const ci = c % n, cj = (c - ci) / n;
      if (open(k, ci, cj) && d > 1.1 * CELL * Math.hypot(ci - si, cj - sj)) goals.push(c);
    }
    if (goals.length === 0) continue;
    const goal = goals[rng.int(goals.length)]!;
    // The way's cells from the start, made a few straight legs where the straight line keeps clear at the way's height.
    const path: number[] = [];
    for (let c = goal; c >= 0; c = from[c]!) path.push(c);
    path.reverse();
    const at = (c: number): [number, number] => [((c % n) + 0.5) * CELL, (Math.floor(c / n) + 0.5) * CELL];
    const clear = (p: number, q: number): boolean => {
      const [x0, z0] = at(path[p]!), [x1, z1] = at(path[q]!), len = Math.hypot(x1 - x0, z1 - z0);
      for (let t = 0; t <= len; t += 1) {
        const x = x0 + ((x1 - x0) * t) / (len || 1), z = z0 + ((z1 - z0) * t) / (len || 1);
        const c = Math.floor(z / CELL) * n + Math.floor(x / CELL);
        if (g0 + h - (dist[path[p]!]! + t) / ratio < k.top[c]! + 1.2) return false;
      }
      return true;
    };
    const bends: number[] = [];
    for (let p = 0; p < path.length - 1;) {
      let q = path.length - 1;
      while (q > p + 1 && !clear(p, q)) q--;
      if (q < path.length - 1) bends.push(q);
      p = q;
    }
    const [sx, sz] = at(path[0]!), [gx, gz] = at(goal);
    const s: GliderScene = { family: "streets", seed, map: { kind: "miami", chunks: 9 }, pieces: [], start: { x: sx, y: h, z: sz, yaw: 0 }, stamina: 100, gates: [], limit: 0, bound: 0, way: 0 };
    const first = bends.length ? at(path[bends[0]!]!) : [gx, gz];
    s.start.yaw = Math.atan2(first[0]! - sx, first[1]! - sz) + rng.range(-0.8, 0.8);
    let px = sx, pz = sz;
    for (const q of bends) {
      const c = path[q]!, [x, z] = at(c);
      // A bend hard by the one before is the same corner.
      if (Math.hypot(x - px, z - pz) < 8) continue;
      px = x;
      pz = z;
      // The gate stands where the way's height at `ratio` is, two metres and a half either way of it.
      const mid = g0 + h - dist[c]! / ratio + 0.9;
      s.gates.push({ kind: GATE_PASS, x, y: Math.max(k.ground[c]! + 2.6, mid), z, hw: 3, hh: 2.5, radius: 0 });
    }
    s.gates.push(land(gx, k.ground[goal]!, gz, 3));
    finish(s);
    // The bound is the planner's way, longer than the straight legs between gates.
    s.bound = round(dist[goal]! / 10);
    s.limit = Math.round((3 * s.bound + 10) * TICK_RATE);
    return s;
  }
  throw new Error(`streets ${seed}: no way found`);
}

/** A binary heap of cells by key, the least first. */
class Heap {
  private readonly keys: number[] = [];
  private readonly vals: number[] = [];
  lastKey = 0;
  get size(): number {
    return this.keys.length;
  }
  push(v: number, key: number): void {
    const ks = this.keys, vs = this.vals;
    let i = ks.length;
    ks.push(key);
    vs.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (ks[p]! <= key) break;
      ks[i] = ks[p]!;
      vs[i] = vs[p]!;
      i = p;
    }
    ks[i] = key;
    vs[i] = v;
  }
  pop(): number {
    const ks = this.keys, vs = this.vals;
    const top = vs[0]!;
    this.lastKey = ks[0]!;
    const k = ks.pop()!, v = vs.pop()!;
    if (ks.length > 0) {
      let i = 0;
      const n = ks.length;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mk = k;
        if (l < n && ks[l]! < mk) {
          m = l;
          mk = ks[l]!;
        }
        if (r < n && ks[r]! < mk) m = r;
        if (m === i) break;
        ks[i] = ks[m]!;
        vs[i] = vs[m]!;
        i = m;
      }
      ks[i] = k;
      vs[i] = v;
    }
    return top;
  }
}
