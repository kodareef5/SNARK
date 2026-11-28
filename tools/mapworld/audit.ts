// A built map's audit: scans of the whole map as the server holds it, one JSON line a check. A gate's count must be 0.
//   bun tools/mapworld/audit.ts <map.snmap>

import { readFileSync } from "node:fs";
import { CORE_CONTENT } from "../../content/core.ts";
import { isDock, isMoored } from "../../content/docks.ts";
import { compileContent, withContent, type Registry } from "../../shared/content/registry.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { BUILDING_NAMED, blankFrame } from "../../shared/world/buildings.ts";
import { frame, frameOf } from "../../shared/world/frame.ts";
import { HIT_PREFIX } from "../../shared/world/bends.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import { bendOf, mapHeightfield, parseMap, placeStatics, staticKinds, type MapFile } from "../../shared/world/mapfile.ts";
import { Found, StructureStore } from "../../shared/world/structures.ts";
import { bearingReport, eachBuilding, type BearingCount, type BearingReport } from "../bearing.ts";
import { openBands, unreached, type FloodPiece } from "./floating.ts";
import { CLEAR, rimOver, squaresByBody, squaresOf, wayOut, type Part, type Squares } from "./way-out.ts";

/** A map opened for the checks: its ground, and its statics set down as a server's. */
export interface Audited {
  readonly map: MapFile;
  readonly reg: Registry;
  readonly hf: Heightfield;
  readonly structs: StructureStore;
  /** The map's kinds as content indices. */
  readonly kindOf: Uint16Array;
  readonly sizeX: number;
  readonly sizeZ: number;
}

/** A check's answer: `count` is what a gate holds to 0, the rest says what was counted. */
export interface Check {
  readonly check: string;
  readonly gate: boolean;
  readonly count: number;
  readonly [more: string]: unknown;
}

export function openMap(bytes: Uint8Array): Audited {
  const map = parseMap(bytes);
  const reg = withContent(compileContent(CORE_CONTENT).registry!, map.content?.defs ?? []);
  const hf = mapHeightfield({ ...map, tint: new Uint8Array(0) });
  const structs = new StructureStore(map.dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  placeStatics(map, structs, reg);
  return { map, reg, hf, structs, kindOf: staticKinds(map.statics, reg), sizeX: map.dims.chunksX * CHUNK_SIZE, sizeZ: map.dims.chunksZ * CHUNK_SIZE };
}

const at = (x: number, y: number, z: number): string => `${x.toFixed(1)}, ${y.toFixed(2)}, ${z.toFixed(1)}`;
const found = new Found();

/** The ground a building's piece at (x, z) stands from: the land, or the water's surface where it is higher, as a wharf's. */
function groundAt(w: Audited, x: number, z: number): number {
  const px = Math.min(w.sizeX - 0.01, Math.max(0, x)), pz = Math.min(w.sizeZ - 0.01, Math.max(0, z));
  return Math.max(w.hf.heightAt(px, pz), w.hf.waterAt(px, pz));
}

/** (x, z) in the frame of the static in `row`. */
function into(w: Audited, row: number, x: number, z: number): [number, number] {
  const s = w.map.statics;
  frameOf(s.yaw[row]!, 0);
  const dx = x - s.x[row]!, dz = z - s.z[row]!;
  return [dx * frame.cos - dz * frame.sin, dx * frame.sin + dz * frame.cos];
}

/** Where the last `pieceAt` found its piece. */
const hit = { chunk: 0, slot: 0 };

/**
 * The row of a static, not `self` and wanted by `counts`, one of whose boxes holds (x, z) widened by `r` between y0 and y1;
 * -1 for none. A kind of hulls alone (a ramp, a road deck) has no box and is never found: its bounding box is mostly air.
 */
function pieceAt(w: Audited, x: number, z: number, y0: number, y1: number, r: number, self: number, counts: (row: number, chunk: number, slot: number) => boolean): number {
  const { map, reg, structs, kindOf } = w, s = map.statics, parts = reg.parts!;
  const pad = Math.max(r, 0.05);
  const m = structs.query(x - pad, z - pad, x + pad, z + pad, found, y0, y1);
  for (let q = 0; q < m; q++) {
    const ref = found.refs[q]!, chunk = Math.floor(ref / 65536), slot = ref & 0xffff;
    const row = s.first[chunk]! + slot;
    if (row === self || !counts(row, chunk, slot)) continue;
    const k = kindOf[s.kind[row]!]!;
    const [lx, lz] = into(w, row, x, z);
    for (let p = parts.start[k]! * 6; p < parts.start[k + 1]! * 6; p += 6) {
      const cy = s.y[row]! + parts.box[p + 1]!;
      if (!(cy + parts.box[p + 4]! > y0 && cy - parts.box[p + 4]! < y1 && Math.abs(lx - parts.box[p]!) < parts.box[p + 3]! + r && Math.abs(lz - parts.box[p + 2]!) < parts.box[p + 5]! + r)) continue;
      [hit.chunk, hit.slot] = [chunk, slot];
      return row;
    }
  }
  return -1;
}

/** Pieces whose origin is off the map, and buildings whose frame's middle is, with the pieces theirs. */
export function offMap(w: Audited): Check {
  const { map, sizeX, sizeZ } = w, s = map.statics, b = map.buildings;
  const off = (x: number, z: number): boolean => !(x >= 0 && x <= sizeX && z >= 0 && z <= sizeZ);
  let pieces = 0, buildings = 0, theirs = 0;
  const first: string[] = [];
  for (let r = 0; r < s.length; r++) {
    if (!off(s.x[r]!, s.z[r]!)) continue;
    pieces++;
    if (first.length < 3) first.push(`${s.kinds[s.kind[r]!]} at ${at(s.x[r]!, s.y[r]!, s.z[r]!)}`);
  }
  const fr = blankFrame();
  for (const h of b?.handles() ?? []) {
    b!.frame(h, fr);
    if (!off(fr.x, fr.z)) continue;
    buildings++;
    b!.eachRun(h, (_chunk, _slot, count) => (theirs += count));
    if (first.length < 3) first.push(`${b!.kind(h)} ${b!.id(h)} at ${fr.x.toFixed(1)}, ${fr.z.toFixed(1)}`);
  }
  return { check: "pieces off the map", gate: true, count: pieces + buildings, pieces, buildings, piecesOfThoseBuildings: theirs, first };
}

/**
 * Later copies of a piece: the same kind, place, turn and bend, as the build takes out (twins.ts). The collision boxes
 * the map's reader makes under a bent piece (bends.ts madeHits) are no layer's to place, and one piece makes the same box
 * twice where a chord is a hair longer than its boxes: the two fall within a step of the map's lattice. Those are counted
 * apart and fail nothing.
 */
export function twins(w: Audited): Check {
  const s = w.map.statics;
  const made = s.kinds.map((id) => id.startsWith(HIT_PREFIX));
  const seen = new Set<string>();
  let count = 0, madeBoxesTwice = 0;
  const first: string[] = [];
  for (let c = 0; c + 1 < s.first.length; c++) {
    const [a, e] = [s.first[c]!, s.first[c + 1]!];
    if (e - a < 2) continue;
    seen.clear();
    const bends = s.bends.get(c);
    for (let r = a; r < e; r++) {
      const bend = bends ? bendOf(bends, r - a) : null;
      const key = `${s.kind[r]},${s.x[r]},${s.y[r]},${s.z[r]},${s.yaw[r]}${bend ? `,${bend.join(" ")}` : ""}`;
      if (!seen.has(key)) { seen.add(key); continue; }
      if (made[s.kind[r]!]) { madeBoxesTwice++; continue; }
      count++;
      if (first.length < 3) first.push(`${s.kinds[s.kind[r]!]} at ${at(s.x[r]!, s.y[r]!, s.z[r]!)}`);
    }
  }
  return { check: "pieces placed twice", gate: true, count, of: s.length, madeBoxesTwice, first };
}

const waterGrid = (w: Audited): Squares | null => (w.map.water ? squaresOf(w.map.water, w.map.dims) : null);

/**
 * Bodies that go on from a row's last square into the next row's first with no way between the two on the map: a lake
 * grown across the edge of its array.
 */
export function lakeWraps(w: Audited): Check {
  const g = waterGrid(w);
  if (!g) return { check: "lakes wrapping a map edge", gate: true, count: 0, bodies: 0 };
  const { body, wx, wz } = g;
  const wrapped = new Map<number, string>();
  /** Whether `b`'s squares join (i0, j0) to (i1, j1), by sides and corners. */
  const joined = (b: number, i0: number, j0: number, i1: number, j1: number): boolean => {
    const seen = new Set<number>([j0 * wx + i0]), queue = [j0 * wx + i0];
    for (let q = 0; q < queue.length; q++) {
      const k = queue[q]!, i = k % wx, j = (k - i) / wx;
      if (i === i1 && j === j1) return true;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const [a, c] = [i + di, j + dj];
        if (a < 0 || c < 0 || a >= wx || c >= wz || body[c * wx + a] !== b || seen.has(c * wx + a)) continue;
        seen.add(c * wx + a);
        queue.push(c * wx + a);
      }
    }
    return false;
  };
  for (let j = 0; j + 1 < wz; j++) {
    const b = body[j * wx + wx - 1]!;
    if (b === 0 || wrapped.has(b) || body[(j + 1) * wx] !== b || joined(b, wx - 1, j, 0, j + 1)) continue;
    wrapped.set(b, `body ${b}${w.map.water!.bodies[b - 1]!.name ? ` "${w.map.water!.bodies[b - 1]!.name}"` : ""} at z ${j * w.map.water!.cell}`);
  }
  return { check: "lakes wrapping a map edge", gate: true, count: wrapped.size, bodies: w.map.water!.bodies.length, first: [...wrapped.values()].slice(0, 3) };
}

