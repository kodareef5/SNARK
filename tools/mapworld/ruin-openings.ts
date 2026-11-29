// What a street through a building leaves standing. The clearance (ruin-clearance.ts) opens the ground storey along a
// passage (passages.ts); this settles what was over it, a building at a time, from the building's own pieces and the
// passage's line alone:
// - A pier stands each side of the opening, just outside the street's cleared width, wherever the building's own floor
//   or roof is over that place: the generator's own post, to the underside of what it carries.
// - A side is held where such a pier stands, or a wall that reaches up to the storey over it. Where both sides are held
//   and the opening is no wider than PORTAL_SPAN, the storeys above stay and the street runs under them: a portal.
// - Elsewhere what is over the opening is taken away at every storey, judged as the clearance judges the ground storey:
//   a piece whose box comes within BESIDE of the street's width goes, a floor slab by its 4 m tiles.
// - What the opening left with no wall or pier within REACH is taken away with it.
// - A building left with under LEAST_SHARE of its ground storey's uprights loses every piece, and its record its doors,
//   ways and rooms.
// A stair in the opening goes with its route. A stair that keeps its flights and lost a floor it leads to is cut back
// to the highest storey it still reaches, its flights over that taken away, or goes from the record. A room or a way
// out is none once a floor along it went, and a door is none once the stair it led to went.

import { pieceMiddle, RUIN_SHAPES, ruinKind, type RuinShape } from "../../content/ruins.ts";
import { familyOf } from "../../content/breaks/families.ts";
import { carry, know, knownOf } from "./known.ts";
import type { Approach } from "./ruin-access.ts";
import type { Passage } from "./passages.ts";
import type { RuinRecord } from "./ruins.ts";
import type { StaticPiece } from "./statics.ts";

/** What the clearance leaves over a way: a piece whose foot is this far over it or more. */
export const CLEAR = 2.05;
/** How far past a street's width the clearance takes pieces. */
export const BESIDE = 0.46;
/** How far a pier's box keeps past the cleared edge, so the clearance never takes it. */
const PIER_GAP = 0.01;
/** The widest pier the kit stacks: every pier's place keeps its box clear of the cleared edge. */
const WIDEST_PIER = RUIN_SHAPES.pier16[0];
/** Metres between the places along a passage where its sides are looked at; piers stand at every second, and at a run's ends. */
const STATION = 4;
/** The widest opening, wall to wall, a portal carries storeys over. */
export const PORTAL_SPAN = 12;
/** A piece stands from within SUPPORT_FOOT of its building's base to SUPPORT_TOP over it or higher (audit.ts `standing`). */
const SUPPORT_FOOT = 1.2, SUPPORT_TOP = 2.4;
/** How near a wall or a pier on the plan a piece overhead must be, and how near a wall the opening took it was. */
const REACH = 5, LOST_REACH = 6;
/** The tallest post: the kit's piers stacked. */
const TALLEST = 16;
/** How far under the floor, beam or roof over it a wall's top may be and still carry it: a beam's depth and some. */
const UNDER_LID = 1;
/** An opened building keeps at least this share of its ground storey's uprights: the share under which a storey gives way in play (CityCollapseStoreyShare). */
export const LEAST_SHARE = 0.25;
/** An upright's foot is on its storey's floor within this (shared/world/bearing.ts FOOT). */
const FOOT = 0.5;

export interface OpeningTally { buildings: number; piers: number; portals: number; cut: number; unheld: number; emptied: number; stairs: number; shortened: number; rooms: number; escapes: number; doors: number; ways: number }

interface Boxed { p: StaticPiece; shape: RuinShape; w: number; h: number; d: number; c: number; s: number; foot: number; top: number }
interface Item { i: number; b: Boxed; part: boolean; dead: boolean }
interface Run { xs: number[]; zs: number[]; at: number[]; half: number; lx: number; lz: number; hx: number; hz: number; onStreet: Passage["onStreet"] }
/** A stretch of a street's width over an opening nothing carries: its middle, its way along, half its length and half its width. */
interface Stretch { x: number; z: number; tx: number; tz: number; long: number; half: number }
type Route = RuinRecord["routes"][number];

