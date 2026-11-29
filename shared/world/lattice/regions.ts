// A base's closed rooms and the openings into them, for deciding who may know what is inside (server/sight.ts) and,
// later, what of a base is its shell. The air is flooded with every window, doorway and hatch taken as shut
// (SENSE_SEALED), so a room is what its walls close and its openings are portals: a window, a doorway (open while no
// shut leaf hangs in it), a hatch, or a breach, where a closing piece stood and went. A breach is remembered by its
// key and still closes the flood, so a blown wall leaves a hole into the room, not a room turned into open air. A piece
// is shell where outside air touches it; the rest belongs to the rooms on its sides.

import { STRUCT_UNITS } from "../../coords.ts";
import { TAU, detCos, detSin } from "../../math/scalar.ts";
import { worldOf } from "./basis.ts";
import type { FormTable } from "./forms.ts";
import { poseOf, type Frame, type LatticePose } from "./frames.ts";
import { CLS_EDGE, key1, keyCls, keyDir, keyLvl, keyM3 } from "./module.ts";
import { Enclosure, SENSE_SEALED } from "./rooms.ts";

/** A portal's kind. */
export const PORTAL_DOOR = 0;
export const PORTAL_WINDOW = 1;
export const PORTAL_HATCH = 2;
export const PORTAL_BREACH = 3;

/** A side of a portal or a piece that is outside air, or no room the flood knows. */
export const OUTSIDE = -1;
/** A breach's ref has this bit, so it is never taken for a row's. */
export const BREACH_REF = 0x80000000;
/** The most breaches a base remembers; past it the oldest is forgotten, and its room may open to outside air. */
export const BREACHES_MOST = 4096;
/** Metres either side of a piece's middle its rooms are looked for. */
const PROBE_SIDE = 0.75;
const PROBE_SLAB = 0.6;
/** Metres a bucket of the room index is wide. */
const BUCKET = 3;

/** An opening into a room: a quad in metres, its middle, its two axes and their half lengths, and its normal. */
export interface Portal {
  readonly ref: number;
  readonly kind: number;
  readonly what: number;
  open: boolean;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly ux: number;
  readonly uy: number;
  readonly uz: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly hu: number;
  readonly hv: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** The room on its normal's side and on the other, or OUTSIDE. */
  readonly front: number;
  readonly back: number;
}

/** What regions read of a registry. */
export interface RegionKinds {
  readonly forms: FormTable;
  readonly halfX: ArrayLike<number>;
  readonly halfY: ArrayLike<number>;
  readonly halfZ: ArrayLike<number>;
}

/** What regions read of a structure store. */
export interface RegionRows {
  readonly chunks: readonly ({ readonly high: number; readonly kind: Uint16Array; readonly fr: Uint32Array | null; readonly k0: Uint32Array | null; readonly k1: Uint32Array | null } | null)[];
  rowsOf(fr: number, out: { refs: Uint32Array }): number;
}

interface Row {
  kind: number;
  k0: number;
  k1: number;
}

const found = { refs: new Uint32Array(0) };
const CELL_SPAN = 2097152;
const moved: number[] = [];
const pose: LatticePose = { x: 0, y: 0, z: 0, yaw: 0, tw: 0 };
const tuples = new Int32Array(16);
const point = new Int32Array(2);

/** A key with its layer, turn and flip left out: two pieces with the same are in the same place. */
const placeOf = (k0: number, k1: number): string => `${k0}:${key1(keyM3(k1), keyLvl(k1), keyDir(k1), 0, 0, 0)}`;

/** Whether (x, z) is inside the polygon of `n` corners at `p[at]`, x and z by turns. */
function inside(p: Float64Array, at: number, n: number, x: number, z: number): boolean {
  let yes = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = p[at + 2 * i]!, zi = p[at + 2 * i + 1]!, xj = p[at + 2 * j]!, zj = p[at + 2 * j + 1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) yes = !yes;
  }
  return yes;
}

