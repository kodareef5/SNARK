// A frame's pieces share one level. Its indices run by shell, material and cell.

import { YAW_UNITS } from "../../../shared/coords.ts";
import { INSTANCE_BYTES, SURFACE_BYTES, VERTEX_BYTES } from "../../../shared/pack/pack.ts";
import { REGION_BASE } from "../../../shared/pack/palette.ts";
import type { Assets } from "../assets/assets.ts";
import { FACE_WEARS, FrameTable, PIECE_MADE_AT, PIECE_MADE_BITS, PieceFit } from "./piece-fit.ts";
import { baseWord, pieceSeed, writeBaseFace } from "./pieces.ts";
import { TEK_FIELD } from "./tek-field.ts";

export interface BaseSource {
  readonly mesh: number;
  readonly level: number;
  readonly center: readonly number[];
  readonly half: readonly number[];
  readonly uv: readonly number[];
  readonly data: Uint8Array;
  readonly indexCount: number;
  readonly indexBytes: 2 | 4;
  readonly surface: Uint8Array;
  readonly sections: readonly number[];
}

const cached = new WeakMap<Assets, Map<number, BaseSource>>();
const empty = new Uint8Array(0);

/** Keeps the chosen pack level for baking. A level whose bytes have yet to arrive stays an instance. */
export function baseSource(assets: Assets, mesh: number, level: number, textured: boolean): BaseSource | null {
  const desc = assets.manifest.meshes[mesh]!;
  if (desc.seeThrough || desc.skeleton || !assets.known(mesh)) return null;
  const sections = assets.table.sections[mesh]![level]!;
  for (let k = 0; k < sections.length; k += 3) if ((assets.table.materials[sections[k]!]!.flags ?? 0) !== 0) return null;
  const r = assets.residency, key = r.slot(mesh, level) * 2 + Number(textured);
  let map = cached.get(assets);
  if (!map) cached.set(assets, map = new Map());
  const had = map.get(key);
  if (had) return had;
  r.keepBytes(mesh, level);
  const kept = r.keptBytes(mesh, level);
  if (!kept || (textured && kept.surface.length === 0)) return null;
  const source: BaseSource = {
    mesh, level, center: desc.center, half: desc.half, uv: desc.uv ?? [0, 0, 1, 1], data: kept.level,
    indexCount: kept.indexCount, indexBytes: kept.indexBytes, surface: textured ? kept.surface : empty, sections: textured ? sections : [],
  };
  map.set(key, source);
  return source;
}

export interface BaseJob {
  readonly id: number;
  readonly sources: readonly BaseSource[];
  /** One source, owner slot and block per piece or trim. Inside blocks start at cells. */
  readonly source: Uint16Array;
  /** The pack level for each shadow, or -1 where the piece casts none. */
  readonly shadow?: Int32Array;
  readonly slots: Uint16Array;
  readonly blocks: Uint16Array;
  readonly cells: number;
  /** Instance positions are in world axes from the frame's origin. */
  readonly data: Uint8Array;
  readonly axes: Float32Array;
  readonly frameYaw: number;
  /** Seeds from the original instance positions, before the origin moved. */
  readonly seeds?: Uint16Array;
}

export interface BaseGroup {
  readonly mesh: number;
  readonly material: number;
  readonly inside: boolean;
  /** Absolute index offsets, the end of the last cell included. */
  readonly first: Uint32Array;
}

export interface BaseMade {
  readonly id: number;
  readonly data: Uint8Array;
  readonly surface: Uint8Array;
  readonly piece: Uint8Array;
  readonly indexCount: number;
  readonly indexBytes: 2 | 4;
  readonly bounds: { center: number[]; half: number[] };
  readonly groups: BaseGroup[];
  readonly shadow?: BaseGroup[];
  readonly shellEnd: number;
  readonly cellBox: Float32Array;
}

interface Section {
  readonly first: number;
  readonly count: number;
  readonly group: number;
}

interface Level {
  readonly row: BaseSource;
  readonly data: DataView;
  readonly surface: DataView;
  readonly verts: number;
  readonly count: number;
  readonly sections: Section[];
}

const viewOf = (a: Uint8Array): DataView => new DataView(a.buffer, a.byteOffset, a.byteLength);

/** The turns leave a direction's handedness in the top two bits of its pack word. */
function turnNormal(word: number, c: number, s: number): number {
  const x = Math.max((word << 22) >> 22, -511), y = Math.max((word << 12) >> 22, -511), z = Math.max((word << 2) >> 22, -511);
  const nx = c * x + s * z, nz = c * z - s * x, scale = 511 / (Math.hypot(nx, y, nz) || 1);
  return ((word & 0xc0000000) | (Math.round(nx * scale) & 1023) | ((Math.round(y * scale) & 1023) << 10) | ((Math.round(nz * scale) & 1023) << 20)) >>> 0;
}