const STAIRS = new Set(["flight", "step", "landing"]);
/** The families whose pieces carry what stands on them (shared/world/bearing.ts CARRIES), slabs and beams left out. */
const UPRIGHT = new Set(["pier", "wall", "panel", "window", "store", "curtain", "clad", "balcony", "deck", "shell"]);
/** A fin is an upright where it is this tall (bearing.ts POST). */
const POST = 3;

/**
 * Metres along the ground of an upright of `shape`, as the support rule measures what a storey stands on
 * (shared/world/bearing.ts `gather`): a wall, a pier, a panel, a shop front, a deck's columns, or a fin 3 m tall or
 * more. 0 for any other shape.
 */
export function uprightMetres(shape: string): number {
  const dims = RUIN_SHAPES[shape as RuinShape];
  if (!dims) return 0;
  const family = familyOf(shape);
  return UPRIGHT.has(family) || (family === "bar" && dims[1] >= POST) ? Math.max(dims[0], dims[2]) : 0;
}

function boxed(p: StaticPiece): Boxed | null {
  const shape = p.kind.split("_")[1] as RuinShape, dims = RUIN_SHAPES[shape];
  if (!dims) return null;
  const a = (p.yaw * Math.PI) / 180, mid = pieceMiddle(shape, p.y);
  return { p, shape, w: dims[0], h: dims[1], d: dims[2], c: Math.cos(a), s: Math.sin(a), foot: mid - dims[1] / 2, top: mid + dims[1] / 2 };
}

/** Metres on the plan from (x, z) to a piece's box, 0 within it. */
function planGap(b: Boxed, x: number, z: number): number {
  const dx = x - b.p.x, dz = z - b.p.z;
  return Math.hypot(Math.max(Math.abs(dx * b.c - dz * b.s) - b.w / 2, 0), Math.max(Math.abs(dx * b.s + dz * b.c) - b.d / 2, 0));
}

/** Whether a piece's box widened by BESIDE meets a stretch, both turned boxes on the plan (separating axes). */
function meets(b: Boxed, t: Stretch): boolean {
  // A piece's own axes, along its width and its depth, as ruin-geometry.ts worldPoint turns them.
  const axes: readonly (readonly [number, number])[] = [[b.c, -b.s], [b.s, b.c], [t.tx, t.tz], [-t.tz, t.tx]];
  const [bw, bd] = [b.w / 2 + BESIDE, b.d / 2 + BESIDE], dx = t.x - b.p.x, dz = t.z - b.p.z;
  for (const [ax, az] of axes) {
    const piece = bw * Math.abs(ax * b.c - az * b.s) + bd * Math.abs(ax * b.s + az * b.c);
    const street = t.long * Math.abs(ax * t.tx + az * t.tz) + t.half * Math.abs(az * t.tx - ax * t.tz);
    if (Math.abs(dx * ax + dz * az) > piece + street) return false;
  }
  return true;
}

function runOf(p: Passage): Run {
  const xs = p.points.map((q) => q.x), zs = p.points.map((q) => q.z), at = [0];
  for (let i = 1; i < xs.length; i++) at.push(at[i - 1]! + Math.hypot(xs[i]! - xs[i - 1]!, zs[i]! - zs[i - 1]!));
  return { xs, zs, at, half: p.width / 2, lx: Math.min(...xs), lz: Math.min(...zs), hx: Math.max(...xs), hz: Math.max(...zs), onStreet: p.onStreet };
}

/** Metres from (x, z) to a run's line. */
function offRun(run: Run, x: number, z: number): number {
  let d = Infinity;
  for (let i = 1; i < run.xs.length; i++) {
    const ax = run.xs[i - 1]!, az = run.zs[i - 1]!, ex = run.xs[i]! - ax, ez = run.zs[i]! - az, l2 = ex * ex + ez * ez;
    if (l2 === 0) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
    d = Math.min(d, Math.hypot(x - ax - ex * t, z - az - ez * t));
  }
  return d;
}

/** The point `s` metres along a run and its way there, a unit vector. */
function along(run: Run, s: number): { x: number; z: number; tx: number; tz: number } {
  let i = 1;
  while (i < run.at.length - 1 && run.at[i]! < s) i++;
  const l = run.at[i]! - run.at[i - 1]! || 1, t = (s - run.at[i - 1]!) / l;
  const [ex, ez] = [run.xs[i]! - run.xs[i - 1]!, run.zs[i]! - run.zs[i - 1]!];
  return { x: run.xs[i - 1]! + ex * t, z: run.zs[i - 1]! + ez * t, tx: ex / l, tz: ez / l };
}

