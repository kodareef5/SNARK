// Every base's closed rooms and openings (shared/world/lattice/regions.ts), kept as its pieces change: a chunk whose
// pieces changed has its bases' rows brought up to date, and each base is flooded again within a budget a tick. What
// stands when the server starts is found at once. A base not yet flooded since a change answers with its last flood,
// and a piece it has not tagged yet is shell: an error toward seen.

import { STRUCT_UNITS, chunkAt, chunkCx, chunkCz } from "../shared/coords.ts";
import type { Registry } from "../shared/content/registry.ts";
import { CLASS_STRETCH_MOST, HALF_SIDE } from "../shared/world/frame.ts";
import { BaseRegions, OUTSIDE } from "../shared/world/lattice/regions.ts";
import type { StructureStore } from "../shared/world/structures.ts";

/** Milliseconds a tick floods bases for, once one has been stepped. */
export const ROOMS_MS = 0.5;
/** Faces and cells in a base's first flood slice. */
const STEP_WORK = 2048;
/** A floor corner lies within one lattice side of its piece. */
const FLOOR_REACH = 2 * HALF_SIDE * CLASS_STRETCH_MOST / STRUCT_UNITS;

const clock = (): number => performance.now();

/** Where a piece or a point is in a base: the base, and its rooms, none for shell or outdoors. */
export interface InBase {
  base: BaseRegions | null;
  rooms: number[];
}

export class BaseRooms {
  private readonly structs: StructureStore;
  private readonly reg: Registry;
  private readonly bases = new Map<number, BaseRegions>();
  private readonly dirty = new Set<number>();
  /** Work of the last unfinished slice, or zero for a base just queued. */
  private readonly flooding = new Map<number, number>();
  /** Last change to a room that could reach each chunk, including across a floor edge. */
  readonly changedAt: Uint32Array;
  version = 0;
  changed?: (chunk: number) => void;
  /** Last tick's work, for the admin's parts and the bench. */
  readonly stats = { ms: 0, chunks: 0, steps: 0, bases: 0 };

  constructor(structs: StructureStore, reg: Registry) {
    this.structs = structs;
    this.reg = reg;
    this.changedAt = new Uint32Array(structs.chunks.length);
    for (const f of structs.frames.all()) this.found(f.gid)?.step();
    this.flooding.clear();
    structs.onShape.push((chunk) => void this.dirty.add(chunk));
  }

  /** The base of frame `gid`, made and found whole if it is new. */
  private found(gid: number): BaseRegions | null {
    let b = this.bases.get(gid);
    if (b) return b;
    const frame = this.structs.frames.get(gid);
    if (!frame || !this.reg.forms) return null;
    b = new BaseRegions(frame, { forms: this.reg.forms, halfX: this.reg.halfX, halfY: this.reg.halfY, halfZ: this.reg.halfZ });
    b.sync(this.structs);
    this.bases.set(gid, b);
    this.flooding.set(gid, 0);
    return b;
  }

  /** Brings the bases of changed chunks up to date, then floods them while the tick's time lasts. */
  step(): void {
    const began = clock(), stats = this.stats;
    stats.chunks = stats.steps = 0;
    for (const chunk of this.dirty) {
      for (const f of this.structs.frames.listed(chunk)) {
        const b = this.bases.get(f.gid);
        if (!b) this.found(f.gid);
        else if (b.syncChunk(this.structs, chunk) && !this.flooding.has(f.gid)) this.flooding.set(f.gid, 0);
      }
      // A base that has left the chunk is told so: its rows there went.
      for (const [gid, b] of this.bases) {
        if (!this.structs.frames.get(gid)) {
          this.bases.delete(gid);
          this.flooding.delete(gid);
          for (const old of this.dirty) if (b.holds(old)) this.change(old);
        } else if (b.holds(chunk) && b.syncChunk(this.structs, chunk)) {
          if (!this.flooding.has(gid)) this.flooding.set(gid, 0);
          this.change(chunk);
        }
      }
      stats.chunks++;
    }
    this.dirty.clear();
    for (const [gid, previous] of this.flooding) {
      if (stats.steps > 0 && clock() - began >= ROOMS_MS) break;
      const b = this.bases.get(gid)!;
      stats.steps++;
      // Repeated building can interrupt every pass. Grow only when a pending pass lost its progress.
      const work = previous === 0 ? STEP_WORK : b.enc.atStart ? previous * 2 : previous;
      if (!b.step(work)) {
        this.flooding.set(gid, work);
        continue;
      }
      this.flooding.delete(gid);
      // A portal can change sight without changing which pieces the public maps may show.
      const exterior = b.enc.changed || b.frame.poseVersion !== 0;
      for (const chunk of b.frame.chunks) this.change(chunk, exterior);
    }
    stats.bases = this.bases.size;
    stats.ms = clock() - began;
  }

