// Streets that run through a building at the street's own level: those the data says do (tools/mapdata/streets.py
// `passage`: a building passage, a covered or an indoor way), and those that keep their line through a footprint
// (streets/yield.ts `passage_runs`: a through street the building yields to). The street stays a ground street; the
// ruins clear their ground storey along it (ruin-clearance.ts), as they clear a bridge's runout, and what stands over
// it is carried on piers or taken away (ruin-openings.ts). Under a building its ground runs straight from the street at
// one wall to the street at the other (gradePassages).

import type { Grid } from "./base.ts";
import { S } from "./ground.ts";
import { BESIDE } from "./ruin-openings.ts";
import type { Site } from "./statics.ts";
import { binKey, segmentSamples } from "./raster.ts";
import { NOT_DRIVEN, readRoads } from "./streets/yield.ts";

/** A passage's line at the ground, in lattice metres, and the street's width. */
export interface Passage {
  readonly points: { x: number; y: number; z: number }[];
  readonly width: number;
  /** Whether a street's carriageway, any street's, comes within `within` metres of a place: no pier stands there. */
  readonly onStreet?: (x: number, z: number, within: number) => boolean;
}

/** Metres between a passage's points: its height follows the ground, a floor's inside a building. */
const STEP = 4;
/** The side of the squares the streets near a passage are listed by. */
const NEAR = 32;
/** Metres between the places along a passage where it is looked at for a floor under it. */
const LOOK = 0.5;
/** Metres past each end that a passage is followed for the street outside a wall it ends at. */
const PAST = 8;
/**
 * The most a passage's ground departs from its building's floor: its band's edge stays a slope a survivor walks over a
 * 2 m sample (SLOPE_COS 0.71), and a passage raised so keeps the beams and floors over it (ruin-clearance.ts CLEAR).
 */
export const DEPART = 1.25;

type Road = { geometry: { type: string; coordinates: number[][] | number[][][] }; properties: { passage?: boolean; passage_runs?: number[][][]; bridge?: boolean; tunnel?: boolean; width_m?: number; mtfcc?: string; highway?: string | null } };
const runsOf = (f: Road): number[][][] => (f.geometry.type === "MultiLineString" ? (f.geometry.coordinates as number[][][]) : [f.geometry.coordinates as number[][]]);

/**
 * The site's passages, from its road pieces; none where the layer is absent or older than the tag. Each is kept clear
 * as a way is (`growthRoutes`, where the site has them): under a building the ground is the footprint's, no street's
 * sample, so nothing else tells a prop, a parked car or a tree that a street runs there.
 */