/** A floor slab of 8 or 16 m as its 4 m tiles. */
function tilesOf(b: Boxed): StaticPiece[] {
  const n = b.w / 4, out: StaticPiece[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i - (n - 1) / 2) * 4, v = (j - (n - 1) / 2) * 4;
    out.push(carry({ ...b.p, kind: b.p.kind.replace(b.shape, "floor4"), x: b.p.x + u * b.c + v * b.s, z: b.p.z - u * b.s + v * b.c }, b.p));
  }
  return out;
}

/** Whether (x, z) lies in a stair's 8 m tile, in its own turn, or as far as `long` from its middle along it. */
function inStairTile(route: Pick<Route, "x" | "z" | "yaw">, x: number, z: number, long = 4.2): boolean {
  const a = (route.yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return Math.abs((x - route.x) * c - (z - route.z) * s) <= 4.2 && Math.abs((x - route.x) * s + (z - route.z) * c) <= long;
}

/**
 * The storeys a stair's route reaches, as ruin-walk.ts walks it: each landing, then the floor past its top one. Its own
 * `floors` where every such place `stands`; else the highest storey under it whose places hold a floor `now` and whose way
 * off its landing is `clear` (a storey under the top was never walked off its landing); else 0, no route.
 */
export function stairReach(route: Route, stands: (x: number, y: number, z: number) => boolean, now: (x: number, y: number, z: number) => boolean, clear: (x: number, y: number, z: number) => boolean): number {
  const a = (route.yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const at = (u: number, v: number, level: number): [number, number, number] => [route.x + u * c + v * s, route.y + level * 4, route.z - u * s + v * c];
  const landings = (level: number): [number, number, number][] => [[-1.5, 3.25], [1.5, 3.25]].map(([u, v]) => at(u!, (level % 2 === 0 ? 1 : -1) * v!, level + 1));
  const exits = (top: number): [number, number, number][] => [4.5, 5.5].map((v) => at(top % 2 === 0 ? -1.5 : 1.5, (top % 2 === 0 ? -1 : 1) * v, top));
  const whole = (top: number, standing: (x: number, y: number, z: number) => boolean): boolean =>
    exits(top).every((p) => standing(...p)) && Array.from({ length: top }, (_, level) => landings(level)).every((pair) => pair.every((p) => standing(...p)));
  if (whole(route.floors, stands)) return route.floors;
  const walkedOff = (top: number): boolean => [3.5, 4, 4.5, 5, 5.5].every((v) => clear(...at(top % 2 === 0 ? -1.5 : 1.5, (top % 2 === 0 ? -1 : 1) * v, top)));
  for (let top = route.floors - 1; top >= 1; top--) if (whole(top, now) && walkedOff(top)) return top;
  return 0;
}

/**
 * Settles the stairs of a building laid in `m` after some of its pieces were taken away, `before` its pieces as laid: a
 * stair that lost a floor it is walked onto is cut back to the storey it still reaches, its flights and landings over that
 * taken away, or goes with all of them and its route; a door to a stair that went goes too (settleOpenings does as much
 * for a street through a building). Returns how many stairs were cut back and gone, and doors gone.
 */
export function settleStairs(m: { pieces: StaticPiece[]; routes: Route[]; stairsAt: { floors: number }[]; entries: { coreX: number; coreZ: number }[]; alternatives: { entry: { coreX: number; coreZ: number } }[]; base: number }, before: readonly StaticPiece[]): { shortened: number; stairs: number; doors: number } {
  const out = { shortened: 0, stairs: 0, doors: 0 };
  if (m.routes.length === 0) return out;
  const floorsOf = (list: readonly StaticPiece[]): Boxed[] => list.map(boxed).filter((b): b is Boxed => b !== null && (b.shape.startsWith("floor") || b.shape === "landing"));
  const [was, now] = [floorsOf(before), floorsOf(m.pieces)];
  const under = (b: Boxed, x: number, y: number, z: number): boolean => Math.abs(b.top - y) <= 0.35 && planGap(b, x, z) <= 0.2;
  const floorNow = (x: number, y: number, z: number): boolean => now.some((b) => under(b, x, y, z));
  const gone = (x: number, y: number, z: number): boolean => y > m.base + 1 && was.some((b) => under(b, x, y, z)) && !floorNow(x, y, z);
  const live = m.pieces.map(boxed).filter((b): b is Boxed => b !== null);
  const dropped: Route[] = [], cut = new Map<Route, number>();
  for (let k = m.routes.length - 1; k >= 0; k--) {
    const route = m.routes[k]!;
    const clear = (x: number, y: number, z: number): boolean => !live.some((b) => !(STAIRS.has(b.shape) && inStairTile(route, b.p.x, b.p.z)) && b.foot < y + 1.8 && b.top > y + 0.4 && planGap(b, x, z) <= 0.45);
    const top = stairReach(route, (x, y, z) => !gone(x, y, z), floorNow, clear);
    if (top === route.floors) continue;
    cut.set(route, top);
    if (top > 0) { route.floors = m.stairsAt[k]!.floors = top; out.shortened++; continue; }
    m.routes.splice(k, 1); m.stairsAt.splice(k, 1); dropped.push(route); out.stairs++;
  }
  if (cut.size === 0) return out;
  const kept = m.pieces.filter((p) => {
    const b = boxed(p);
    return !b || !STAIRS.has(b.shape) || ![...cut].some(([route, top]) => b.top > route.y + top * 4 + 0.5 && inStairTile(route, p.x, p.z));
  });
  m.pieces.length = 0; m.pieces.push(...kept);
  const toGone = (x: number, z: number): boolean => dropped.some((route) => inStairTile(route, x, z, 8.2));
  for (let k = m.entries.length - 1; k >= 0; k--) if (toGone(m.entries[k]!.coreX, m.entries[k]!.coreZ)) { m.entries.splice(k, 1); out.doors++; }
  for (let k = m.alternatives.length - 1; k >= 0; k--) if (toGone(m.alternatives[k]!.entry.coreX, m.alternatives[k]!.entry.coreZ)) m.alternatives.splice(k, 1);
  return out;
}

/**
 * The places among `pieces[from..to)` of what a way to a door laid for itself (ruin-access.ts): its ramps and slabs, which
 * no tile placed, along its line from the street to the door and on to the core.
 */
export function laidFor(pieces: readonly StaticPiece[], from: number, to: number, a: Approach): number[] {
  const out: number[] = [];
  const by = (p: StaticPiece, q: { x: number; z: number }, r: { x: number; z: number }): boolean => {
    const ex = r.x - q.x, ez = r.z - q.z, l2 = ex * ex + ez * ez || 1, t = ((p.x - q.x) * ex + (p.z - q.z) * ez) / l2;
    return t >= 0 && t <= 1 && Math.hypot(p.x - q.x - ex * t, p.z - q.z - ez * t) <= 1.2;
  };
  for (let i = from; i < to; i++) {
    const p = pieces[i]!, shape = p.kind.split("_")[1]!;
    if (knownOf(p) !== null || !(shape.startsWith("ramp") || shape === "floor4")) continue;
    if (by(p, a.street, a.door) || by(p, a.door, a.core)) out.push(i);
  }
  return out;
}

/**
 * Settles every building a passage opened. `removed` and `byPassage` say which of `pieces` the clearance took and which
 * of those a passage took; `free` is whether a new piece stands clear of every way. More of `removed` is set, a slab
 * cut at an opening's edge is put in `replacements`, and each building's piers are given back by its place in `records`.
 */
export function settleOpenings(pieces: readonly StaticPiece[], records: RuinRecord[], removed: Uint8Array, byPassage: Uint8Array, replacements: Map<number, StaticPiece[]>, passages: readonly Passage[], free: (p: StaticPiece) => boolean, count: (kind: string) => void): { piers: Map<number, StaticPiece[]>; tally: OpeningTally } {
  const piers = new Map<number, StaticPiece[]>();
  const tally: OpeningTally = { buildings: 0, piers: 0, portals: 0, cut: 0, unheld: 0, emptied: 0, stairs: 0, shortened: 0, rooms: 0, escapes: 0, doors: 0, ways: 0 };
  if (passages.length === 0) return { piers, tally };
  const runs = passages.map(runOf);
  records.forEach((r, k) => {
    const [from, to] = [r.firstPiece, r.firstPiece + r.blocks];
    let touched = false;
    for (let i = from; i < to && !touched; i++) touched = byPassage[i] === 1;
    if (!touched) return;
    tally.buildings++;
    const base = r.y, reach = Math.hypot(r.width, r.depth) / 2 + 16;
    const near = runs.filter((run) => run.lx <= r.x + reach && run.hx >= r.x - reach && run.lz <= r.z + reach && run.hz >= r.z - reach);
    const stands = (b: Boxed): boolean => b.foot <= base + SUPPORT_FOOT && b.top >= base + SUPPORT_TOP;
    const overhead = (b: Boxed): boolean => b.foot >= base + CLEAR - 0.01;
    const items: Item[] = [], lost: Boxed[] = [], stairsLost: Boxed[] = [];
    // The ground storey's uprights in metres, as they stood when the street came.
    let uprights = 0;
    for (let i = from; i < to; i++) {
      const b = boxed(pieces[i]!);
      if (!b) continue;
      if (b.foot <= base + FOOT && (!removed[i] || byPassage[i])) uprights += uprightMetres(b.shape);
      if (!removed[i]) items.push({ i, b, part: false, dead: false });
      else if (byPassage[i]) {
        if (stands(b)) lost.push(b);
        if (STAIRS.has(b.shape)) stairsLost.push(b);
      }
    }
    const kill = (it: Item): void => { it.dead = true; };
    // A stair the street took goes whole, with its route.
    const routes = r.routes.slice();
    const dropStairs = (): void => {
      r.routes = r.routes.filter((route) => {
        const inTile = (p: StaticPiece): boolean => inStairTile(route, p.x, p.z);
        if (!stairsLost.some((b) => inTile(b.p)) && !items.some((it) => it.dead && STAIRS.has(it.b.shape) && inTile(it.b.p))) return true;
        for (const it of items) if (STAIRS.has(it.b.shape) && inTile(it.b.p)) kill(it);
        return false;
      });
    };
    dropStairs();
    const walls = items.filter((it) => !it.dead && stands(it.b));

    // The piers, and where along each run the opening has walls or piers on both sides.
    const made: StaticPiece[] = [], openings: Stretch[] = [];
    const turn = (r.yaw * Math.PI) / 180, [rc, rs] = [Math.cos(turn), Math.sin(turn)];
    for (const run of near) {
      const length = run.at[run.at.length - 1]!, n = Math.max(1, Math.round(length / STATION));
      const middles = Array.from({ length: n }, (_, j) => along(run, ((j + 0.5) * length) / n));
      const sides = [-1, 1].map((side) => {
        const roofed: number[] = [], walled: boolean[] = [], at: { x: number; z: number }[] = [];
        for (let j = 0; j < n; j++) {
          const c = middles[j]!;
          // Far enough out that the widest pier, turned as its building is, keeps its box clear of the cleared edge.
          const across = (WIDEST_PIER / 2) * (Math.abs(rc * c.tz + rs * c.tx) + Math.abs(rc * c.tx - rs * c.tz));
          const out = run.half + BESIDE + across + PIER_GAP;
          const [x, z] = [c.x - c.tz * side * out, c.z + c.tx * side * out];
          at.push({ x, z });
          // The lowest of its own pieces over that place, which a pier there would carry.
          let lid = Infinity;
          for (const it of items) if (overhead(it.b) && it.b.foot < lid && planGap(it.b, x, z) === 0) lid = it.b.foot;
          roofed.push(lid - base <= TALLEST + 0.6 ? lid : Infinity);
          // A wall carries the side where it reaches what is over it there.
          walled.push(walls.some((it) => Math.hypot(it.b.p.x - x, it.b.p.z - z) <= 2 && (lid === Infinity || it.b.top >= lid - UNDER_LID)));
        }
        const placed = roofed.map(() => false), tried = roofed.map(() => false);
        const stand = (j: number): void => {
          const lid = roofed[j]!;
          tried[j] = true;
          // No pier in another opening, nor on any street's carriageway.
          if (near.some((other) => offRun(other, at[j]!.x, at[j]!.z) < other.half + BESIDE + 0.36) || run.onStreet?.(at[j]!.x, at[j]!.z, 0.4)) return;
          const height = Math.max(4, Math.ceil((lid - base - 0.3) / 4) * 4), post: StaticPiece[] = [];
          for (let y = 0; y < height;) {
            const h = height - y >= 16 ? 16 : height - y >= 8 ? 8 : 4;
            post.push({ kind: ruinKind(`pier${h}` as RuinShape), x: at[j]!.x, y: base + y + h / 2, z: at[j]!.z, yaw: r.yaw });
            y += h;
          }
          if (!post.every(free)) return;
          for (const p of post) { know(p, -1, -1, 0); made.push(p); }
          placed[j] = true;
        };
        const held = (j: number): boolean => walled[j]! || placed[j]! || walled[j - 1] === true || walled[j + 1] === true || placed[j - 1] === true || placed[j + 1] === true;
        for (let j = 0; j < n; j++) {
          if (roofed[j] === Infinity || walled[j] || !(j % 2 === 0 || roofed[j - 1] === undefined || roofed[j - 1] === Infinity || roofed[j + 1] === undefined || roofed[j + 1] === Infinity)) continue;
          stand(j);
        }
        // A place a refused pier left unheld tries one of its own, then the places beside it.
        for (let j = 0; j < n; j++) for (const q of [j, j - 1, j + 1]) {
          if (held(j)) break;
          if (q >= 0 && q < n && roofed[q] !== Infinity && !walled[q] && !tried[q]) stand(q);
        }
        return roofed.map((_, j) => held(j));
      });
      const spans = 2 * (run.half + BESIDE) <= PORTAL_SPAN;
      for (let j = 0; j < n; j++) {
        if (spans && sides[0]![j] && sides[1]![j]) tally.portals++;
        else openings.push({ ...middles[j]!, long: length / n / 2 + 0.05, half: run.half });
      }
    }
    /** Whether a piece's box, widened as the clearance widens one, meets an opening nothing carries the building across. */
    const overOpen = (b: Boxed): boolean => openings.some((t) => meets(b, t));

    // What is over an opening nothing carries: a slab by its tiles, any other piece whole.
    const splits = new Map<number, Item[]>();
    for (const it of [...items]) {
      const b = it.b;
      if (!overhead(b) || !overOpen(b)) continue;
      kill(it);
      tally.cut++;
      if (b.shape !== "floor8" && b.shape !== "floor16") continue;
      const kept = tilesOf(b).map((t) => boxed(t)!).filter((t) => !overOpen(t));
      if (kept.length === 0) continue;
      const parts = kept.map((t) => ({ i: it.i, b: t, part: true, dead: false }));
      splits.set(it.i, parts);
      items.push(...parts);
    }

    dropStairs();
    // What the opening left with no wall or pier of the building's own in reach.
    const held = [...walls.filter((it) => !it.dead).map((it) => it.b.p), ...made];
    if (lost.length > 0) for (const it of items) {
      if (it.dead || !overhead(it.b) || !lost.some((l) => planGap(it.b, l.p.x, l.p.z) <= LOST_REACH)) continue;
      if (!held.some((h) => planGap(it.b, h.x, h.z) <= REACH)) { kill(it); tally.unheld++; }
    }
    dropStairs();

    // A building whose walls the opening took, with under LEAST_SHARE of its ground storey's uprights left, is no building.
    let left = 0;
    for (const it of items) if (!it.dead && !it.part && it.b.foot <= base + FOOT) left += uprightMetres(it.b.shape);
    for (const p of made) if (p.y - RUIN_SHAPES[p.kind.split("_")[1] as RuinShape][1] / 2 <= base + FOOT) left += uprightMetres(p.kind.split("_")[1]!);
    if (lost.length > 0 && left < LEAST_SHARE * uprights) {
      for (let i = from; i < to; i++) {
        if (!removed[i]) { removed[i] = 1; count(pieces[i]!.kind); }
        replacements.delete(i);
      }
      Object.assign(r, { approaches: [], entries: [], rooms: [], escapes: [], routes: [], wings: [], falls: [], height: 0 });
      tally.emptied++;
      return;
    }

    // The floors over the ground storey as they were and as they are: a place's floor is gone where one was and none is.
    const floors = items.filter((it) => it.b.shape.startsWith("floor") || it.b.shape === "landing");
    const under = (b: Boxed, x: number, y: number, z: number): boolean => Math.abs(b.top - y) <= 0.35 && planGap(b, x, z) <= 0.2;
    const floorNow = (x: number, y: number, z: number): boolean => floors.some((it) => !it.dead && under(it.b, x, y, z));
    const floorWas = (x: number, y: number, z: number): boolean => floors.some((it) => !it.part && under(it.b, x, y, z)) || stairsLost.some((b) => b.shape === "landing" && under(b, x, y, z));
    const gone = (x: number, y: number, z: number): boolean => y > base + 1 && floorWas(x, y, z) && !floorNow(x, y, z);
    /** Whether a floor went from under a way, looked at every half metre along it. */
    const broken = (points: readonly { x: number; y: number; z: number }[]): boolean => points.some((p, i) => {
      if (gone(p.x, p.y, p.z)) return true;
      const q = points[i + 1];
      if (!q) return false;
      const steps = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) * 2);
      for (let n = 1; n < steps; n++) if (gone(p.x + ((q.x - p.x) * n) / steps, p.y + ((q.y - p.y) * n) / steps, p.z + ((q.z - p.z) * n) / steps)) return true;
      return false;
    });
    // A stair whose flights stand but which lost a floor it is walked onto reaches as high as it still can, or is no route.
    const reached = new Map<Route, number>();
    r.routes = r.routes.filter((route) => {
      // The way off a landing past what stands there, the stair's own flights aside: those over its new top go.
      const clear = (x: number, y: number, z: number): boolean => !items.some((it) => !it.dead && !(STAIRS.has(it.b.shape) && inStairTile(route, it.b.p.x, it.b.p.z)) && it.b.foot < y + 1.8 && it.b.top > y + 0.4 && planGap(it.b, x, z) <= 0.45);
      const top = stairReach(route, (x, y, z) => !gone(x, y, z), floorNow, clear);
      if (top === route.floors) return true;
      reached.set(route, top);
      if (top === 0) return false;
      route.floors = top;
      tally.shortened++;
      return true;
    });
    // The flights and landings over the storey a stair now reaches are in no route: they go.
    for (const [route, top] of reached) for (const it of items) {
      if (!it.dead && STAIRS.has(it.b.shape) && it.b.top > route.y + top * 4 + 0.5 && inStairTile(route, it.b.p.x, it.b.p.z)) kill(it);
    }
    tally.stairs += routes.length - r.routes.length;
    // A room or a way out with a floor gone from under it is none.
    const rooms = r.rooms.filter((room) => !broken(room.points)), escapes = r.escapes.filter((e) => !broken(e.points));
    tally.rooms += r.rooms.length - rooms.length;
    tally.escapes += r.escapes.length - escapes.length;
    r.rooms = rooms;
    r.escapes = escapes;
    // A door to a stair that went is none, and its way from the street goes with what was laid for it. A door's core is
    // its stair's tile, or the tile beside it along the stair that a way in across the building leads to.
    const goneCores = routes.filter((route) => !r.routes.includes(route));
    if (goneCores.length > 0) {
      const toGone = (x: number, z: number): boolean => goneCores.some((route) => inStairTile(route, x, z, 8.2));
      const entries = r.entries.filter((e) => !toGone(e.coreX, e.coreZ)), approaches = r.approaches.filter((a) => !toGone(a.core.x, a.core.z));
      for (const a of r.approaches) if (!approaches.includes(a)) for (const i of laidFor(pieces, from, to, a)) for (const it of items) if (it.i === i && !it.part) kill(it);
      tally.doors += r.entries.length - entries.length;
      tally.ways += r.approaches.length - approaches.length;
      r.entries = entries;
      r.approaches = approaches;
    }

    for (const it of items) if (it.dead && !it.part && !removed[it.i]) { removed[it.i] = 1; count(pieces[it.i]!.kind); }
    for (const [i, parts] of splits) replacements.set(i, parts.filter((it) => !it.dead).map((it) => it.b.p));
    if (made.length > 0) { piers.set(k, made); tally.piers += made.length; }
  });
  return { piers, tally };
}