/** One base's rooms, portals and pieces' rooms, kept as its rows change (`sync`) and found again a step at a time. */
export class BaseRegions {
  readonly frame: Frame;
  readonly enc: Enclosure;
  /** Bumped each time a flood finishes: what `portals`, `roomAt` and `roomsOf` say may have changed. */
  version = 0;
  portals: Portal[] = [];
  rooms = 0;
  private readonly kinds: RegionKinds;
  private readonly rows = new Map<number, Row>();
  /** Its rows by chunk, for a chunk's rows to be brought up to date alone. */
  private readonly byChunk = new Map<number, Set<number>>();
  private readonly breaches = new Map<string, Row & { ref: number }>();
  private breachNext = 1;
  /**
   * Per piece not touching outside air, the air cells its sides (or its middle) stand in: the first plus 1, and the
   * second plus 1 times CELL_SPAN. Cells stand from one flood to the next unless it rebuilt them, and their rooms are
   * looked up as asked, so a flood that only moved rooms tags again only the pieces beside what moved.
   */
  private readonly tags = new Map<number, number>();
  /** Pieces come since the last flood, to be tagged; and the apertures and leaves among the rows. */
  private readonly fresh = new Set<number>();
  private readonly apertures = new Set<number>();
  private readonly leaves = new Map<string, number>();
  /** The faces with room air, by bucket: each a polygon in metres and its cells. */
  private polys = new Float64Array(0);
  private faceCorners = new Uint8Array(0);
  private readonly buckets = new Map<number, number[]>();
  private flooding = false;

  constructor(frame: Frame, kinds: RegionKinds) {
    this.frame = frame;
    this.kinds = kinds;
    this.enc = new Enclosure(kinds.forms, SENSE_SEALED);
  }

  /** Pieces the frame has as rows, keyed. */
  get pieces(): number {
    return this.rows.size;
  }

  /** A place on the floor of each room, its lowest cell's middle, in metres: for a tool to set things in rooms. */
  roomFloors(): { room: number; x: number; y: number; z: number }[] {
    const w = this.enc.found, out: { room: number; x: number; y: number; z: number }[] = [], done = new Set<number>();
    for (let c = 0; c < w.cells; c++) {
      const room = w.room[c]!;
      if (room < 0 || done.has(room)) continue;
      const g = w.face[c]!, n = this.faceCorners[g]!;
      if (n === 0) continue;
      let x = 0, z = 0;
      for (let k = 0; k < n; k++) {
        x += this.polys[g * 8 + 2 * k]!;
        z += this.polys[g * 8 + 2 * k + 1]!;
      }
      done.add(room);
      out.push({ room, x: x / n, y: (this.frame.oy + w.lo[c]! * ((STRUCT_UNITS * 3) / 4)) / STRUCT_UNITS, z: z / n });
    }
    return out;
  }

  /** Whether it has rows in `chunk`. */
  holds(chunk: number): boolean {
    return (this.byChunk.get(chunk)?.size ?? 0) > 0;
  }

  get breachCount(): number {
    return this.breaches.size;
  }

  /**
   * Brings what it was told of the frame's rows up to what `store` holds: pieces come and go, and a door that changed
   * kind goes and comes. A closing piece that went leaves a breach where it stood. Returns whether anything changed.
   */
  sync(store: RegionRows): boolean {
    const n = store.rowsOf(this.frame.gid, found);
    const seen = new Set<number>();
    let changed = false;
    for (let i = 0; i < n; i++) {
      const ref = found.refs[i]!;
      const t = store.chunks[Math.floor(ref / 65536)];
      if (!t || !t.k0 || !t.k1) continue;
      const slot = ref & 0xffff, kind = t.kind[slot]!, k0 = t.k0[slot]!, k1 = t.k1[slot]!;
      seen.add(ref);
      const had = this.rows.get(ref);
      if (had && had.kind === kind && had.k0 === k0 && had.k1 === k1) continue;
      if (had) this.went(ref, had);
      this.came(ref, kind, k0, k1);
      changed = true;
    }
    for (const [ref, row] of this.rows) {
      if (seen.has(ref)) continue;
      this.went(ref, row);
      changed = true;
    }
    if (changed) this.flooding = true;
    return changed;
  }