export function makeBase(job: BaseJob): BaseMade {
  const keys = new Map<string, number>(), styles: { mesh: number; material: number }[] = [];
  const levels: Level[] = job.sources.map((row) => {
    const sections: Section[] = [];
    const runs = row.sections.length ? row.sections : [-1, 0, row.indexCount];
    for (let k = 0; k < runs.length; k += 3) {
      const material = runs[k]!, key = material < 0 ? "flat" : material + "/" + row.uv.join("/");
      let group = keys.get(key);
      if (group === undefined) {
        group = styles.length;
        keys.set(key, group);
        styles.push({ mesh: material < 0 ? -1 : row.mesh, material });
      }
      sections.push({ first: runs[k + 1]!, count: runs[k + 2]!, group });
    }
    const verts = (row.indexCount * row.indexBytes + 3) & ~3;
    return { row, data: viewOf(row.data), surface: viewOf(row.surface), verts, count: (row.data.length - verts) / VERTEX_BYTES, sections };
  });
  const groups: BaseGroup[] = [];
  for (const inside of [false, true]) for (const style of styles) groups.push({ ...style, inside, first: new Uint32Array(job.cells + 1) });
  const endOfColour = groups.length;
  if (job.shadow) for (const inside of [false, true]) groups.push({ mesh: -1, material: -1, inside, first: new Uint32Array(job.cells + 1) });
  const sameLevel = (a: Level, b: Level): boolean => a.row.mesh === b.row.mesh && a.row.level === b.row.level;
  let vertices = 0;
  for (let i = 0; i < job.source.length; i++) {
    const l = levels[job.source[i]!]!, block = job.blocks[i]!, side = block >= job.cells ? styles.length : 0;
    for (const r of l.sections) groups[side + r.group]!.first[block % job.cells]! += r.count;
    vertices += l.count;
    const shade = levels[job.shadow?.[i] ?? -1];
    if (shade) {
      groups[endOfColour + Number(block >= job.cells)]!.first[block % job.cells]! += shade.row.indexCount;
      if (!sameLevel(l, shade)) vertices += shade.count;
    }
  }
  let indexCount = 0, shellEnd = 0;
  const cursors = groups.map((g, group) => {
    for (let c = 0; c <= job.cells; c++) {
      const n = g.first[c]!;
      g.first[c] = indexCount;
      indexCount += n;
    }
    if (group < endOfColour && !g.inside) shellEnd = indexCount;
    return g.first.slice(0, job.cells);
  });
  const indexBytes = vertices > 65535 ? 4 : 2, start = (indexCount * indexBytes + 3) & ~3;
  const data = new Uint8Array(start + vertices * VERTEX_BYTES), view = viewOf(data);
  const indices = indexBytes === 2 ? new Uint16Array(data.buffer, 0, indexCount) : new Uint32Array(data.buffer, 0, indexCount);
  const surface = new Uint8Array(vertices * SURFACE_BYTES), surf = viewOf(surface);
  const words = new Uint32Array(vertices), pos = new Float32Array(vertices * 3);
  const cellBox = new Float32Array(job.cells * 6);
  for (let c = 0; c < job.cells; c++) cellBox.fill(Infinity, c * 6, c * 6 + 3).fill(-Infinity, c * 6 + 3, c * 6 + 6);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const frames = new FrameTable(), fit = new PieceFit(), places = viewOf(job.data);
  frames.axes.set(job.axes);
  const yaw = job.frameYaw * (2 * Math.PI / YAW_UNITS), fc = Math.cos(yaw), fs = Math.sin(yaw);
  const place = (i: number, l: Level, v0: number, shadow: boolean): void => {
    const row = l.row, at = i * INSTANCE_BYTES, slot = job.slots[i]!, box = (job.blocks[i]! % job.cells) * 6;
    fit.begin(frames, job.data, at);
    const c = fc * fit.c + fs * fit.s, s = fc * fit.s - fs * fit.c;
    const x = places.getFloat32(at, true), y = places.getFloat32(at + 4, true), z = places.getFloat32(at + 8, true);
    const ox = fc * x - fs * z, oz = fc * z + fs * x;
    const made = job.data[at + PIECE_MADE_AT]! & PIECE_MADE_BITS;
    const seed = job.seeds?.[i] ?? pieceSeed(places.getUint32(at, true), places.getUint32(at + 4, true), places.getUint32(at + 8, true));
    for (let v = 0; v < l.count; v++) {
      const a = l.verts + v * VERTEX_BYTES, b = (v0 + v) * 3, out = start + (v0 + v) * VERTEX_BYTES;
      const vx = row.center[0]! + Math.max(-1, l.data.getInt16(a, true) / 32767) * row.half[0]!;
      const vy = row.center[1]! + Math.max(-1, l.data.getInt16(a + 2, true) / 32767) * row.half[1]!;
      const vz = row.center[2]! + Math.max(-1, l.data.getInt16(a + 4, true) / 32767) * row.half[2]!;
      fit.vertex(vx, vy, vz);
      pos[b] = c * fit.x + s * fit.z + ox;
      pos[b + 1] = fit.y + y;
      pos[b + 2] = c * fit.z - s * fit.x + oz;
      for (let axis = 0; axis < 3; axis++) {
        const value = pos[b + axis]!;
        lo[axis] = Math.min(lo[axis]!, value);
        hi[axis] = Math.max(hi[axis]!, value);
        cellBox[box + axis] = Math.min(cellBox[box + axis]!, value);
        cellBox[box + 3 + axis] = Math.max(cellBox[box + 3 + axis]!, value);
      }
      if (shadow) {
        words[v0 + v] = baseWord(slot);
        continue;
      }
      const colour = row.data[a + 6]!, flags = row.data[a + 7]!, region = colour >= REGION_BASE;
      data[out + 6] = region ? job.data[at + 14 + colour - REGION_BASE]! : colour;
      data[out + 7] = flags;
      words[v0 + v] = baseWord(slot, made, region, region || made === TEK_FIELD || (flags & FACE_WEARS) !== 0);
      const to = (v0 + v) * SURFACE_BYTES;
      if (row.surface.length === 0) writeBaseFace(surf, to, fit.x, fit.y, fit.z, c, s, seed);
      else {
        const from = v * SURFACE_BYTES;
        surf.setUint32(to, l.surface.getUint32(from, true), true);
        surf.setUint32(to + 4, turnNormal(l.surface.getUint32(from + 4, true), c, s), true);
        surf.setUint32(to + 8, turnNormal(l.surface.getUint32(from + 8, true), c, s), true);
      }
    }
  };
  const copyIndices = (l: Level, cell: number, group: number, first: number, count: number, base: number): void => {
    const cursor = cursors[group]!, dest = cursor[cell]!;
    cursor[cell] = dest + count;
    for (let j = 0; j < count; j++) {
      const n = first + j;
      indices[dest + j] = base + (l.row.indexBytes === 2 ? l.data.getUint16(n * 2, true) : l.data.getUint32(n * 4, true));
    }
  };
  let vertex = 0;
  for (let i = 0; i < job.source.length; i++) {
    const l = levels[job.source[i]!]!, block = job.blocks[i]!, inside = Number(block >= job.cells), cell = block % job.cells;
    const base = vertex;
    place(i, l, base, false);
    vertex += l.count;
    for (const run of l.sections) copyIndices(l, cell, inside * styles.length + run.group, run.first, run.count, base);
    const shade = levels[job.shadow?.[i] ?? -1];
    if (!shade) continue;
    const shared = sameLevel(l, shade);
    copyIndices(shade, cell, endOfColour + inside, 0, shade.row.indexCount, shared ? base : vertex);
    if (!shared) {
      place(i, shade, vertex, true);
      vertex += shade.count;
    }
  }
  const center = [0, 0, 0], half = [1, 1, 1];
  for (let axis = 0; axis < 3 && vertices > 0; axis++) {
    center[axis] = (lo[axis]! + hi[axis]!) / 2;
    half[axis] = (hi[axis]! - lo[axis]!) / 2 || 1;
  }
  for (let v = 0; v < vertices; v++) for (let axis = 0; axis < 3; axis++) {
    const q = Math.round(((pos[v * 3 + axis]! - center[axis]!) / half[axis]!) * 32767);
    view.setInt16(start + v * VERTEX_BYTES + axis * 2, q, true);
  }
  const used = (g: BaseGroup): boolean => g.first[0] !== g.first[job.cells];
  return {
    id: job.id, data, piece: new Uint8Array(words.buffer), surface, indexCount, indexBytes, bounds: { center, half },
    groups: groups.slice(0, endOfColour).filter(used), ...(job.shadow ? { shadow: groups.slice(endOfColour).filter(used) } : {}), cellBox, shellEnd,
  };
}