  private change(chunk: number, exterior = true): void {
    const d = this.structs.dims, cx = chunkCx(d, chunk), cz = chunkCz(d, chunk);
    this.version++;
    for (let z = Math.max(0, cz - 1); z <= Math.min(d.chunksZ - 1, cz + 1); z++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(d.chunksX - 1, cx + 1); x++) {
        const c = z * d.chunksX + x;
        this.changedAt[c] = this.version;
        if (exterior) this.changed?.(c);
      }
    }
  }

  /** The base of frame `gid`, or undefined. */
  of(gid: number): BaseRegions | undefined {
    return this.bases.get(gid);
  }

  /** Every base, for a stranger's sight. */
  all(): IterableIterator<BaseRegions> {
    return this.bases.values();
  }

  /** Whether base `gid` has changes not yet flooded. */
  pending(gid: number): boolean {
    return this.flooding.has(gid);
  }

  /** A floor can cover a furnishing in a neighbouring chunk with no keyed row of its own. */
  reaches(b: BaseRegions, chunk: number): boolean {
    if (b.holds(chunk)) return true;
    const d = this.structs.dims, cx = chunkCx(d, chunk), cz = chunkCz(d, chunk);
    for (let z = Math.max(0, cz - 1); z <= Math.min(d.chunksZ - 1, cz + 1); z++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(d.chunksX - 1, cx + 1); x++) {
        if (b.holds(z * d.chunksX + x)) return true;
      }
    }
    return false;
  }

  /** A public map cell needs the settled room tags before including a piece. */
  settling(chunk: number): boolean {
    for (const gid of this.flooding.keys()) if (this.reaches(this.bases.get(gid)!, chunk)) return true;
    return false;
  }

  /**
   * Where piece `ref` stands: a keyed piece by its base's tags, any other (a box, a bed, a turret set down freely) by
   * the room its middle is in, of any base in its chunk. Into `out`, which it returns.
   */
  pieceIn(ref: number, out: InBase): InBase {
    out.base = null;
    out.rooms.length = 0;
    const chunk = Math.floor(ref / 65536), slot = ref & 0xffff, t = this.structs.chunks[chunk];
    if (!t || t.kind[slot] === 0) return out;
    const fr = t.fr?.[slot] ?? 0;
    if (fr !== 0) {
      const b = this.bases.get(fr);
      if (!b) return out;
      out.base = b;
      b.roomsOf(ref, out.rooms);
      return out;
    }
    return this.pointIn(chunk, t.x[slot]!, t.y[slot]! - this.reg.halfY[t.kind[slot]!]! + 0.2, t.z[slot]!, out);
  }

  /** The room (x, y, z) metres in chunk `chunk` is in, of any base there. */
  pointIn(chunk: number, x: number, y: number, z: number, out: InBase): InBase {
    out.base = null;
    out.rooms.length = 0;
    if (this.roomInChunk(chunk, x, y, z, out)) return out;
    // A turned floor can reach over the chunk edge while its middle stays across it.
    const dims = this.structs.dims;
    const near = chunkAt(dims, x - FLOOR_REACH, z - FLOOR_REACH), far = chunkAt(dims, x + FLOOR_REACH, z + FLOOR_REACH);
    for (let cz = chunkCz(dims, near); cz <= chunkCz(dims, far); cz++) {
      for (let cx = chunkCx(dims, near); cx <= chunkCx(dims, far); cx++) {
        const next = cz * dims.chunksX + cx;
        if (next !== chunk && this.roomInChunk(next, x, y, z, out)) return out;
      }
    }
    return out;
  }

  private roomInChunk(chunk: number, x: number, y: number, z: number, out: InBase): boolean {
    for (const f of this.structs.frames.listed(chunk)) {
      const b = this.bases.get(f.gid);
      const room = b ? b.roomAt(x, y, z) : OUTSIDE;
      if (room === OUTSIDE) continue;
      out.base = b!;
      out.rooms.push(room);
      return true;
    }
    return false;
  }
}

/** An answer for pieceIn and pointIn to fill. */
export const inBase = (): InBase => ({ base: null, rooms: [] });