  /** As `sync`, for the rows of one chunk alone: a chunk whose pieces changed. */
  syncChunk(store: RegionRows, chunk: number): boolean {
    const t = store.chunks[chunk], gid = this.frame.gid, mine = this.byChunk.get(chunk);
    let changed = false;
    const seen = new Set<number>();
    if (t && t.fr && t.k0 && t.k1) {
      for (let s = 0; s < t.high; s++) {
        if (t.kind[s] === 0 || t.fr[s] !== gid) continue;
        const ref = chunk * 65536 + s, kind = t.kind[s]!, k0 = t.k0[s]!, k1 = t.k1[s]!;
        seen.add(ref);
        const had = this.rows.get(ref);
        if (had && had.kind === kind && had.k0 === k0 && had.k1 === k1) continue;
        if (had) this.went(ref, had);
        this.came(ref, kind, k0, k1);
        changed = true;
      }
    }
    for (const ref of mine ?? []) {
      if (seen.has(ref)) continue;
      this.went(ref, this.rows.get(ref)!);
      changed = true;
    }
    if (changed) this.flooding = true;
    return changed;
  }

  private came(ref: number, kind: number, k0: number, k1: number): void {
    this.rows.set(ref, { kind, k0, k1 });
    const chunk = Math.floor(ref / 65536);
    let mine = this.byChunk.get(chunk);
    if (!mine) this.byChunk.set(chunk, (mine = new Set()));
    mine.add(ref);
    this.enc.add(kind, k0, k1, ref);
    this.fresh.add(ref);
    const f = this.kinds.forms.def[kind];
    if (f?.closes === "window" || f?.closes === "doorway") this.apertures.add(ref);
    else this.apertures.delete(ref);
    if (f?.layer === "leaf" && f.closes === "full") this.leaves.set(placeOf(k0, k1), ref);
    // A piece set where a breach is closes it.
    const at = placeOf(k0, k1), breach = this.breaches.get(at);
    if (breach && this.closes(kind)) {
      this.enc.remove(breach.kind, breach.k0, breach.k1, breach.ref);
      this.breaches.delete(at);
    }
  }

  private went(ref: number, row: Row): void {
    this.rows.delete(ref);
    this.byChunk.get(Math.floor(ref / 65536))?.delete(ref);
    this.enc.remove(row.kind, row.k0, row.k1, ref);
    this.tags.delete(ref);
    this.fresh.delete(ref);
    this.apertures.delete(ref);
    const place = placeOf(row.k0, row.k1);
    if (this.leaves.get(place) === ref) this.leaves.delete(place);
    if (!this.closes(row.kind)) return;
    const at = placeOf(row.k0, row.k1);
    if (this.breaches.has(at)) return;
    if (this.breaches.size >= BREACHES_MOST) {
      const [oldest, b] = this.breaches.entries().next().value as [string, Row & { ref: number }];
      this.enc.remove(b.kind, b.k0, b.k1, b.ref);
      this.breaches.delete(oldest);
    }
    const breach = { ...row, ref: (BREACH_REF | this.breachNext++) >>> 0 };
    this.breaches.set(at, breach);
    this.enc.add(breach.kind, breach.k0, breach.k1, breach.ref);
  }

  /** Whether a piece of `kind` closes air, so its going leaves a hole. */
  private closes(kind: number): boolean {
    const f = this.kinds.forms.def[kind];
    if (!f) return false;
    if (f.layer === "slab") return f.closes !== "none";
    if (f.layer === "wall") return f.closes !== undefined && f.closes !== "none";
    return false;
  }

  /** Floods within `limit` cells and faces of work; once a flood is done, finds the portals and the pieces' rooms. True when up to date. */
  step(limit = Infinity): boolean {
    if (!this.flooding && !this.enc.stale) return true;
    if (!this.enc.flood(limit)) return false;
    this.flooding = false;
    this.rooms = this.enc.found.rooms;
    const whole = this.enc.rebuilt || this.version === 0;
    if (whole) this.index();
    this.findPortals();
    this.tagPieces(whole);
    this.version++;
    return true;
  }