export function readPassages(site: Pick<Site, "source" | "toLattice" | "groundAt"> & { growthRoutes?: Site["growthRoutes"] }): Passage[] {
  const lines = readRoads<Road>(site.source);
  const found: { points: Passage["points"]; width: number }[] = [];
  for (const f of lines) {
    // A bridge or a tunnel is not on the ground, whatever else its way is tagged.
    if (f.properties.bridge === true || f.properties.tunnel === true) continue;
    // A tagged passage is its whole line; a street that keeps its line through a footprint, the runs of it inside.
    for (const run of f.properties.passage === true ? runsOf(f) : f.properties.passage_runs ?? []) {
      const ends = run.map(([e, n]) => site.toLattice(e!, n!));
      const points: Passage["points"] = [];
      for (let i = 1; i < ends.length; i++) {
        const [ax, az] = ends[i - 1]!, [bx, bz] = ends[i]!;
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / STEP));
        for (let k = i === 1 ? 0 : 1; k <= steps; k++) points.push({ x: ax + ((bx - ax) * k) / steps, y: 0, z: az + ((bz - az) * k) / steps });
      }
      if (points.length > 1) found.push({ points, width: f.properties.width_m ?? 8 });
    }
  }
  if (found.length === 0) return [];
  // The streets on the ground that come by a passage, by the squares their steps lie in.
  const by = new Set<number>(), near = new Map<number, number[]>();
  for (const p of found) for (const q of p.points) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) by.add(binKey(Math.floor(q.x / NEAR) + dx, Math.floor(q.z / NEAR) + dz));
  for (const f of lines) {
    if (NOT_DRIVEN.has(f.properties.mtfcc ?? "") || NOT_DRIVEN.has(f.properties.highway ?? "") || f.properties.bridge === true || f.properties.tunnel === true) continue;
    const half = (f.properties.width_m ?? 8) / 2;
    for (const run of runsOf(f)) {
      let from: [number, number] | null = null;
      for (const [e, n] of run) {
        const to = site.toLattice(e!, n!);
        if (from) {
          // A long step is listed a part at a time, so each part lies in the squares its ends do.
          const parts = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / NEAR));
          for (let k = 0; k < parts; k++) {
            const [ax, az, bx, bz] = [from[0] + ((to[0] - from[0]) * k) / parts, from[1] + ((to[1] - from[1]) * k) / parts, from[0] + ((to[0] - from[0]) * (k + 1)) / parts, from[1] + ((to[1] - from[1]) * (k + 1)) / parts];
            for (const key of new Set([binKey(Math.floor(ax / NEAR), Math.floor(az / NEAR)), binKey(Math.floor(bx / NEAR), Math.floor(bz / NEAR))])) {
              if (by.has(key)) (near.get(key) ?? near.set(key, []).get(key)!).push(ax, az, bx, bz, half);
            }
          }
        }
        from = to;
      }
    }
  }
  const onStreet = (x: number, z: number, within: number): boolean => {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const list = near.get(binKey(Math.floor(x / NEAR) + dx, Math.floor(z / NEAR) + dz));
      for (let k = 0; list && k < list.length; k += 5) {
        const ax = list[k]!, az = list[k + 1]!, ex = list[k + 2]! - ax, ez = list[k + 3]! - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
        if (Math.hypot(x - ax - ex * t, z - az - ez * t) < list[k + 4]! + within) return true;
      }
    }
    return false;
  };
  for (const p of found) site.growthRoutes?.push({ points: p.points.map((q) => ({ x: q.x, y: site.groundAt(q.x, q.z), z: q.z })), width: p.width });
  return found.map((p) => ({ ...p, onStreet }));
}

/** The passages with each point's height set to the ground there, as it stands when called. */
export function onGround(passages: readonly Passage[], groundAt: (x: number, z: number) => number): Passage[] {
  return passages.map((p) => ({ ...p, points: p.points.map((q) => ({ x: q.x, y: groundAt(q.x, q.z), z: q.z })) }));
}

/**
 * The samples within half its width, BESIDE and `more` metres of each passage's line. With no more, its band: the ground
 * storey the clearance opens, which no building levels or cuts; the piers beside it stand on the floor past it.
 */
export function passageBand(grid: Grid, passages: readonly Passage[], more = 0): Set<number> {
  const band = new Set<number>();
  for (const p of passages) for (let k = 1; k < p.points.length; k++) segmentSamples(grid, p.points[k - 1]!, p.points[k]!, p.width / 2 + BESIDE + more, (i) => band.add(i));
  return band;
}

/**
 * Grades each passage's ground where it runs over a levelled floor, a floor sample of a footprint whose base `levelled`
 * gives: on its band's floor samples, a straight grade along its line from the street's ground just outside the wall it
 * goes in by to the street's ground just outside the wall it comes out by, never more than DEPART off that base. A
 * stretch whose band holds a sample of `walked`, where the building's ground storey is walked, stays at its floor, as
 * does a band's floor no stretch runs over.
 */
