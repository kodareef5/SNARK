// A base's closed rooms and the openings into them, for deciding who may know what is inside (server/sight.ts) and,
// later, what of a base is its shell. The air is flooded with every window, doorway and hatch taken as shut
// (SENSE_SEALED), so a room is what its walls close and its openings are portals: a window, a doorway (open while no
// shut leaf hangs in it), a hatch, or a breach, where a closing piece stood and went. A breach is remembered by its
// key and still closes the flood, so a blown wall leaves a hole into the room, not a room turned into open air. A piece
// is shell where outside air touches it; the rest belongs to the rooms on its sides.

import { STRUCT_UNITS } from "../../coords.ts";
import { HALF_SIDE, frame, frameOf } from "../frame.ts";
import { LEVEL_UNITS, QUARTER_YAW, levelY, worldOf } from "./basis.ts";
import type { FormTable } from "./forms.ts";
import { Frame, poseOf, type LatticePose } from "./frames.ts";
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
/** How far each probe reaches in lattice units. */
const PROBE_SIDE = 0.75 * STRUCT_UNITS;
const PROBE_SLAB = 0.6 * STRUCT_UNITS;
const BUCKET = 3 * STRUCT_UNITS;
const LOCAL = new Frame(0, 0, 0, 0, 0, 0);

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
  readonly chunks: readonly ({ readonly mapped: number; readonly high: number; readonly kind: Uint16Array; readonly fr: Uint32Array | null; readonly k0: Uint32Array | null; readonly k1: Uint32Array | null } | null)[];
  refAt(fr: number, k0: number, k1: number): number;
}

interface Row {
  ref: number;
  kind: number;
  k0: number;
  k1: number;
}

interface Opening {
  row: Row;
  what: number;
  open: boolean;
  front: number;
  back: number;
}

