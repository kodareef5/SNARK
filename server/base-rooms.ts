// Every base's closed rooms and openings (shared/world/lattice/regions.ts), kept as its pieces change: a chunk whose
// pieces changed has its bases' rows brought up to date, and each base is flooded again within a budget a tick. What
// stands when the server starts is found at once. A base not yet flooded since a change answers with its last flood,
// and a piece it has not tagged yet is shell: an error toward seen.

import type { Registry } from "../shared/content/registry.ts";
import { BaseRegions, OUTSIDE } from "../shared/world/lattice/regions.ts";
import type { StructureStore } from "../shared/world/structures.ts";

/** Milliseconds a tick floods bases for, once one has been stepped. */
export const ROOMS_MS = 0.5;
/** Faces and cells of flood a step of a base does. */
const STEP_WORK = 2048;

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
  private readonly flooding = new Set<number>();
  /** Last tick's work, for the admin's parts and the bench. */
  readonly stats = { ms: 0, chunks: 0, steps: 0, bases: 0 };

  constructor(structs: StructureStore, reg: Registry) {
    this.structs = structs;
    this.reg = reg;
    for (const f of structs.frames.all()) this.found(f.gid)?.step();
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
    this.flooding.add(gid);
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
        else if (b.syncChunk(this.structs, chunk)) this.flooding.add(f.gid);
      }
      // A base that has left the chunk is told so: its rows there went.
      for (const [gid, b] of this.bases) {
        if (!this.structs.frames.get(gid)) {
          this.bases.delete(gid);
          this.flooding.delete(gid);
        } else if (b.holds(chunk) && b.syncChunk(this.structs, chunk)) this.flooding.add(gid);
      }
      stats.chunks++;
    }
    this.dirty.clear();
    for (const gid of this.flooding) {
      if (stats.steps > 0 && clock() - began >= ROOMS_MS) break;
      const b = this.bases.get(gid);
      stats.steps++;
      if (!b || b.step(STEP_WORK)) this.flooding.delete(gid);
    }
    stats.bases = this.bases.size;
    stats.ms = clock() - began;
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
    for (const f of this.structs.frames.listed(chunk)) {
      const b = this.bases.get(f.gid);
      const room = b ? b.roomAt(x, y, z) : OUTSIDE;
      if (room === OUTSIDE) continue;
      out.base = b!;
      out.rooms.push(room);
      return out;
    }
    return out;
  }
}

/** An answer for pieceIn and pointIn to fill. */
export const inBase = (): InBase => ({ base: null, rooms: [] });