/**
 * Moored hulls and hulks with a point of the inner nine tenths of one of their boxes inside another piece's box. A dock's
 * pieces do not count: a hull lies against its dock.
 */
export function hullsInPieces(w: Audited): Check {
  const { map, reg, kindOf } = w, s = map.statics, parts = reg.parts!;
  const hull = s.kinds.map((id) => isMoored(id) || id.startsWith("core:hulk_"));
  const solid = s.kinds.map((id) => !isDock(id));
  let hulls = 0, count = 0;
  const first: string[] = [];
  for (let r = 0; r < s.length; r++) {
    if (!hull[s.kind[r]!]) continue;
    hulls++;
    const k = kindOf[s.kind[r]!]!;
    frameOf(s.yaw[r]!, 0);
    const [cos, sin] = [frame.cos, frame.sin];
    const [b0, b1] = [parts.start[k]!, parts.start[k + 1]!];
    const boxes = b0 === b1 ? [0, 0, 0, reg.halfX[k]!, reg.halfY[k]!, reg.halfZ[k]!] : Array.from(parts.box.subarray(b0 * 6, b1 * 6));
    let inside = -1;
    for (let p = 0; p < boxes.length && inside < 0; p += 6) {
      const [bx, by, bz, hx, hy, hz] = [boxes[p]!, boxes[p + 1]!, boxes[p + 2]!, boxes[p + 3]! * 0.9, boxes[p + 4]! * 0.9, boxes[p + 5]! * 0.9];
      const [nx, nz] = [Math.max(1, Math.ceil(hx * 4)), Math.max(1, Math.ceil(hz * 4))];
      for (let j = 0; j <= nz && inside < 0; j++) for (let i = 0; i <= nx && inside < 0; i++) {
        const [lx, lz] = [bx - hx + (2 * hx * i) / nx, bz - hz + (2 * hz * j) / nz];
        inside = pieceAt(w, s.x[r]! + lx * cos + lz * sin, s.z[r]! - lx * sin + lz * cos, s.y[r]! + by - hy, s.y[r]! + by + hy, 0, r, (row) => solid[s.kind[row]!]!);
      }
    }
    if (inside < 0) continue;
    count++;
    if (first.length < 3) first.push(`${s.kinds[s.kind[r]!]} at ${at(s.x[r]!, s.y[r]!, s.z[r]!)} in ${s.kinds[s.kind[inside]!]}`);
  }
  return { check: "hulls inside other pieces", gate: true, count, hulls, first };
}

/** Metres of a body's edge that make it walled, and how far over what it meets its surface must stand there. */
const WALL_METRES = 10, WALL_STEP = 0.25;

/**
 * Bodies whose water ends in a wall: at least WALL_METRES of their wet squares' outer edge where the surface stands more
 * than WALL_STEP over the ground there, or over the water of the square past it.
 */
export function waterWalls(w: Audited): Check {
  const g = waterGrid(w), water = w.map.water;
  if (!g || !water) return { check: "water ending in a wall", gate: false, count: 0, bodies: 0 };
  const { body, wx, wz } = g, cell = water.cell, n = water.bodies.length, sea = w.map.seaLevel;
  const H = (i: number, j: number): number => w.hf.heightAt(i * cell, j * cell);
  const wall = new Float64Array(n + 1), most = new Float32Array(n + 1), wet = new Uint32Array(n + 1), place = new Float64Array(2 * (n + 1));
  for (let j = 0; j < wz; j++) for (let i = 0; i < wx; i++) {
    const b = body[j * wx + i]!;
    if (b === 0) continue;
    const S = water.surface[b]!, [h00, h10, h01, h11] = [H(i, j), H(i + 1, j), H(i, j + 1), H(i + 1, j + 1)];
    if (!(Math.min(h00, h10, h01, h11) < S)) continue;
    wet[b]!++;
    for (const [di, dj, edge] of [[1, 0, (h10 + h11) / 2], [-1, 0, (h00 + h01) / 2], [0, 1, (h01 + h11) / 2], [0, -1, (h00 + h10) / 2]] as const) {
      const [a, c] = [i + di, j + dj];
      if (a < 0 || c < 0 || a >= wx || c >= wz || body[c * wx + a] === b || !(edge < S)) continue;
      const next = body[c * wx + a] === 0 ? sea : water.surface[body[c * wx + a]!]!;
      const drop = S - Math.max(edge, next);
      if (!(drop > WALL_STEP)) continue;
      wall[b]! += cell;
      if (drop > most[b]!) [most[b], place[b * 2], place[b * 2 + 1]] = [drop, (i + 0.5) * cell, (j + 0.5) * cell];
    }
  }
  let count = 0, over1 = 0, small = 0, metres = 0, worst = 0;
  for (let b = 1; b <= n; b++) {
    metres += wall[b]!;
    if (wall[b]! < WALL_METRES) continue;
    count++;
    if (most[b]! > 1) over1++;
    if (wet[b]! * cell * cell < 1000) small++;
    if (worst === 0 || wall[b]! * most[b]! > wall[worst]! * most[worst]!) worst = b;
  }
  return { check: "water ending in a wall", gate: false, count, bodies: n, byOverAMetre: over1, wetUnder1000SquareMetres: small, wallMetres: metres,
    worst: worst ? `body ${worst} at ${place[worst * 2]}, ${place[worst * 2 + 1]}: ${wall[worst]} m of wall, ${most[worst]!.toFixed(2)} m at the most` : null };
}