  /** The room at (x, y, z) metres, or OUTSIDE. */
  roomAt(x: number, y: number, z: number): number {
    const c = this.cellAt(x, y, z);
    return c < 0 ? OUTSIDE : this.enc.found.room[c]!;
  }

  /** The air cell at (x, y, z) metres, or -1. */
  cellAt(x: number, y: number, z: number): number {
    const list = this.buckets.get(this.bucket(Math.floor(x / BUCKET), Math.floor(z / BUCKET)));
    if (!list) return -1;
    const w = this.enc.found, f = this.frame, level = (y * STRUCT_UNITS - f.oy) / ((STRUCT_UNITS * 3) / 4);
    for (const g of list) {
      if (!inside(this.polys, g * 8, this.faceCorners[g]!, x, z)) continue;
      const first = w.first[g]!;
      for (let c = first; c >= 0 && c < first + w.count[g]!; c++) if (level >= w.lo[c]! && level < w.hi[c]!) return c;
    }
    return -1;
  }

  /** The rooms piece `ref` belongs to, into `out`: none for shell. */
  roomsOf(ref: number, out: number[]): number[] {
    out.length = 0;
    const tag = this.tags.get(ref);
    if (tag === undefined) return out;
    const room = this.enc.found.room, a = (tag % CELL_SPAN) - 1, b = Math.floor(tag / CELL_SPAN) - 1;
    if (a >= 0 && room[a]! >= 0) out.push(room[a]!);
    if (b >= 0 && room[b]! >= 0 && room[b] !== room[a]) out.push(room[b]!);
    return out;
  }

  private readonly scratch: number[] = [];

  /** Whether piece `ref` is shell: outside air touches it, or it is in no room. */
  shell(ref: number): boolean {
    return this.roomsOf(ref, this.scratch).length === 0;
  }

  private bucket(i: number, j: number): number {
    return (i + 32768) * 65536 + (j + 32768);
  }