/** Each worker gets its own copy of a pack level on the first job that uses it. */
export interface BaseWork extends Omit<BaseJob, "sources"> {
  readonly levels: Uint32Array;
  readonly added: BaseSource[];
}

export function baseWork(job: BaseJob, known: Map<BaseSource, number>): BaseWork {
  const { sources, ...rows } = job, added: BaseSource[] = [];
  const levels = Uint32Array.from(sources, (src) => {
    const old = known.get(src);
    if (old !== undefined) return old;
    const id = known.size;
    known.set(src, id);
    added.push({ ...src, data: src.data.slice(), surface: src.surface.slice() });
    return id;
  });
  return { ...rows, added, levels };
}

export function makeBaseWork(work: BaseWork, known: BaseSource[]): BaseMade {
  for (const level of work.added) known.push(level);
  return makeBase({ ...work, sources: Array.from(work.levels, k => known[k]!) });
}

export function baseBuffers(m: BaseWork | BaseMade): ArrayBuffer[] {
  const views = "added" in m
    ? [m.levels, m.source, m.shadow, m.slots, m.blocks, m.data, m.axes, m.seeds, ...m.added.flatMap(s => [s.data, s.surface])]
    : [m.data, m.surface, m.piece, m.cellBox, ...m.groups.map(g => g.first), ...(m.shadow ?? []).map(g => g.first)];
  const buffers = new Set<ArrayBuffer>();
  for (const a of views) if (a && a.byteLength > 0) buffers.add(a.buffer as ArrayBuffer);
  return [...buffers];
}