/** A street as the street checks walk it: its centre line (x, z, x, z...), its type, and each side's kerb from that line. */
export interface StreetLine {
  readonly xz: ArrayLike<number>;
  readonly type: number;
  readonly sides?: readonly [{ readonly kerb: number }, { readonly kerb: number }];
}

/** The map's stretches of street, each once. */
function streetLines(w: Audited): StreetLine[] {
  const all: StreetLine[] = [], keys = new Set<string>();
  // A stretch that reaches several sectors is in each one's part.
  for (const p of w.map.streets ?? []) for (const st of p.part!.stretches) {
    const key = `${st.type},${st.seed},${st.xz[0]},${st.xz[1]},${st.xz.length},${st.xz[st.xz.length - 2]}`;
    if (!keys.has(key)) { keys.add(key); all.push(st); }
  }
  return all;
}

/** Metres inside its kerb that a street's lane edge is walked. */
const LANE_EDGE = 0.6;
const WALKED = ["centre line", "left lane edge", "right lane edge"] as const;

/** How far to its left each line of a street the checks walk lies: its centre, then its lane edges, NaN for one it has not. */
function walkedLines(st: StreetLine): [number, number, number] {
  const left = (st.sides?.[0].kerb ?? 0) - LANE_EDGE, right = (st.sides?.[1].kerb ?? 0) - LANE_EDGE;
  return [0, left > 0 ? left : NaN, right > 0 ? -right : NaN];
}

/** A walk's runs of samples that stand in one building, and its claim on each 2 m place, so two streets that cross count it once. */
class Runs {
  readonly seen: Int32Array;
  readonly byType: number[] = [];
  samples = 0;
  blocked = 0;
  runs = 0;
  long = 0;
  metres = 0;
  longest = 0;
  where = "";
  private run = 0;
  private of = -1;
  private type = 0;
  private x0 = 0;
  private z0 = 0;

  constructor(cells: number) {
    this.seen = new Int32Array(cells);
  }

  /** Whether stretch `k` may sample place `cell`, which it then holds. */
  claims(cell: number, k: number): boolean {
    if (this.seen[cell] !== 0 && this.seen[cell] !== k + 1) return false;
    this.seen[cell] = k + 1;
    return true;
  }

  /** A sample `metres` long of a street of `type` at (x, z), in the building of id `id`, or in none for -1. */
  sample(id: number, type: number, x: number, z: number, metres: number): void {
    this.samples++;
    if (id < 0) {
      this.end();
      return;
    }
    this.blocked++;
    if (id !== this.of) {
      this.end();
      this.runs++;
      [this.of, this.type, this.x0, this.z0] = [id, type, x, z];
    }
    this.run += metres;
  }

  end(): void {
    if (this.run >= 4) {
      this.long++;
      this.metres += this.run;
      this.byType[this.type] = (this.byType[this.type] ?? 0) + 1;
      if (this.run > this.longest) [this.longest, this.where] = [this.run, `${this.x0.toFixed(1)}, ${this.z0.toFixed(1)}`];
    }
    [this.run, this.of] = [0, -1];
  }

  fields(): { count: number; runsOfAnyLength: number; metres: number; samples: number; samplesBlocked: number; byStreetType: number[]; longest: string | null } {
    return { count: this.long, runsOfAnyLength: this.runs, metres: Math.round(this.metres), samples: this.samples, samplesBlocked: this.blocked, byStreetType: Array.from(this.byType, (v) => v ?? 0), longest: this.longest ? `${this.longest.toFixed(0)} m from ${this.where}` : null };
  }
}

/**
 * Runs of 4 m or more of a street where a body 0.8 m wide, from 0.6 to 1.8 m over the ground, would stand in a building's
 * piece: on its centre line or on a lane edge, LANE_EDGE inside a kerb. `centreLine` counts the centre line alone, as this
 * check first did. `lines` are the streets, the map's own if not given. A run is in one building.
 */
export function streetsThroughBuildings(w: Audited, lines?: readonly StreetLine[]): Check {
  const { map, hf, sizeX, sizeZ } = w, b = map.buildings;
  const check = "streets through buildings";
  if (!b) return { check, gate: false, count: 0, samples: 0 };
  const gx = Math.ceil(sizeX / 2), cells = gx * Math.ceil(sizeZ / 2);
  const centre = new Runs(cells), lanes = new Runs(cells);
  const on = (x: number, z: number): boolean => x >= 0 && z >= 0 && x < sizeX && z < sizeZ;
  /** The id of the building a body at (x, z) would stand in, or -1. */
  const inBuilding = (x: number, z: number): number => {
    const y = hf.heightAt(x, z);
    return pieceAt(w, x, z, y + 0.6, y + 1.8, 0.4, -1, (_row, chunk, slot) => b.buildingOf(chunk, slot) >= 0) < 0 ? -1 : b.id(b.buildingOf(hit.chunk, hit.slot));
  };
  (lines ?? streetLines(w)).forEach((st, k) => {
    const offsets = walkedLines(st);
    for (let q = 0; q + 3 < st.xz.length; q += 2) {
      const [ax, az, bx, bz] = [st.xz[q]!, st.xz[q + 1]!, st.xz[q + 2]!, st.xz[q + 3]!];
      const length = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.round(length / 2));
      // Its left, a quarter turn counter-clockwise from the way it runs.
      const nx = length > 0 ? -(bz - az) / length : 0, nz = length > 0 ? (bx - ax) / length : 0;
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        // A place two streets cross is the first one's. -2 is a centre not yet asked.
        let middle = -2, walked = false, id = -1;
        if (on(x, z) && centre.claims(Math.floor(z / 2) * gx + Math.floor(x / 2), k)) centre.sample((middle = inBuilding(x, z)), st.type, x, z, length / steps);
        for (const d of offsets) {
          const px = x + nx * d, pz = z + nz * d;
          if (Number.isNaN(d) || !on(px, pz) || !lanes.claims(Math.floor(pz / 2) * gx + Math.floor(px / 2), k)) continue;
          walked = true;
          const of = d === 0 && middle !== -2 ? middle : inBuilding(px, pz);
          if (id < 0) id = of;
        }
        if (walked) lanes.sample(id, st.type, x, z, length / steps);
      }
    }
    centre.end();
    lanes.end();
  });
  return { check, gate: false, ...lanes.fields(), centreLine: centre.fields() };
}

