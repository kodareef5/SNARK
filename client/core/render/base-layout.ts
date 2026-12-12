// The pieces and trims of a chunk in instance order, with each owner's rows linked together.
import { INSTANCE_BYTES, SURFACE_BYTES, VERTEX_BYTES } from "../../../shared/pack/pack.ts";
import type { ChunkTable } from "../../../shared/world/structures.ts";
import type { ChunkBatch } from "./passes/near-store.ts";
import { PIECE_FRAMED, PIECE_STAGE, PIECE_STATE_AT } from "./piece-fit.ts";
import { pieceSeed } from "./pieces.ts";
import type { BaseJob, BaseSource } from "./base-bake.ts";

export interface BasePart {
  mesh: number;
  box: number;
  block: number;
  rows: number[];
  level: number;
  source: BaseSource | null;
  shadow: BaseSource | null;
}

export class BaseLayout {
  readonly data: Uint8Array;
  readonly slots: Uint16Array;
  readonly kind: Uint16Array;
  readonly first: Int32Array;
  readonly next: Int32Array;
  readonly mesh: Uint16Array;
  readonly block: Uint16Array;
  readonly frame: Uint32Array;
  private readonly k0: Uint32Array | undefined;
  private readonly k1: Uint32Array | undefined;
  readonly turns: Int32Array;
  readonly axes: Float32Array;
  readonly parts = new Map<number, BasePart[]>();

  constructor(b: ChunkBatch, t: ChunkTable, eligible: Uint8Array) {
    this.data = b.data.slice(0, b.meshAt * INSTANCE_BYTES);
    this.slots = b.slots.slice(0, b.meshAt);
    this.kind = t.kind.slice(0, t.high);
    this.first = new Int32Array(t.high).fill(-1);
    this.next = new Int32Array(b.meshAt);
    this.mesh = new Uint16Array(b.meshAt);
    this.block = new Uint16Array(b.meshAt);
    this.frame = t.fr?.slice(0, t.high) ?? new Uint32Array(t.high);
    this.k0 = t.k0?.slice(0, t.high);
    this.k1 = t.k1?.slice(0, t.high);
    this.turns = b.frames?.within.slice() ?? new Int32Array(0);
    this.axes = b.frames?.axes.slice() ?? new Float32Array(0);
    for (let q = 0; q * 3 < b.ranges.length; q++) {
      const mesh = b.ranges[q * 3]!, at = q * (b.blocks + 1);
      for (let block = 0; block < b.blocks; block++) {
        const end = b.cellFirst[at + block + 1]!;
        for (let i = b.cellFirst[at + block]!; i < end; i++) {
          const slot = this.slots[i]!, gid = this.frame[slot]!;
          if (!eligible[t.kind[slot]!] || (!gid && !t.owner[slot])) continue;
          this.mesh[i] = mesh;
          this.block[i] = block;
          this.next[i] = this.first[slot]!;
          this.first[slot] = i;
          let parts = this.parts.get(gid);
          if (!parts) this.parts.set(gid, parts = []);
          let part = parts[parts.length - 1];
          if (part?.mesh !== mesh || part.block !== block) parts.push(part = { mesh, block, box: (q * b.cells + block % b.cells) * 6, rows: [], level: -1, source: null, shadow: null });
          part.rows.push(i);
        }
      }
    }
  }

  /** A new layout can keep the old faces of a slot only if its piece and every trim still fit. */
  same(slot: number, other: BaseLayout): boolean {
    if (this === other) return true;
    if (this.frame[slot] !== other.frame[slot] || this.kind[slot] !== other.kind[slot]) return false;
    // Keyed meshes are baked in their frame's coordinates. The first fourteen bytes of
    // each near instance are its world pose, which may change each step of a carrier.
    const keyed = !!this.frame[slot] && !!this.k0 && !!other.k0;
    if (keyed && (this.k0![slot] !== other.k0![slot] || this.k1![slot] !== other.k1![slot])) return false;
    let a = this.first[slot] ?? -1, b = other.first[slot] ?? -1;
    while (a >= 0 && b >= 0) {
      if (this.mesh[a] !== other.mesh[b] || this.block[a] !== other.block[b]) return false;
      const i = a * INSTANCE_BYTES, j = b * INSTANCE_BYTES;
      for (let k = keyed ? 14 : 0; k < INSTANCE_BYTES; k++) {
        const mask = k === PIECE_STATE_AT ? ~PIECE_STAGE : 255;
        if ((this.data[i + k]! & mask) !== (other.data[j + k]! & mask)) return false;
      }
      if (!keyed && this.data[i + PIECE_STATE_AT]! & PIECE_FRAMED) {
        const basis = (this.data[i + 12]! >> 4) & 7;
        if (this.turns[basis] !== other.turns[basis]) return false;
      }
      a = this.next[a]!;
      b = other.next[b]!;
    }
    return a === b;
  }
}

