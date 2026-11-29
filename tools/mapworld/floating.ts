// What of a building nothing joins to the ground. A flood starts from the building's pieces that stand on the ground and
// spreads through boxes that touch; a floor or roof over the ground storey that it never reaches floats. The near check
// counts every piece as the near store draws it. The far check counts only what the far city's bare level keeps
// (client/core/assets/tiers.ts): no piece under 1.3 m across but an upright that holds up what it keeps, by the rule the
// level is drawn by (shared/world/city.ts bareOut), and no box 2.1 m long or less, so it finds what floats seen from a
// kilometre or more.

import type { Registry } from "../../shared/content/registry.ts";
import { bareOut } from "../../shared/world/city.ts";

/** Metres two boxes may stand apart and still touch, near and far. A wall 0.8 m under the slab it carries joins it far. */
export const NEAR_GAP = 0.1;
export const FAR_GAP = 1.3;
/** As the bare level: a piece thinner across than this, but an upright that holds up what is kept, or a box no longer, is left out of the far check. */
export const THIN = 1.3;
export const SHORT = 2.1;
/** A piece stands on the ground where its foot is within this of it. */
export const ON_GROUND = 1.2;
/** Floors and roofs this high over the base or lower are the ground storey's lids, which the audit counts apart. */
export const OVER_BASE = 4.6;

/** Floor plates and pitched roofs. A canopy or a balcony hangs off a wall by design. */
const LIDS = new Set(["floor4", "floor8", "floor16", "zpitch4", "zpitch8", "zpitch16"]);
const lids = new WeakMap<Registry, Uint8Array>();

/** A piece of one building: its kind, its origin, the cosine and sine of its turn, and the ground's height under it. */
export interface FloodPiece {
  readonly kind: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly cos: number;
  readonly sin: number;
  readonly ground: number;
}

/** Scratch, grown as buildings need: per box its piece, centre, half extents along its piece's axes and its turn. */
let owner = new Int32Array(256);
let box = new Float64Array(256 * 8);
const cells = new Map<number, number[]>();
let reached = new Uint8Array(64);
let queue = new Int32Array(64);

/** A piece's middle extent, its thickness across as the far city judges it (client/core/render/citymake.ts cityKinds). */
export function across(reg: Registry, k: number): number {
  const [hx, hy, hz] = [reg.halfX[k]!, reg.halfY[k]!, reg.halfZ[k]!];
  return 2 * (hx + hy + hz - Math.max(hx, hy, hz) - Math.min(hx, hy, hz));
}

/** What the bare level leaves out of one building's `pieces`, a byte a piece: its rule judged over them alone. */
export function farLeft(reg: Registry, pieces: readonly FloodPiece[]): Uint8Array {
  const n = pieces.length;
  const cols = { kind: new Uint16Array(n), x: new Float64Array(n), y: new Float64Array(n), z: new Float64Array(n), cos: new Float64Array(n), sin: new Float64Array(n) };
  pieces.forEach((p, i) => {
    [cols.kind[i], cols.x[i], cols.y[i], cols.z[i], cols.cos[i], cols.sin[i]] = [p.kind, p.x, p.y, p.z, p.cos, p.sin];
  });
  return bareOut(reg, cols, n, THIN, null);
}

/** Whether a piece of kind `k` is a floor plate or a pitched roof of the ruins. */
export function lid(reg: Registry, k: number): boolean {
  let of = lids.get(reg);
  if (!of) lids.set(reg, (of = Uint8Array.from(reg.ids, (id) => (LIDS.has(/^core:zruin_([a-z0-9]+)_/.exec(id)?.[1] ?? "") ? 1 : 0))));
  return of[k] === 1;
}

/**
 * The pieces of `pieces`, one building's with its ground storey's floor at `base`, that float: floors and roofs over
 * base + OVER_BASE that a flood from those on the ground, through boxes within `NEAR_GAP` of each other, never reaches.
 * With `far`, only what the bare level keeps counts and boxes within `FAR_GAP` touch. With `every`, every piece it never
 * reaches, whatever its kind and height. Their places in `pieces`.
 */