/** Metres between a street's samples, the most two next to each other may lie apart, and the most its ground may rise or fall between them. */
const STEP_EVERY = 1, STEP_NEAR = 1.5, STEP_MOST = 0.35;

/**
 * Places where a street's ground steps. Its centre line and its lane edges are sampled every STEP_EVERY metres on the
 * built ground, and two samples next to each other on one of them that differ by more than STEP_MOST are a jump. Jumps
 * one after another along a street are one step. `lines` are the streets, the map's own if not given.
 */
export function streetsThatStep(w: Audited, lines?: readonly StreetLine[]): Check {
  const { hf, sizeX, sizeZ } = w, check = "streets that step";
  const gx = Math.ceil(sizeX / 2), seen = new Int32Array(gx * Math.ceil(sizeZ / 2));
  const on = (x: number, z: number): boolean => x >= 0 && z >= 0 && x < sizeX && z < sizeZ;
  // The biggest jump of each street type: the examples are of different types.
  const byType: number[] = [], biggest = new Map<number, { jump: number; text: string }>();
  let count = 0, jumps = 0, overAMetre = 0, stretches = 0, samples = 0, metres = 0;
  // Each walked line's last sample: x, z and the ground's height there.
  const last = new Float64Array(9);
  const all = lines ?? streetLines(w);
  all.forEach((st, k) => {
    const offsets = walkedLines(st);
    let first = true, stepping = false, steps = 0, most = 0, where = "";
    const sample = (x: number, z: number, nx: number, nz: number): void => {
      samples++;
      // The pair this sample ends is the first street's to sample the place of its middle on the centre line.
      const mx = (x + last[0]!) / 2, mz = (z + last[1]!) / 2, cell = Math.floor(mz / 2) * gx + Math.floor(mx / 2);
      const judged = !first && on(mx, mz) && (seen[cell] === 0 || seen[cell] === k + 1);
      if (judged) seen[cell] = k + 1;
      let jumped = false;
      for (let line = 0; line < 3; line++) {
        const d = offsets[line]!, at = line * 3, px = x + nx * d, pz = z + nz * d;
        if (Number.isNaN(d)) continue;
        const y = on(px, pz) ? hf.heightAt(px, pz) : NaN, jump = Math.abs(y - last[at + 2]!);
        if (judged && jump > STEP_MOST && Math.hypot(px - last[at]!, pz - last[at + 1]!) <= STEP_NEAR) {
          jumps++;
          jumped = true;
          if (jump > 1) overAMetre++;
          if (jump > most) [most, where] = [jump, `type ${st.type} at ${px.toFixed(1)}, ${pz.toFixed(1)}: ${jump.toFixed(2)} m on its ${WALKED[line]}`];
        }
        [last[at], last[at + 1], last[at + 2]] = [px, pz, y];
      }
      if (judged) {
        if (jumped && !stepping) steps++;
        stepping = jumped;
      }
      first = false;
    };
    let carry = 0, x = 0, z = 0, nx = 0, nz = 0, any = false;
    for (let q = 0; q + 3 < st.xz.length; q += 2) {
      const ax = st.xz[q]!, az = st.xz[q + 1]!, bx = st.xz[q + 2]!, bz = st.xz[q + 3]!, length = Math.hypot(bx - ax, bz - az);
      if (!(length > 0)) continue;
      [nx, nz] = [-(bz - az) / length, (bx - ax) / length];
      let t = carry;
      for (; t < length; t += STEP_EVERY) sample(ax + ((bx - ax) * t) / length, az + ((bz - az) * t) / length, nx, nz);
      [carry, x, z, any] = [t - length, bx, bz, true];
      metres += length;
    }
    // Its last point, under a step from the sample before it.
    if (any) sample(x, z, nx, nz);
    if (steps === 0) return;
    count += steps;
    stretches++;
    byType[st.type] = (byType[st.type] ?? 0) + steps;
    if (most > (biggest.get(st.type)?.jump ?? 0)) biggest.set(st.type, { jump: most, text: where });
  });
  return {
    check, gate: false, count, jumps, jumpsOverAMetre: overAMetre, stretches, of: all.length, samples, metres: Math.round(metres), byStreetType: Array.from(byType, (v) => v ?? 0),
    biggest: [...biggest.values()].sort((a, b) => b.jump - a.jump).slice(0, 3).map((b) => b.text),
  };
}

/**
 * Ground-storey door canopies whose building's floor stands more than half a metre over or under the ground 1.5 m out
 * from them. A canopy marks a way in whether or not the build laid an approach to it.
 */
export function doorsOffGround(w: Audited): Check {
  const { map, hf, sizeX, sizeZ } = w, s = map.statics, b = map.buildings;
  const check = "doors off the ground";
  if (!b) return { check, gate: false, count: 0, doors: 0 };
  const canopy = s.kinds.map((id) => id.startsWith("core:zruin_zentry"));
  const fr = blankFrame();
  let doors = 0, count = 0, over1 = 0, above = 0, worst = 0, where = "";
  for (let c = 0; c + 1 < s.first.length; c++) for (let r = s.first[c]!; r < s.first[c + 1]!; r++) {
    if (!canopy[s.kind[r]!] || b.storeyOf(c, r - s.first[c]!) !== 0) continue;
    const h = b.buildingOf(c, r - s.first[c]!);
    b.frame(h, fr);
    doors++;
    // Out is the canopy's own +z or -z, whichever leaves its building's middle.
    frameOf(s.yaw[r]!, 0);
    const out = (s.x[r]! - fr.x) * frame.sin + (s.z[r]! - fr.z) * frame.cos < 0 ? -1.5 : 1.5;
    const [x, z] = [Math.max(0, Math.min(sizeX, s.x[r]! + frame.sin * out)), Math.max(0, Math.min(sizeZ, s.z[r]! + frame.cos * out))];
    const d = fr.base - hf.heightAt(x, z);
    if (!(Math.abs(d) > 0.5)) continue;
    count++;
    if (d > 0) above++;
    if (Math.abs(d) > 1) over1++;
    if (Math.abs(d) > Math.abs(worst)) [worst, where] = [d, at(x, fr.base, z)];
  }
  return { check, gate: false, count, doors, floorAboveGround: above, floorBelowGround: count - above, byOverAMetre: over1, worst: count ? `floor at ${where}, ${worst > 0 ? "+" : ""}${worst.toFixed(2)} m from the ground` : null };
}

/**
 * Building pieces no part of which shows: the top of their boxes 0.25 m under the ground at their middle and at the four
 * corners of their kind's box. `atTheMiddle` counts those under at the middle, as the first audit did.
 */