  /** Lays out the faces with room air, by bucket. */
  private index(): void {
    const w = this.enc.found, f = this.frame;
    this.buckets.clear();
    if (this.polys.length < w.faces * 8) {
      this.polys = new Float64Array(w.faces * 8);
      this.faceCorners = new Uint8Array(w.faces);
    }
    for (let g = 0; g < w.faces; g++) {
      if (w.first[g]! < 0) continue;
      const n = this.enc.faceCorners(g, tuples);
      this.faceCorners[g] = n;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let k = 0; k < n; k++) {
        worldOf(f.basis, f.ox, f.oz, tuples, 4 * k, point, 0);
        const x = point[0]! / STRUCT_UNITS, z = point[1]! / STRUCT_UNITS;
        this.polys[g * 8 + 2 * k] = x;
        this.polys[g * 8 + 2 * k + 1] = z;
        x0 = Math.min(x0, x);
        z0 = Math.min(z0, z);
        x1 = Math.max(x1, x);
        z1 = Math.max(z1, z);
      }
      for (let i = Math.floor(x0 / BUCKET); i <= Math.floor(x1 / BUCKET); i++) {
        for (let j = Math.floor(z0 / BUCKET); j <= Math.floor(z1 / BUCKET); j++) {
          const key = this.bucket(i, j);
          let list = this.buckets.get(key);
          if (!list) this.buckets.set(key, (list = []));
          list.push(g);
        }
      }
    }
  }

  /** A piece's middle in metres, and its own +X and +Z on the ground, by its pose. */
  private place(kind: number, k0: number, k1: number): { x: number; y: number; z: number; ax: number; az: number; nx: number; nz: number } {
    poseOf(this.frame, k0, k1, this.kinds.forms, kind, pose);
    const a = (pose.yaw / 65536) * TAU, cos = detCos(a), sin = detSin(a);
    return { x: pose.x / STRUCT_UNITS, y: pose.y / STRUCT_UNITS, z: pose.z / STRUCT_UNITS, ax: cos, az: -sin, nx: sin, nz: cos };
  }

  private findPortals(): void {
    const forms = this.kinds.forms, out: Portal[] = [];
    // A doorway is open while no leaf that shuts it fully hangs in its place.
    const shutAt = this.leaves;
    const add = (ref: number, row: Row, breach: boolean): void => {
      const f = forms.def[row.kind];
      if (!f) return;
      const what = breach ? PORTAL_BREACH : f.closes === "window" ? PORTAL_WINDOW : f.closes === "doorway" ? (f.layer === "slab" ? PORTAL_HATCH : PORTAL_DOOR) : -1;
      if (what < 0) return;
      const p = this.place(row.kind, row.k0, row.k1);
      const flat = f.layer === "slab";
      const hx = this.kinds.halfX[row.kind]!, hy = this.kinds.halfY[row.kind]!, hz = this.kinds.halfZ[row.kind]!;
      // A wall's opening is its width by its height, facing along its own +Z; a slab's its two sides, facing up.
      const [ux, uy, uz, vx, vy, vz, nx, ny, nz] = flat ? [p.ax, 0, p.az, p.nx, 0, p.nz, 0, 1, 0] : [p.ax, 0, p.az, 0, 1, 0, p.nx, 0, p.nz];
      const reach = flat ? PROBE_SLAB : PROBE_SIDE;
      const front = this.roomAt(p.x + nx * reach, p.y + ny * reach, p.z + nz * reach);
      const back = this.roomAt(p.x - nx * reach, p.y - ny * reach, p.z - nz * reach);
      if (front === back) return;
      const open = what !== PORTAL_DOOR && what !== PORTAL_HATCH ? true : !shutAt.has(placeOf(row.k0, row.k1));
      out.push({ ref, kind: row.kind, what, open, cx: p.x, cy: p.y, cz: p.z, ux, uy, uz, vx, vy, vz, hu: hx, hv: flat ? hz : hy, nx, ny, nz, front, back });
    };
    for (const ref of this.apertures) add(ref, this.rows.get(ref)!, false);
    for (const b of this.breaches.values()) add(b.ref, b, true);
    this.portals = out;
  }

  /**
   * Tags each piece with the air cells its sides, or its middle, stand in: every piece where the flood rebuilt its
   * cells, else those come since and those beside air that moved. A piece outside air touches is not tagged: shell.
   */
  private tagPieces(whole: boolean): void {
    if (whole) {
      this.tags.clear();
      for (const ref of this.rows.keys()) this.tag(ref);
    } else {
      moved.length = 0;
      this.enc.movedRefs(moved);
      for (const ref of moved) if (this.rows.has(ref)) this.tag(ref);
      for (const ref of this.fresh) this.tag(ref);
    }
    this.fresh.clear();
  }

  private tag(ref: number): void {
    const row = this.rows.get(ref)!, f = this.kinds.forms.def[row.kind];
    this.tags.delete(ref);
    if (this.enc.borders(row.kind, row.k0, row.k1)) return;
    const p = this.place(row.kind, row.k0, row.k1);
    let a = -1, b = -1;
    if (keyCls(row.k0) === CLS_EDGE) {
      a = this.cellAt(p.x + p.nx * PROBE_SIDE, p.y + 0.2, p.z + p.nz * PROBE_SIDE);
      b = this.cellAt(p.x - p.nx * PROBE_SIDE, p.y + 0.2, p.z - p.nz * PROBE_SIDE);
      // A side with no air cell is outside: an error toward seen.
      if (a < 0 || b < 0) return;
    } else if (f?.layer === "slab") {
      a = this.cellAt(p.x, p.y + PROBE_SLAB, p.z);
      b = this.cellAt(p.x, p.y - PROBE_SLAB, p.z);
    } else a = this.cellAt(p.x, p.y + 0.2, p.z);
    if (a < 0 && b < 0) return;
    this.tags.set(ref, a + 1 + (b + 1) * CELL_SPAN);
  }
}