export function unreached(reg: Registry, pieces: readonly FloodPiece[], base: number, far: boolean, every = false): number[] {
  const n = pieces.length, gap = far ? FAR_GAP : NEAR_GAP, parts = reg.parts;
  if (reached.length < n) [reached, queue] = [new Uint8Array(n * 2), new Int32Array(n * 2)];
  reached.fill(0, 0, n);
  cells.clear();
  let boxes = 0, tail = 0;
  // 1 where a piece takes part, 2 where it also stands on the ground.
  const foot = new Float64Array(n).fill(Infinity);
  const left = far ? farLeft(reg, pieces) : null;
  for (let i = 0; i < n; i++) {
    const p = pieces[i]!, k = p.kind;
    if (left?.[i] === 1) continue;
    const from = parts ? parts.start[k]! : 0, to = parts ? parts.start[k + 1]! : 0;
    const add = (bx: number, by: number, bz: number, hx: number, hy: number, hz: number): void => {
      if (far && 2 * Math.max(hx, hy, hz) <= SHORT) return;
      if (boxes === owner.length) {
        const [o, b] = [new Int32Array(boxes * 2), new Float64Array(boxes * 16)];
        o.set(owner);
        b.set(box);
        [owner, box] = [o, b];
      }
      const at = boxes * 8, { cos: c, sin: s } = p;
      owner[boxes] = i;
      // The piece's +x lies along (c, -s) in the world and its +z along (s, c).
      [box[at], box[at + 1], box[at + 2]] = [p.x + bx * c + bz * s, p.y + by, p.z - bx * s + bz * c];
      [box[at + 3], box[at + 4], box[at + 5], box[at + 6], box[at + 7]] = [hx, hy, hz, c, s];
      const ex = Math.abs(c) * hx + Math.abs(s) * hz + gap, ez = Math.abs(s) * hx + Math.abs(c) * hz + gap;
      for (let cz = Math.floor((box[at + 2]! - ez) / 4); cz <= Math.floor((box[at + 2]! + ez) / 4); cz++) {
        for (let cx = Math.floor((box[at]! - ex) / 4); cx <= Math.floor((box[at]! + ex) / 4); cx++) {
          const key = cz * 1048576 + cx, list = cells.get(key);
          if (list) list.push(boxes);
          else cells.set(key, [boxes]);
        }
      }
      if (by - hy + p.y < foot[i]!) foot[i] = by - hy + p.y;
      boxes++;
    };
    if (from === to) add(0, 0, 0, reg.halfX[k]!, reg.halfY[k]!, reg.halfZ[k]!);
    else for (let q = from * 6; q < to * 6; q += 6) add(parts!.box[q]!, parts!.box[q + 1]!, parts!.box[q + 2]!, parts!.box[q + 3]!, parts!.box[q + 4]!, parts!.box[q + 5]!);
    if (foot[i]! <= p.ground + ON_GROUND) {
      reached[i] = 1;
      queue[tail++] = i;
    }
  }
  // Each piece's boxes run one after another, so its first is found by a walk back from any of them.
  const first = new Int32Array(n).fill(-1);
  for (let b = boxes - 1; b >= 0; b--) first[owner[b]!] = b;
  for (let head = 0; head < tail; head++) {
    const i = queue[head]!;
    for (let a = first[i]!; a >= 0 && a < boxes && owner[a] === i; a++) {
      const at = a * 8;
      const ex = Math.abs(box[at + 6]!) * box[at + 3]! + Math.abs(box[at + 7]!) * box[at + 5]! + gap;
      const ez = Math.abs(box[at + 7]!) * box[at + 3]! + Math.abs(box[at + 6]!) * box[at + 5]! + gap;
      for (let cz = Math.floor((box[at + 2]! - ez) / 4); cz <= Math.floor((box[at + 2]! + ez) / 4); cz++) {
        for (let cx = Math.floor((box[at]! - ex) / 4); cx <= Math.floor((box[at]! + ex) / 4); cx++) {
          for (const b of cells.get(cz * 1048576 + cx) ?? []) {
            const j = owner[b]!;
            if (reached[j] === 1 || !touch(a, b, gap)) continue;
            reached[j] = 1;
            queue[tail++] = j;
          }
        }
      }
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (reached[i] === 0 && first[i]! >= 0 && (every || lid(reg, pieces[i]!.kind) && foot[i]! > base + OVER_BASE)) out.push(i);
  return out;
}

/** A building's frame as its maker laid it out: its middle, the cosine and sine of its turn, its tiles, bay and base. */
export interface SkinFrame {
  readonly x: number;
  readonly z: number;
  readonly c: number;
  readonly s: number;
  readonly cols: number;
  readonly rows: number;
  readonly bay: number;
  readonly base: number;
}

/** A storey open along most of a building's outside, under its skin standing over it. */
export interface Band {
  readonly level: number;
  /** Tile edges on the outside at this storey, and those of them open under a storey of theirs that is covered. */
  readonly outer: number;
  readonly open: number;
}

/** Metres off a tile's edge a piece may stand and still be on it, and the most a piece on it may reach across it. */
const ON_EDGE = 1.2, WALL = 1.5;
/** An edge's storey is covered where its pieces stand over this many of its 4 m. */
const COVERED = 2;
/** A storey is a band where this share of its outer edges, and at least FEWEST of them, are open. */
const BAND = 0.6, FEWEST = 4;

/**
 * The bands of `pieces`, one building's laid out on `frame`. A tile stands as many storeys as the top of its highest
 * floor plate or roof; at each storey an edge between a tile that stands that high and one that does not is on the
 * outside, and it is open where what stands on it covers under half the storey while a storey of it above is covered. A
 * window is one open edge; a band is a storey open along most of the outside, as the lookout over a tower's walked
 * storeys was. With `far`, only what the bare level keeps counts.
 */
export function openBands(reg: Registry, pieces: readonly FloodPiece[], frame: SkinFrame, far: boolean): Band[] {
  const { c, s, cols, rows, bay, base } = frame;
  const tops = new Uint16Array(cols * rows);
  // Covered metres by edge and storey. An edge along v is line 0 at u's n-th line, beside tile row m; along u, line 1.
  const cover = new Map<number, number>(), high = new Map<number, number>();
  const edge = (line: number, n: number, m: number): number => (line * 4096 + n) * 4096 + m;
  const add = (key: number, y0: number, y1: number): void => {
    for (let level = Math.max(0, Math.floor(y0 / 4)); level * 4 < y1; level++) {
      const metres = Math.min(y1, level * 4 + 4) - Math.max(y0, level * 4);
      if (metres <= 0) continue;
      const k = key * 1024 + level, now = (cover.get(k) ?? 0) + metres;
      cover.set(k, now);
      if (now >= COVERED && level > (high.get(key) ?? -1)) high.set(key, level);
    }
  };
  const mid = (i: number, n: number): number => (i - (n - 1) / 2) * bay;
  const parts = reg.parts, left = far ? farLeft(reg, pieces) : null;
  for (let at = 0; at < pieces.length; at++) {
    const p = pieces[at]!, k = p.kind, plate = lid(reg, k);
    if (left?.[at] === 1) continue;
    const from = parts ? parts.start[k]! : 0, to = parts ? parts.start[k + 1]! : 0;
    const each = (bx: number, by: number, bz: number, hx: number, hy: number, hz: number): void => {
      if (far && 2 * Math.max(hx, hy, hz) <= SHORT) return;
      const wx = p.x + bx * p.cos + bz * p.sin - frame.x, wz = p.z - bx * p.sin + bz * p.cos - frame.z;
      const u = wx * c - wz * s, v = wx * s + wz * c;
      // Its reach along the frame's u (c, -s) and v (s, c).
      const eu = Math.abs(p.cos * c + p.sin * s) * hx + Math.abs(p.sin * c - p.cos * s) * hz;
      const ev = Math.abs(p.cos * s - p.sin * c) * hx + Math.abs(p.sin * s + p.cos * c) * hz;
      const y0 = p.y + by - hy - base, y1 = p.y + by + hy - base;
      if (plate) {
        const level = Math.round(y1 / 4);
        for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) if (Math.abs(mid(i, cols) - u) <= eu + 0.01 && Math.abs(mid(j, rows) - v) <= ev + 0.01 && level > tops[j * cols + i]!) tops[j * cols + i] = level;
        return;
      }
      const nu = Math.round(u / bay + cols / 2), nv = Math.round(v / bay + rows / 2);
      if (eu <= WALL && nu >= 0 && nu <= cols && Math.abs(u - (nu - cols / 2) * bay) <= ON_EDGE) for (let j = 0; j < rows; j++) if (Math.abs(mid(j, rows) - v) <= ev) add(edge(0, nu, j), y0, y1);
      if (ev <= WALL && nv >= 0 && nv <= rows && Math.abs(v - (nv - rows / 2) * bay) <= ON_EDGE) for (let i = 0; i < cols; i++) if (Math.abs(mid(i, cols) - u) <= eu) add(edge(1, nv, i), y0, y1);
    };
    if (from === to) each(0, 0, 0, reg.halfX[k]!, reg.halfY[k]!, reg.halfZ[k]!);
    else for (let q = from * 6; q < to * 6; q += 6) each(parts!.box[q]!, parts!.box[q + 1]!, parts!.box[q + 2]!, parts!.box[q + 3]!, parts!.box[q + 4]!, parts!.box[q + 5]!);
  }
  const most = tops.reduce((a, b) => Math.max(a, b), 0);
  const stands = (i: number, j: number, level: number): boolean => i >= 0 && j >= 0 && i < cols && j < rows && tops[j * cols + i]! > level;
  const out: Band[] = [];
  for (let level = 0; level < most; level++) {
    let outer = 0, open = 0;
    const look = (key: number, a: boolean, b: boolean): void => {
      if (a === b) return;
      outer++;
      if ((cover.get(key * 1024 + level) ?? 0) < COVERED && (high.get(key) ?? -1) > level) open++;
    };
    for (let n = 0; n <= cols; n++) for (let j = 0; j < rows; j++) look(edge(0, n, j), stands(n - 1, j, level), stands(n, j, level));
    for (let n = 0; n <= rows; n++) for (let i = 0; i < cols; i++) look(edge(1, n, i), stands(i, n - 1, level), stands(i, n, level));
    if (outer >= FEWEST && open >= BAND * outer) out.push({ level, outer, open });
  }
  return out;
}

/** Whether boxes `a` and `b` come within `gap` of each other: their heights overlap, and no axis of either parts them. */
function touch(a: number, b: number, gap: number): boolean {
  const A = a * 8, B = b * 8;
  if (Math.abs(box[A + 1]! - box[B + 1]!) > box[A + 4]! + box[B + 4]! + gap) return false;
  const dx = box[B]! - box[A]!, dz = box[B + 2]! - box[A + 2]!;
  // Each box's own axes on the plan: +x along (c, -s), +z along (s, c).
  for (const [o, p] of [[A, B], [B, A]] as const) {
    const [c, s] = [box[o + 6]!, box[o + 7]!];
    for (const [ux, uz, half] of [[c, -s, box[o + 3]!], [s, c, box[o + 5]!]] as const) {
      const [pc, ps] = [box[p + 6]!, box[p + 7]!];
      const reach = half + Math.abs(ux * pc - uz * ps) * box[p + 3]! + Math.abs(ux * ps + uz * pc) * box[p + 5]! + gap;
      if (Math.abs(dx * ux + dz * uz) > reach) return false;
    }
  }
  return true;
}