export function piecesUnderGround(w: Audited): Check {
  const { map, reg, hf, structs, kindOf, sizeX, sizeZ } = w, s = map.statics, b = map.buildings;
  const piece = s.kinds.map((id) => /^core:z{1,2}ruin_/.test(id) && !id.startsWith("core:zruin_zentry") && !id.startsWith("core:zzruin_floorroad"));
  let pieces = 0, middle = 0, count = 0, ofNoBuilding = 0, deepest = 0, where = "";
  for (let c = 0; c + 1 < s.first.length; c++) for (let r = s.first[c]!; r < s.first[c + 1]!; r++) {
    if (!piece[s.kind[r]!]) continue;
    pieces++;
    const k = kindOf[s.kind[r]!]!, [x, y, z] = [s.x[r]!, s.y[r]!, s.z[r]!];
    const top = y + structs.top[k]!, g = hf.heightAt(x, z);
    if (!(top < g - 0.25)) continue;
    middle++;
    frameOf(s.yaw[r]!, 0);
    let least = g;
    for (const [ax, az] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const [lx, lz] = [ax * reg.halfX[k]!, az * reg.halfZ[k]!];
      least = Math.min(least, hf.heightAt(Math.max(0, Math.min(sizeX, x + lx * frame.cos + lz * frame.sin)), Math.max(0, Math.min(sizeZ, z - lx * frame.sin + lz * frame.cos))));
    }
    if (!(top < least - 0.25)) continue;
    count++;
    if (!b || b.buildingOf(c, r - s.first[c]!) < 0) ofNoBuilding++;
    if (least - top > deepest) [deepest, where] = [least - top, `${s.kinds[s.kind[r]!]} at ${at(x, y, z)}`];
  }
  return { check: "building pieces under the ground", gate: false, count, pieces, atTheMiddle: middle, ofNoBuilding, deepest: count ? `${where}, its top ${deepest.toFixed(2)} m under` : null };
}

/** A body of water as a survivor meets it. */
export interface Swum {
  readonly body: number;
  /** Squares of it with water in them, and the most water over one of their corners. */
  readonly wet: number;
  readonly depth: number;
  /** Whether a survivor set down in a part of it swims. */
  readonly swims: boolean;
  /**
   * Whether it gets out of every part it swims in, or of every part where it swims in none; null where a part was not
   * settled and none caught it: too big to search, or a search that ran past its places.
   */
  readonly out: boolean | null;
  /** How many other bodies' squares touch its own or theirs. */
  readonly touches: number;
  /** Its parts, each walked (way-out.ts). */
  readonly parts: readonly Part[];
}

/** The most wet squares of a body counted among the pits: 10,000 m2 of 2 m squares, a resort's pool or a pond. */
const WALKED_SQUARES = 2500;

const swumOf = new WeakMap<Audited, Swum[]>();

/**
 * Each body with water, as the game's own stepper finds it with every piece standing (way-out.ts): a survivor set down
 * in each of its parts swims or not by the content's swim depth, and from there gets out or does not, by a straight walk
 * or a search of the stepper's moves, onto dry ground that is no body's and CLEAR metres past its own squares.
 */
export function bodiesSwum(w: Audited): Swum[] {
  const had = swumOf.get(w);
  if (had) return had;
  const g = waterGrid(w), water = w.map.water;
  if (!g || !water) return [];
  const { body, wx, wz } = g, n = water.bodies.length, of = squaresByBody(g, n);
  const group = Int32Array.from({ length: n + 1 }, (_, b) => b);
  const root = (b: number): number => { while (group[b] !== b) b = group[b] = group[group[b]!]!; return b; };
  for (let j = 0; j < wz; j++) for (let i = 0; i < wx; i++) {
    const b = body[j * wx + i]!;
    if (b === 0) continue;
    for (const o of [i + 1 < wx ? body[j * wx + i + 1]! : 0, j + 1 < wz ? body[(j + 1) * wx + i]! : 0]) if (o !== 0 && o !== b) group[root(o)] = root(b);
  }
  const walk = wayOut({ ...w, water }, g), walked: [number, Part[]][] = [];
  for (let b = 1; b <= n; b++) {
    const parts = of[b]!.length > 0 ? walk(b, of[b]!) : [];
    if (parts.length > 0) walked.push([b, parts]);
  }
  const together = new Map<number, number>();
  for (const [b] of walked) together.set(root(b), (together.get(root(b)) ?? 0) + 1);
  const out = walked.map(([b, parts]): Swum => {
    const swum = parts.filter((p) => p.swims), judged = swum.length > 0 ? swum : parts;
    return { body: b, wet: parts.reduce((sum, p) => sum + p.squares.length, 0), depth: Math.max(...parts.map((p) => p.depth)), swims: swum.length > 0,
      out: judged.some((p) => p.out === false) ? false : judged.some((p) => p.out === null) ? null : true, touches: together.get(root(b))! - 1, parts };
  });
  swumOf.set(w, out);
  return out;
}

/** Pairs of bodies with a square of one beside a square of the other. */
export function touchingPairs(w: Audited): number {
  const g = waterGrid(w);
  if (!g) return 0;
  const { body, wx, wz } = g, pairs = new Set<string>();
  for (let j = 0; j < wz; j++) for (let i = 0; i < wx; i++) {
    const b = body[j * wx + i]!;
    if (b === 0) continue;
    for (const o of [i + 1 < wx ? body[j * wx + i + 1]! : 0, j + 1 < wz ? body[(j + 1) * wx + i]! : 0]) if (o !== 0 && o !== b) pairs.add(`${Math.min(b, o)} ${Math.max(b, o)}`);
  }
  return pairs.size;
}

/** The ring two corners out from a body's squares that hold water: its ground's median against the body's surface. */
const PIT = 1;

/**
 * Bodies of up to 10,000 m2 standing in a pit: their surface more than PIT metres under the median of the ground two
 * corners out from their water all round. A pool is a step under the ground round it; one a storey down is a shaft.
 */
export function poolsInPits(w: Audited): Check {
  const g = waterGrid(w), water = w.map.water, check = "water standing in a pit";
  if (!g || !water) return { check, gate: false, count: 0, bodies: 0 };
  const { body, wx, wz } = g, cell = water.cell, { hf, sizeX, sizeZ } = w, across = wx + 1;
  const corners = new Map<number, Set<number>>();
  for (let j = 0; j < wz; j++) for (let i = 0; i < wx; i++) {
    const b = body[j * wx + i]!;
    if (b === 0) continue;
    const at = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]];
    if (!at.some(([u, v]) => hf.heightAt(u! * cell, v! * cell) < water.surface[b]!)) continue;
    let set = corners.get(b);
    if (!set) corners.set(b, (set = new Set()));
    for (const [u, v] of at) set.add(v! * across + u!);
  }
  let bodies = 0, count = 0, deepest = 0, where = "";
  for (const [b, set] of corners) {
    if (set.size > WALKED_SQUARES * 2) continue;
    bodies++;
    const ring = new Set<number>();
    for (const k of set) {
      const u = k % across, v = Math.floor(k / across);
      for (let dv = -2; dv <= 2; dv++) for (let du = -2; du <= 2; du++) {
        if (Math.max(Math.abs(du), Math.abs(dv)) !== 2 || u + du < 0 || v + dv < 0 || u + du > wx || v + dv > wz) continue;
        const at = (v + dv) * across + u + du;
        // Two out from every corner of the water, not only from this one.
        let near = false;
        for (let b1 = -1; b1 <= 1 && !near; b1++) for (let a1 = -1; a1 <= 1 && !near; a1++) near = u + du + a1 >= 0 && u + du + a1 <= wx && set.has(at + b1 * across + a1);
        if (!near) ring.add(at);
      }
    }
    if (ring.size === 0) continue;
    const levels = Float64Array.from(ring, (k) => hf.heightAt(Math.min(sizeX, (k % across) * cell), Math.min(sizeZ, Math.floor(k / across) * cell))).sort();
    const under = levels[levels.length >> 1]! - water.surface[b]!;
    if (!(under > PIT)) continue;
    count++;
    if (under > deepest) { const k = set.values().next().value!; [deepest, where] = [under, `body ${b} at ${(k % across) * cell}, ${Math.floor(k / across) * cell}: its water ${under.toFixed(2)} m under the ground round it`]; }
  }
  return { check, gate: false, count, bodies, deepest: count ? where : null };
}