const CELL_SPAN = 2097152;
const moved: number[] = [];
const pose: LatticePose = { x: 0, y: 0, z: 0, yaw: 0, tw: 0 };
const tuples = new Int32Array(16);
const point = new Int32Array(2);
const corners = new Float64Array(8);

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
  private openings: Opening[] = [];
  private quads: Portal[] = [];
  private quadPose = -1;
  private store: RegionRows | null = null;
  private rowPose = -1;
  private nextRow = 1;
  /** The flood follows the key when a piece changes chunk slots. */
  private readonly ids = new Map<string, number>();
  rooms = 0;
  private readonly kinds: RegionKinds;
  private readonly rows = new Map<number, Row>();
  /** Its rows by chunk, for a chunk's rows to be brought up to date alone. */
  private readonly byChunk = new Map<number, Set<number>>();
  /** A breach keeps the lost piece's id in the sealed flood and has a separate portal ref. */
  private readonly breaches = new Map<string, Row & { id: number }>();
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
  /** Floor corners in the frame's own lattice units. */
  private polys = new Float64Array(0);
  private faceCorners = new Uint8Array(0);
  private readonly buckets = new Map<number, number[]>();
  private flooding = false;
  private skyRooms = new Uint8Array(0);
  private skyVersion = -1;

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
      this.enc.faceCorners(g, tuples);
      let x = 0, z = 0;
      for (let k = 0; k < n; k++) {
        worldOf(this.frame.basis, this.frame.ox, this.frame.oz, tuples, 4 * k, point, 0);
        x += point[0]!;
        z += point[1]!;
      }
      done.add(room);
      out.push({ room, x: x / (n * STRUCT_UNITS), y: levelY(this.frame.oy, w.lo[c]!) / STRUCT_UNITS, z: z / (n * STRUCT_UNITS) });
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
    this.store = store;
    this.rowPose = this.frame.poseVersion;
    let changed = false;
    for (const [id, row] of this.rows) {
      const ref = store.refAt(this.frame.gid, row.k0, row.k1);
      if (!this.matches(store, row, ref)) {
        this.went(id, row);
        changed = true;
      } else if (row.ref !== ref) {
        this.unlist(id, row.ref);
        row.ref = ref;
        this.list(id, ref);
      }
    }
    for (const chunk of this.frame.chunks) if (this.addChunk(store, chunk)) changed = true;
    if (changed) this.flooding = true;
    return changed;
  }

  /** A moved row may have a new slot while its key and its rooms stay the same. */
  private matches(store: RegionRows, row: Row, ref: number): boolean {
    const t = store.chunks[Math.floor(ref / 65536)], s = ref & 0xffff;
    return !!t && t.fr?.[s] === this.frame.gid && t.kind[s] === row.kind && t.k0?.[s] === row.k0 && t.k1?.[s] === row.k1;
  }

  /** Brings the rows of one changed chunk up to date. */
  syncChunk(store: RegionRows, chunk: number): boolean {
    if (this.rowPose !== this.frame.poseVersion) return this.sync(store);
    let changed = false;
    for (const id of this.byChunk.get(chunk) ?? []) {
      const row = this.rows.get(id)!;
      if (this.matches(store, row, row.ref)) continue;
      this.went(id, row);
      changed = true;
    }
    if (this.addChunk(store, chunk)) changed = true;
    if (changed) this.flooding = true;
    return changed;
  }

  private addChunk(store: RegionRows, chunk: number): boolean {
    const t = store.chunks[chunk];
    if (!t?.fr || !t.k0 || !t.k1) return false;
    let changed = false;
    for (let s = t.mapped; s < t.high; s++) {
      if (!t.kind[s] || t.fr[s] !== this.frame.gid) continue;
      const k0 = t.k0[s]!, k1 = t.k1[s]!, key = `${k0}:${k1}`;
      if (this.ids.has(key)) continue;
      const id = this.nextRow++;
      this.ids.set(key, id);
      this.came(id, chunk * 65536 + s, t.kind[s]!, k0, k1);
      changed = true;
    }
    return changed;
  }

  private list(id: number, ref: number): void {
    const chunk = Math.floor(ref / 65536);
    let mine = this.byChunk.get(chunk);
    if (!mine) this.byChunk.set(chunk, (mine = new Set()));
    mine.add(id);
  }

  private unlist(id: number, ref: number): void {
    const chunk = Math.floor(ref / 65536), mine = this.byChunk.get(chunk)!;
    mine.delete(id);
    if (mine.size === 0) this.byChunk.delete(chunk);
  }

  private came(id: number, ref: number, kind: number, k0: number, k1: number): void {
    this.rows.set(id, { ref, kind, k0, k1 });
    this.list(id, ref);
    this.enc.add(kind, k0, k1, id);
    this.fresh.add(id);
    const f = this.kinds.forms.def[kind];
    if (f?.closes === "window" || f?.closes === "doorway") this.apertures.add(id);
    if (f?.layer === "leaf" && f.closes === "full") this.leaves.set(placeOf(k0, k1), id);
    // A piece set where a breach is closes it.
    const at = placeOf(k0, k1), breach = this.breaches.get(at);
    if (breach && this.closes(kind)) {
      this.enc.remove(breach.kind, breach.k0, breach.k1, breach.id);
      this.breaches.delete(at);
    }
  }

  private went(id: number, row: Row): void {
    this.rows.delete(id);
    this.ids.delete(`${row.k0}:${row.k1}`);
    this.unlist(id, row.ref);
    this.tags.delete(id);
    this.fresh.delete(id);
    this.apertures.delete(id);
    const place = placeOf(row.k0, row.k1);
    if (this.leaves.get(place) === id) this.leaves.delete(place);
    if (!this.closes(row.kind) || this.breaches.has(place)) {
      this.enc.remove(row.kind, row.k0, row.k1, id);
      return;
    }
    if (this.breaches.size >= BREACHES_MOST) {
      const [oldest, b] = this.breaches.entries().next().value!;
      this.enc.remove(b.kind, b.k0, b.k1, b.id);
      this.breaches.delete(oldest);
    }
    // A breach changes the portal alone. Removing and adding the same seal would restart a flood every hit.
    this.breaches.set(place, { ...row, id, ref: (BREACH_REF | this.breachNext++) >>> 0 });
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
    const flood = this.enc.stale;
    if (!this.enc.flood(limit)) return false;
    this.flooding = false;
    this.rooms = this.enc.found.rooms;
    const whole = (flood && this.enc.rebuilt) || this.version === 0;
    if (whole) this.index();
    this.findPortals();
    this.tagPieces(whole, flood);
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
    const f = this.frame, b = f.basis;
    const dx = x * STRUCT_UNITS - f.ox, dz = z * STRUCT_UNITS - f.oz;
    const scale = HALF_SIDE / (b[0]! * b[0]! + b[1]! * b[1]!);
    const lx = (dx * b[0]! + dz * b[1]!) * scale;
    const lz = (dz * b[0]! - dx * b[1]!) * scale;
    return this.localCell(lx, y * STRUCT_UNITS - f.oy, lz, dx, dz);
  }

  private localCell(x: number, y: number, z: number, dx?: number, dz?: number): number {
    const list = this.buckets.get(this.bucket(Math.floor(x / BUCKET), Math.floor(z / BUCKET)));
    if (!list) return -1;
    const w = this.enc.found, level = y / LEVEL_UNITS;
    for (const g of list) {
      const n = this.faceCorners[g]!;
      if (dx !== undefined && dz !== undefined && this.frame.yaw % QUARTER_YAW !== 0) {
        // At other turns the 30-degree lattice vectors round again.
        this.enc.faceCorners(g, tuples);
        for (let k = 0; k < n; k++) {
          worldOf(this.frame.basis, 0, 0, tuples, 4 * k, point, 0);
          corners[2 * k] = point[0]!;
          corners[2 * k + 1] = point[1]!;
        }
        if (!inside(corners, 0, n, dx, dz)) continue;
      } else if (!inside(this.polys, g * 8, n, x, z)) continue;
      const first = w.first[g]!;
      for (let c = first; c >= 0 && c < first + w.count[g]!; c++) if (level >= w.lo[c]! && level < w.hi[c]!) return c;
    }
    return -1;
  }

  /** The rooms piece `ref` belongs to, into `out`: none for shell. */
  roomsOf(ref: number, out: number[]): number[] {
    out.length = 0;
    const t = this.store?.chunks[Math.floor(ref / 65536)], s = ref & 0xffff;
    if (!t?.fr || t.fr[s] !== this.frame.gid) return out;
    const id = this.ids.get(`${t.k0![s]}:${t.k1![s]}`);
    const tag = id === undefined ? undefined : this.tags.get(id);
    if (tag === undefined) return out;
    const room = this.enc.found.room, a = (tag % CELL_SPAN) - 1, b = Math.floor(tag / CELL_SPAN) - 1;
    if (a >= 0 && room[a]! >= 0) out.push(room[a]!);
    if (b >= 0 && room[b]! >= 0 && room[b] !== room[a]) out.push(room[b]!);
    return out;
  }

  private readonly scratch: number[] = [];

  /**
   * Per room, 1 where the sky looks in from straight above: through an open slab (a breach, or a hatch with no leaf) from
   * outside, or from a room the sky looks into. Kept until the next flood.
   */
  openToSky(): Uint8Array {
    if (this.skyVersion === this.version) return this.skyRooms;
    const open = new Uint8Array(this.rooms), forms = this.kinds.forms;
    for (let more = true; more; ) {
      more = false;
      for (const o of this.openings) {
        if (!o.open || o.back < 0 || open[o.back] === 1 || forms.def[o.row.kind]?.layer !== "slab") continue;
        if (o.front !== OUTSIDE && open[o.front] !== 1) continue;
        open[o.back] = 1;
        more = true;
      }
    }
    this.skyRooms = open;
    this.skyVersion = this.version;
    return open;
  }

  /** Whether piece `ref` is shell: outside air touches it, or it is in no room. */
  shell(ref: number): boolean {
    return this.roomsOf(ref, this.scratch).length === 0;
  }

  private bucket(i: number, j: number): number {
    return (i + 32768) * 65536 + (j + 32768);
  }

  /** Lays out the faces with room air, by bucket. */
  private index(): void {
    const w = this.enc.found;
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
        worldOf(LOCAL.basis, 0, 0, tuples, 4 * k, point, 0);
        const x = point[0]!, z = point[1]!;
        this.polys[g * 8 + 2 * k] = x;
        this.polys[g * 8 + 2 * k + 1] = z;
        // Each 30-degree vector can round differently in the two frames.
        const pad = 2 * (Math.abs(tuples[4 * k + 1]!) + Math.abs(tuples[4 * k + 2]!));
        x0 = Math.min(x0, x - pad);
        z0 = Math.min(z0, z - pad);
        x1 = Math.max(x1, x + pad);
        z1 = Math.max(z1, z + pad);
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

  /** A piece's middle in lattice units and its axes at the given frame pose. */
  private place(f: Frame, row: Row) {
    poseOf(f, row.k0, row.k1, this.kinds.forms, row.kind, pose);
    frameOf(pose.yaw, pose.tw);
    return { x: pose.x, y: pose.y, z: pose.z, ax: frame.cos, az: -frame.sin, nx: frame.sin, nz: frame.cos, stretch: frame.stretch };
  }

  /** The openings in world metres at the frame's current place and turn. */
  get portals(): readonly Portal[] {
    if (this.quadPose === this.frame.poseVersion) return this.quads;
    this.quads = this.openings.map(({ row, what, open, front, back }) => {
      const p = this.place(this.frame, row), kind = row.kind;
      const flat = this.kinds.forms.def[kind]!.layer === "slab";
      const ref = what === PORTAL_BREACH ? row.ref : this.store!.refAt(this.frame.gid, row.k0, row.k1);
      return {
        ref, kind, what, open, front, back, cx: p.x / STRUCT_UNITS, cy: p.y / STRUCT_UNITS, cz: p.z / STRUCT_UNITS,
        ux: p.ax, uy: 0, uz: p.az, hu: this.kinds.halfX[kind]! * p.stretch,
        vx: flat ? p.nx : 0, vy: flat ? 0 : 1, vz: flat ? p.nz : 0, hv: flat ? this.kinds.halfZ[kind]! * p.stretch : this.kinds.halfY[kind]!,
        nx: flat ? 0 : p.nx, ny: flat ? 1 : 0, nz: flat ? 0 : p.nz,
      };
    });
    this.quadPose = this.frame.poseVersion;
    return this.quads;
  }

  private findPortals(): void {
    const forms = this.kinds.forms, out: Opening[] = [];
    const add = (row: Row, breach: boolean): void => {
      const f = forms.def[row.kind];
      if (!f) return;
      const what = breach ? PORTAL_BREACH : f.closes === "window" ? PORTAL_WINDOW : f.closes === "doorway" ? (f.layer === "slab" ? PORTAL_HATCH : PORTAL_DOOR) : -1;
      if (what < 0) return;
      const p = this.place(LOCAL, row), flat = f.layer === "slab";
      const nx = flat ? 0 : p.nx * PROBE_SIDE, ny = flat ? PROBE_SLAB : 0, nz = flat ? 0 : p.nz * PROBE_SIDE;
      const a = this.localCell(p.x + nx, p.y + ny, p.z + nz);
      const b = this.localCell(p.x - nx, p.y - ny, p.z - nz);
      const rooms = this.enc.found.room, front = a < 0 ? OUTSIDE : rooms[a]!, back = b < 0 ? OUTSIDE : rooms[b]!;
      if (front === back) return;
      const open = what !== PORTAL_DOOR && what !== PORTAL_HATCH || !this.leaves.has(placeOf(row.k0, row.k1));
      out.push({ row, what, open, front, back });
    };
    for (const id of this.apertures) add(this.rows.get(id)!, false);
    for (const b of this.breaches.values()) add(b, true);
    this.openings = out;
    this.quadPose = -1;
  }

  /**
   * Tags each piece with the air cells its sides, or its middle, stand in: every piece where the flood rebuilt its
   * cells, else those come since and those beside air that moved. A piece outside air touches is not tagged: shell.
   */
  private tagPieces(whole: boolean, flood: boolean): void {
    if (whole) {
      this.tags.clear();
      for (const id of this.rows.keys()) this.tag(id);
    } else {
      if (flood) {
        moved.length = 0;
        this.enc.movedRefs(moved);
        for (const id of moved) if (this.rows.has(id)) this.tag(id);
      }
      for (const id of this.fresh) this.tag(id);
    }
    this.fresh.clear();
  }

  private tag(id: number): void {
    const row = this.rows.get(id)!, f = this.kinds.forms.def[row.kind];
    this.tags.delete(id);
    if (this.enc.borders(row.kind, row.k0, row.k1)) return;
    const p = this.place(LOCAL, row);
    let a = -1, b = -1;
    if (keyCls(row.k0) === CLS_EDGE) {
      a = this.localCell(p.x + p.nx * PROBE_SIDE, p.y + 0.2 * STRUCT_UNITS, p.z + p.nz * PROBE_SIDE);
      b = this.localCell(p.x - p.nx * PROBE_SIDE, p.y + 0.2 * STRUCT_UNITS, p.z - p.nz * PROBE_SIDE);
      // A side with no air cell is outside: an error toward seen.
      if (a < 0 || b < 0) return;
    } else if (f?.layer === "slab") {
      a = this.localCell(p.x, p.y + PROBE_SLAB, p.z);
      b = this.localCell(p.x, p.y - PROBE_SLAB, p.z);
    } else a = this.localCell(p.x, p.y + 0.2 * STRUCT_UNITS, p.z);
    if (a < 0 && b < 0) return;
    this.tags.set(id, a + 1 + (b + 1) * CELL_SPAN);
  }
}