export interface BaseOrigin {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface BaseRequest {
  job: BaseJob;
  // One bit per instance in the snapshot, including trims that have their own pack level.
  selected: Uint8Array;
  owners: Uint16Array;
  bytes: number;
}

function vertexBytes(source: BaseSource): number {
  const start = (source.indexCount * source.indexBytes + 3) & ~3;
  return (source.data.length - start) / VERTEX_BYTES * (VERTEX_BYTES + SURFACE_BYTES + 4);
}

/** Copies the selected rows into the job the worker and the page both read. */
export function baseRequest(id: number, layout: BaseLayout, parts: BasePart[], cells: number, chunkX: number, chunkZ: number, origin: BaseOrigin, changed: Float64Array, before: number, byteLimit: number): BaseRequest | null {
  const selected = new Uint8Array(layout.slots.length);
  const sources: BaseSource[] = [];
  const indices: number[] = [], shadows: number[] = [], rows: number[] = [], owners = new Set<number>();
  let budget = byteLimit;
  // Smaller levels go first so a detailed wall can stay instanced while the trim around it merges.
  const ordered = parts.filter(p => p.source).sort((a, b) => a.source!.data.length - b.source!.data.length);
  for (const part of ordered) {
    const source = part.source!;
    const shadow = part.shadow;
    const extra = shadow ? (source.data === shadow.data ? 0 : vertexBytes(shadow)) + shadow.indexCount * 4 : 0;
    const size = (vertexBytes(source) + source.indexCount * 4 + extra) * part.rows.length;
    if (size > budget) continue;
    budget -= size;
    let s = sources.indexOf(source);
    if (s < 0) s = sources.push(source) - 1;
    let cast = -1;
    if (shadow) {
      cast = sources.indexOf(shadow);
      if (cast < 0) cast = sources.push(shadow) - 1;
    }
    for (const i of part.rows) {
      const slot = layout.slots[i]!;
      if (changed[slot]! > before) continue;
      selected[i] = 1;
      owners.add(slot);
      rows.push(i);
      indices.push(s);
      shadows.push(cast);
    }
  }
  if (!rows.length) return null;
  const data = new Uint8Array(rows.length * INSTANCE_BYTES), pos = new Float32Array(data.buffer);
  const words = new Uint32Array(layout.data.buffer, layout.data.byteOffset, layout.data.length / 4);
  const slots = new Uint16Array(rows.length), blocks = new Uint16Array(rows.length), seeds = new Uint16Array(rows.length);
  for (let j = 0; j < rows.length; j++) {
    const i = rows[j]!, p = i * 5;
    data.set(layout.data.subarray(i * INSTANCE_BYTES, (i + 1) * INSTANCE_BYTES), j * INSTANCE_BYTES);
    pos[j * 5]! += chunkX - origin.x;
    pos[j * 5 + 1]! -= origin.y;
    pos[j * 5 + 2]! += chunkZ - origin.z;
    seeds[j] = pieceSeed(words[p]!, words[p + 1]!, words[p + 2]!);
    slots[j] = layout.slots[i]!;
    blocks[j] = layout.block[i]!;
  }
  return { job: { id, cells, sources, source: Uint16Array.from(indices), shadow: Int32Array.from(shadows), slots, blocks, seeds, data, axes: layout.axes.slice(), frameYaw: origin.yaw }, owners: Uint16Array.from(owners), selected, bytes: byteLimit - budget };
}