/** A rim this far over a swum body's water makes it a sunk pool, and this far a deep one. */
const SUNK = 1, SUNK_DEEP = 3;

/**
 * Sunk pools: bodies a survivor swims in whose rim, the corners of their wet squares that stand out of the water, lies
 * over SUNK metres above it at the median. Every pool found with no way out was one of these.
 */
export function sunkPools(w: Audited): Check {
  const g = waterGrid(w), water = w.map.water, check = "sunk pools";
  if (!g || !water) return { check, gate: false, count: 0, swimmable: 0 };
  const of = squaresByBody(g, water.bodies.length), walked = { ...w, water };
  let swimmable = 0, count = 0, over3 = 0, deepest = 0, where = "";
  for (const s of bodiesSwum(w)) {
    if (!s.swims) continue;
    swimmable++;
    const rim = rimOver(walked, g, s.body, of[s.body]!);
    const over = rim.length > 0 ? rim[rim.length >> 1]! : 0;
    if (!(over > SUNK)) continue;
    count++;
    if (over > SUNK_DEEP) over3++;
    if (over > deepest) [deepest, where] = [over, `body ${s.body} at ${s.parts[0]!.x.toFixed(0)}, ${s.parts[0]!.z.toFixed(0)}: its rim ${over.toFixed(2)} m over its water`];
  }
  return { check, gate: false, count, swimmable, overThreeMetres: over3, deepest: count ? where : null };
}

/**
 * Water a survivor swims in and gets out of. The gate counts bodies with a part it swims in and does not get out of, the
 * pieces standing: a pool it would be caught in. Of those, the ones the ground alone lets it out of are caught by a
 * piece. Parts neither a walk nor the search settled, and shallower water it did not walk out of, are counted apart and
 * fail nothing: a puddle in a walled room is no trap.
 */
export function swimming(w: Audited): Check {
  const all = bodiesSwum(w), water = w.map.water;
  const swum = all.filter((s) => s.swims), caught = swum.filter((s) => s.out === false);
  let byPieces = 0;
  const first: string[] = [];
  if (caught.length > 0 && water) {
    const g = waterGrid(w)!, of = squaresByBody(g, water.bodies.length), walk = wayOut({ ...w, water }, g);
    const bare = new StructureStore(w.map.dims, w.reg.halfX, w.reg.halfY, w.reg.halfZ, null, w.reg.parts);
    for (const s of caught) {
      const p = s.parts.find((q) => q.swims && q.out === false)!;
      // The same part with no piece standing: is it the ground's or a piece's?
      const alone = walk(s.body, of[s.body]!, bare).find((q) => q.squares[0] === p.squares[0]);
      const pieces = alone !== undefined && alone.out === true;
      if (pieces) byPieces++;
      if (first.length < 3) first.push(`body ${s.body} at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}: ${p.squares.length * water.cell ** 2} m2, ${p.depth.toFixed(2)} m deep, ${pieces ? "out with no piece standing" : "caught by the ground"}`);
    }
  }
  const parts = swum.flatMap((s) => s.parts.filter((p) => p.swims));
  return { check: "water to swim in with no way out", gate: true, count: caught.length, bodiesWithWater: all.length, swimmable: swum.length, swimmableWalkedOut: swum.filter((s) => s.out === true).length,
    caughtByPieces: byPieces, parts: parts.length, outBySearch: parts.filter((p) => p.by === "search").length, outIntoTheSea: parts.filter((p) => p.by === "sea").length, notSettled: swum.filter((s) => s.out === null).length,
    wading: all.length - swum.length, wadingNotWalkedOut: all.filter((s) => !s.swims && s.out === false).length, clearMetres: CLEAR, touchingPairs: touchingPairs(w), first };
}

/** A building as the support checks see it: its pieces that stand from the ground, those overhead and those of them that hang. */
export interface Stood { id: number; kind: string; x: number; z: number; width: number; depth: number; pieces: number; supports: number; overhead: number; hanging: number }

/**
 * Every building's standing. The ground under a piece is the land or the water's surface, whichever is higher. A
 * support is a building's piece that stands from within 1.2 m of that ground to 2.4 m over it or higher: a wall, a
 * pier, a stair. A piece is overhead where its foot is 2 m or more over the ground and no higher than 4.6 m over its
 * building's base: the beams, slabs and roofs straight over the ground storey. An overhead piece hangs where no
 * support, any building's, is within 6 m of its box on the plan.
 */