export function gradePassages(site: Pick<Site, "ground">, passages: readonly Passage[], levelled: ReadonlyMap<number, number>, walked: ReadonlySet<number> = new Set(), fixed: ReadonlySet<number> = new Set()): void {
  const { grid: g, height, surface, water, lakes, heaps } = site.ground;
  const sampleAt = (x: number, z: number): number => {
    const col = Math.round((g.x1 - x) / g.cell), row = Math.round((g.z1 - z) / g.cell);
    return row < 0 || col < 0 || row >= g.nz || col >= g.nx ? -1 : row * g.nx + col;
  };
  const xOf = (i: number): number => g.x1 - (i % g.nx) * g.cell, zOf = (i: number): number => g.z1 - Math.floor(i / g.nx) * g.cell;
  const floor = (i: number): boolean => i >= 0 && surface[i] === S.FLOOR && levelled.has(heaps.owner[i]!);
  const dry = (i: number): boolean => i >= 0 && !water[i] && !lakes?.body[i];
  // The bands' floor samples, and those a stretch was graded over.
  const band = new Set<number>(), graded = new Set<number>();
  for (const p of passages) {
    // Its line without repeated points, and the metres along it to each.
    const xs: number[] = [], zs: number[] = [], at: number[] = [];
    for (const q of p.points) {
      const k = xs.length, leg = k === 0 ? 0 : Math.hypot(q.x - xs[k - 1]!, q.z - zs[k - 1]!);
      if (k > 0 && leg < 1e-6) continue;
      xs.push(q.x); zs.push(q.z); at.push(k === 0 ? 0 : at[k - 1]! + leg);
    }
    const n = xs.length;
    if (n < 2) continue;
    // A place along it, and the metres along it to a place, carry its first and last legs on past its ends.
    const pointAt = (s: number): [number, number] => {
      let k = 1;
      while (k < n - 1 && at[k]! < s) k++;
      const t = (s - at[k - 1]!) / (at[k]! - at[k - 1]!);
      return [xs[k - 1]! + (xs[k]! - xs[k - 1]!) * t, zs[k - 1]! + (zs[k]! - zs[k - 1]!) * t];
    };
    const along = (x: number, z: number): number => {
      let best = Infinity, s = 0;
      for (let k = 1; k < n; k++) {
        const ax = xs[k - 1]!, az = zs[k - 1]!, ex = xs[k]! - ax, ez = zs[k]! - az, l = at[k]! - at[k - 1]!;
        let t = ((x - ax) * ex + (z - az) * ez) / (l * l);
        if (k > 1) t = Math.max(0, t);
        if (k < n - 1) t = Math.min(1, t);
        const d = Math.hypot(x - ax - ex * t, z - az - ez * t);
        if (d < best) [best, s] = [d, at[k - 1]! + l * t];
      }
      return s;
    };
    // The samples under it every LOOK metres, from PAST before its start to PAST after its end.
    const length = at[n - 1]!, steps = Math.ceil((length + 2 * PAST) / LOOK);
    const on = Array.from({ length: steps + 1 }, (_, k) => sampleAt(...pointAt(k * LOOK - PAST)));
    // Each run of them on a floor that meets the line, between the street's samples just before it and just after it.
    const stretches: { from: number; to: number; sa: number; ha: number; sb: number; hb: number }[] = [];
    for (let k = 0; k <= steps; k++) {
      if (!floor(on[k]!)) continue;
      let end = k;
      while (end < steps && floor(on[end + 1]!)) end++;
      const first = k * LOOK - PAST, last = end * LOOK - PAST, a = on[k - 1] ?? -1, b = on[end + 1] ?? -1;
      if (last >= 0 && first <= length && dry(a) && dry(b)) {
        const sa = along(xOf(a), zOf(a)), sb = along(xOf(b), zOf(b));
        if (sb > sa) stretches.push({ from: first - LOOK, to: last + LOOK, sa, ha: height[a]!, sb, hb: height[b]! });
      }
      k = end;
    }
    const own = [...passageBand(g, [p])].filter(floor).map((i) => {
      const s = along(xOf(i), zOf(i));
      return { i, s, st: stretches.find((r) => s >= r.from && s <= r.to) };
    });
    // A stretch across which the building's ground storey is walked keeps the floor it is walked on.
    const held = new Set(own.filter(({ i, st }) => st && walked.has(i)).map(({ st }) => st));
    for (const { i, s, st } of own) {
      // The ground a bridge's road runs onto its deck over is the bridge's, graded to its slabs.
      if (fixed.has(i)) continue;
      band.add(i);
      if (!st || held.has(st)) continue;
      const base = levelled.get(heaps.owner[i]!)!, grade = st.ha + (st.hb - st.ha) * Math.max(0, Math.min(1, (s - st.sa) / (st.sb - st.sa)));
      height[i] = Math.max(base - DEPART, Math.min(base + DEPART, grade));
      graded.add(i);
    }
  }
  // A band's floor that no stretch runs over, past a run's end or along a way that ends indoors, is its building's floor.
  for (const i of band) if (!graded.has(i)) height[i] = levelled.get(heaps.owner[i]!)!;
}