export function standing(w: Audited): Stood[] {
  const HELD_WITHIN = 6;
  const { map, reg, kindOf } = w, s = map.statics, b = map.buildings, parts = reg.parts!;
  const stood = new Map<number, Stood>();
  if (!b) return [];
  const low = new Float32Array(s.kinds.length), high = new Float32Array(s.kinds.length);
  s.kinds.forEach((_, i) => {
    const k = kindOf[i]!;
    let [lo, hi] = [Infinity, -Infinity];
    for (let p = parts.start[k]!; p < parts.start[k + 1]!; p++) { lo = Math.min(lo, parts.box[p * 6 + 1]! - parts.box[p * 6 + 4]!); hi = Math.max(hi, parts.box[p * 6 + 1]! + parts.box[p * 6 + 4]!); }
    [low[i], high[i]] = [lo === Infinity ? -reg.halfY[k]! : lo, hi === -Infinity ? reg.halfY[k]! : hi];
  });
  const fr = blankFrame();
  const supports = new Map<number, number[]>(), over: { row: number; of: Stood }[] = [];
  for (const h of b.handles()) {
    b.frame(h, fr);
    const id = b.id(h);
    const rec = stood.get(id) ?? stood.set(id, { id, kind: b.kind(h), x: fr.x, z: fr.z, width: fr.width, depth: fr.depth, pieces: 0, supports: 0, overhead: 0, hanging: 0 }).get(id)!;
    b.eachRun(h, (chunk, slot, count) => {
      const a = s.first[chunk]! + slot;
      for (let r = a; r < a + count; r++) {
        rec.pieces++;
        const ki = s.kind[r]!, g = groundAt(w, s.x[r]!, s.z[r]!);
        const [foot, top] = [s.y[r]! + low[ki]!, s.y[r]! + high[ki]!];
        if (foot <= g + 1.2 && top >= g + 2.4) {
          const c = Math.floor(s.z[r]! / 8) * 65536 + Math.floor(s.x[r]! / 8);
          (supports.get(c) ?? supports.set(c, []).get(c)!).push(s.x[r]!, s.z[r]!);
          rec.supports++;
        } else if (foot >= g + 2 && foot <= fr.base + 4.6) { over.push({ row: r, of: rec }); rec.overhead++; }
      }
    });
  }
  for (const o of over) {
    const r = o.row, k = kindOf[s.kind[r]!]!, [x, z] = [s.x[r]!, s.z[r]!], [hx, hz] = [reg.halfX[k]!, reg.halfZ[k]!];
    frameOf(s.yaw[r]!, 0);
    const [c0, s0] = [frame.cos, frame.sin], far = Math.hypot(hx, hz) + HELD_WITHIN;
    let held = false;
    for (let cz = Math.floor((z - far) / 8); cz <= Math.floor((z + far) / 8) && !held; cz++) for (let cx = Math.floor((x - far) / 8); cx <= Math.floor((x + far) / 8) && !held; cx++) {
      const at = supports.get(cz * 65536 + cx);
      for (let q = 0; at && q < at.length && !held; q += 2) {
        const dx = at[q]! - x, dz = at[q + 1]! - z;
        held = Math.hypot(Math.max(Math.abs(dx * c0 - dz * s0) - hx, 0), Math.max(Math.abs(dx * s0 + dz * c0) - hz, 0)) <= HELD_WITHIN;
      }
    }
    if (!held) o.of.hanging++;
  }
  return [...stood.values()];
}

/** Buildings with four or more pieces overhead and no piece of their own that stands from the ground. */
export function buildingsUnsupported(w: Audited): Check {
  const stood = standing(w), bare = stood.filter((v) => v.supports === 0 && v.overhead >= 4);
  return { check: "buildings with no support of their own", gate: true, count: bare.length, buildings: stood.length, first: bare.slice(0, 3).map((v) => `${v.kind} ${v.id} at ${v.x.toFixed(0)}, ${v.z.toFixed(0)}, ${v.width.toFixed(0)} by ${v.depth.toFixed(0)} m, ${v.overhead} pieces overhead`) };
}

/** Overhead pieces with no support within 6 m: a ruined city has some, by its fallen bays and hanging slabs. */
export function piecesHanging(w: Audited): Check {
  const stood = standing(w), count = stood.reduce((n, v) => n + v.hanging, 0), overhead = stood.reduce((n, v) => n + v.overhead, 0);
  const four = stood.filter((v) => v.hanging >= 4);
  return { check: "overhead pieces with no support within 6 m", gate: false, count, overhead, perThousand: overhead ? Number(((count / overhead) * 1000).toFixed(2)) : 0, buildingsWith4: four.length, buildingsAllHanging: four.filter((v) => v.hanging === v.overhead).length };
}

const bearingOf = new WeakMap<Audited, BearingReport | null>();

/** The support rule's word on every building as the map placed it, nothing broken (tools/bearing.ts), once a map. */
function bearing(w: Audited): BearingReport | null {
  if (!bearingOf.has(w)) bearingOf.set(w, w.map.buildings ? bearingReport(w.map.buildings, w.structs, w.reg) : null);
  return bearingOf.get(w)!;
}

/** Buildings that lose a storey as the map placed them, nothing broken, by the support rule's storey share. */
export function storeysGivingWay(w: Audited): Check {
  const r = bearing(w), check = "buildings that lose a storey as placed";
  if (!r) return { check, gate: true, count: 0, buildings: 0 };
  return { check, gate: true, count: r.failing, buildings: r.buildings, judgedSeconds: Number((r.ms / 1000).toFixed(1)), first: r.failed };
}

/** A table's names by how many pieces of each are pinned always, the most first, none left out but those with none. */
const byAlways = (table: Record<string, BearingCount>, most = Infinity): Record<string, number> =>
  Object.fromEntries(Object.entries(table).filter(([, c]) => c.always > 0).sort((a, b) => b[1].always - a[1].always).slice(0, most).map(([name, c]) => [name, c.always]));

/**
 * Pieces the support rule pins to stand always: as placed they had nothing under or beside them, so they stand whatever
 * falls. Every floating lid is one.
 */
export function piecesPinnedAlways(w: Audited): Check {
  const r = bearing(w), check = "pieces pinned to stand always";
  if (!r) return { check, gate: false, count: 0, pieces: 0 };
  return { check, gate: false, count: r.all.always, pieces: r.all.pieces, piecesPinned: r.all.hang + r.all.fall, buildingsPinned: r.pinned, byRecipe: byAlways(r.recipes), byCollapse: byAlways(r.collapses), byShape: byAlways(r.shapes, 8), first: r.mostAlways };
}

/** What one of the floating checks found, building by building. */
class Tally {
  count = 0;
  buildings = 0;
  named = 0;
  seconds = 0;
  readonly byRecipe: Record<string, number> = {};
  readonly byCollapse: Record<string, number> = {};
  /** Open storeys by where they stand (bandAt). */
  readonly byStorey: Record<string, number> = {};
  /** The building each group ranks highest. */
  private readonly best = new Map<string, { rank: number; text: string }>();

  /** `n` found in a building, which `rank` places among the rest of `group`. */
  add(n: number, rank: number, group: string, named: boolean, recipe: string, collapse: string, text: () => string): void {
    this.count += n;
    this.buildings++;
    if (named) this.named += n;
    this.byRecipe[recipe] = (this.byRecipe[recipe] ?? 0) + n;
    this.byCollapse[collapse] = (this.byCollapse[collapse] ?? 0) + n;
    const had = this.best.get(group);
    if (!had || rank > had.rank) this.best.set(group, { rank, text: text() });
  }

  /** The highest of the three groups that rank highest, the highest first: no two examples of one group. */
  first(): string[] {
    return [...this.best.values()].sort((a, b) => b.rank - a.rank).slice(0, 3).map((m) => m.text);
  }
}

/** Where an open storey stands in its building: the ground storey, the one over the storeys walked (a tower's lookout), or another. */
const bandAt = (level: number, walked: number, storeys: number): string => (level === 0 ? "ground" : level === walked && storeys > walked ? "overWalked" : "other");

interface Afloat {
  buildings: number;
  pieces: number;
  gatherSeconds: number;
  readonly lidsNear: Tally;
  readonly lidsFar: Tally;
  readonly bandsNear: Tally;
  readonly bandsFar: Tally;
}

const afloatOf = new WeakMap<Audited, Afloat>();

/**
 * Every building gathered whole, flooded from its pieces on the ground and walked round its outside storey by storey,
 * near and far (floating.ts): one pass for the four floating checks.
 */
function afloat(w: Audited): Afloat {
  const had = afloatOf.get(w);
  if (had) return had;
  const { map, reg, kindOf } = w, s = map.statics, b = map.buildings;
  const out: Afloat = { buildings: 0, pieces: 0, gatherSeconds: 0, lidsNear: new Tally(), lidsFar: new Tally(), bandsNear: new Tally(), bandsFar: new Tally() };
  afloatOf.set(w, out);
  if (!b) return out;
  const pool: { -readonly [K in keyof FloodPiece]: FloodPiece[K] }[] = [], list: FloodPiece[] = [];
  const fr = blankFrame();
  const shape = (k: number): string => reg.ids[k]!.split("_")[1] ?? reg.ids[k]!;
  for (const handles of eachBuilding(b)) {
    const t0 = performance.now(), h = handles[0]!;
    b.frame(h, fr);
    list.length = 0;
    for (const one of handles) b.eachRun(one, (chunk, slot, count) => {
      for (let r = s.first[chunk]! + slot, end = r + count; r < end; r++) {
        const p = (pool[list.length] ??= { kind: 0, x: 0, y: 0, z: 0, cos: 1, sin: 0, ground: 0 });
        frameOf(s.yaw[r]!, 0);
        p.kind = kindOf[s.kind[r]!]!;
        p.x = s.x[r]!;
        p.y = s.y[r]!;
        p.z = s.z[r]!;
        p.cos = frame.cos;
        p.sin = frame.sin;
        p.ground = groundAt(w, p.x, p.z);
        list.push(p);
      }
    });
    out.buildings++;
    out.pieces += list.length;
    out.gatherSeconds += (performance.now() - t0) / 1000;
    const named = (b.flags(h) & BUILDING_NAMED) !== 0, recipe = b.recipe(h), collapse = b.collapse(h), storeys = b.storeys(h), walked = b.playable(h);
    const what = (): string => `${b.kind(h)} ${b.id(h)} at ${fr.x.toFixed(0)}, ${fr.z.toFixed(0)}, ${storeys} storeys, ${recipe} ${collapse}`;
    // The examples are of different recipes.
    const lids = (tally: Tally, far: boolean): void => {
      const t = performance.now(), found = unreached(reg, list, fr.base, far);
      tally.seconds += (performance.now() - t) / 1000;
      if (found.length === 0) return;
      const low = found.reduce((a, i) => (list[i]!.y < list[a]!.y ? i : a), found[0]!);
      tally.add(found.length, found.length, recipe, named, recipe, collapse, () => `${what()}: ${found.length} floating, the lowest a ${shape(list[low]!.kind)} at ${(list[low]!.y - fr.base).toFixed(1)} m over its base`);
    };
    // The examples are of open storeys in different places, a building's by its band over its walked storeys first.
    const bands = (tally: Tally, far: boolean): void => {
      const t = performance.now(), found = openBands(reg, list, fr, far);
      tally.seconds += (performance.now() - t) / 1000;
      if (found.length === 0) return;
      const where = found.map((band) => bandAt(band.level, walked, storeys));
      for (const at of where) tally.byStorey[at] = (tally.byStorey[at] ?? 0) + 1;
      const group = where.includes("overWalked") ? "overWalked" : where.includes("other") ? "other" : "ground";
      const shown = found.slice(0, 3).map((band) => `storey ${band.level} open on ${band.open} of ${band.outer} edges`).join(", ");
      tally.add(1, found.reduce((n, band) => n + band.open, 0), group, named, recipe, collapse, () => `${what()}, ${walked} walked: ${shown}${found.length > 3 ? ` and ${found.length - 3} more` : ""}`);
    };
    lids(out.lidsNear, false);
    lids(out.lidsFar, true);
    bands(out.bandsNear, false);
    bands(out.bandsFar, true);
  }
  return out;
}

/** A record's names by their counts, the most first. */
const ranked = (by: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(by).sort((a, b) => b[1] - a[1]));

function floating(check: string, w: Audited, tally: (a: Afloat) => Tally, bands: boolean): Check {
  const a = afloat(w), t = tally(a);
  return {
    check, gate: false, count: t.count, ...(bands ? { storeysOpen: ranked(t.byStorey) } : { buildings: t.buildings }), inNamedBuildings: t.named, ofBuildings: a.buildings,
    byRecipe: ranked(t.byRecipe), byCollapse: ranked(t.byCollapse), ownSeconds: Number(t.seconds.toFixed(1)), first: t.first(),
  };
}

/**
 * Floor plates and pitched roofs over a building's ground storey that no piece of it joins to the ground: a flood from
 * its pieces on the ground, through boxes within 0.1 m of each other, never reaches them (floating.ts). The pass that
 * finds these finds the next three too, and its seconds are this check's.
 */
export function lidsFloatingNear(w: Audited): Check {
  const a = afloat(w);
  return { ...floating("floating lids, near", w, (f) => f.lidsNear, false), pieces: a.pieces, gatherSeconds: Number(a.gatherSeconds.toFixed(1)) };
}

/** The same lids as the far city draws its buildings: only pieces 1.3 m across or more, and boxes within 1.3 m joined. */
export function lidsFloatingFar(w: Audited): Check {
  return floating("floating lids, far", w, (f) => f.lidsFar, false);
}

/**
 * Buildings with a storey open along most of their outside under one that is covered, as the lookout over a tower's walked
 * storeys is. `storeysOpen` says where: the ground storey, the one over those walked, or another.
 */
export function bandsOpenNear(w: Audited): Check {
  return floating("buildings with an open band, near", w, (f) => f.bandsNear, true);
}

/** The same bands as the far city draws its buildings. */
export function bandsOpenFar(w: Audited): Check {
  return floating("buildings with an open band, far", w, (f) => f.bandsFar, true);
}

/** Every check, the gates first. */
const CHECKS: readonly ((w: Audited) => Check)[] = [
  offMap, twins, lakeWraps, hullsInPieces, swimming, buildingsUnsupported, storeysGivingWay,
  waterWalls, poolsInPits, sunkPools, streetsThroughBuildings, streetsThatStep, doorsOffGround, piecesUnderGround, piecesHanging, piecesPinnedAlways,
  lidsFloatingNear, lidsFloatingFar, bandsOpenNear, bandsOpenFar,
];

export function audit(w: Audited): Check[] {
  return CHECKS.map((run) => run(w));
}

if (import.meta.main) {
  const path = process.argv.slice(2).find((a) => a.endsWith(".snmap"));
  if (!path) throw new Error("A map .snmap argument is required");
  const file = readFileSync(path);
  const w = openMap(new Uint8Array(file.buffer, file.byteOffset, file.byteLength));
  console.log(JSON.stringify({ map: w.map.id, hash: w.map.hash, statics: w.map.statics.length, buildings: w.map.buildings?.count ?? 0 }));
  let failed = false;
  for (const run of CHECKS) {
    const start = performance.now();
    const c = run(w);
    const ok = !c.gate || c.count === 0;
    failed ||= !ok;
    console.log(JSON.stringify({ ...c, ...(c.gate ? { ok } : {}), seconds: Number(((performance.now() - start) / 1000).toFixed(1)) }));
  }
  if (failed) process.exitCode = 1;
}
