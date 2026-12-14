// Where the map keeps its trees and rocks, as a veteran of the map knows it: read chunk by chunk from the map's own list,
// whether or not anyone is near.

import type { NodeDef } from "../../shared/content/defs.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import type { NodeSpot } from "../../shared/world/nodes.ts";
import type { Gathered, Harvest } from "../harvest.ts";
import type { ServerWorld } from "../world.ts";
import type { Spot } from "./mind/land.ts";

/** Metres of water a body stands in and still walks. Deeper, it swims. */
const WADE = 1.1;
/** Metres between two looks along a way. */
const STEP = 4;
/** Chunks one call reads for the first time. A further call goes on where this one stopped. */
const CHUNKS_A_CALL = 128;
/** A full pack is this many nodes, and a place short of them costs this many metres of going on to the next. */
const PACKFUL = 6, SPARSE = 240;

export interface Patch extends Spot {
  /** Nodes that stand there, up to a packful. */
  nodes: number;
}

interface Chunk {
  slot: Uint8Array;
  kind: Uint16Array;
  x: Float32Array;
  z: Float32Array;
}

function deep(world: ServerWorld, x: number, z: number): boolean {
  const y = world.hf.heightAt(x, z);
  return world.hf.waterTop(x, y, z) - y > WADE;
}

/** Whether the straight way from `a` to `b` is one he would swim part of. */
export function swims(world: ServerWorld, a: Spot, b: Spot): boolean {
  const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / STEP);
  for (let i = 1; i <= n; i++) if (deep(world, a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n)) return true;
  return false;
}

export class Deposits {
  private readonly world: ServerWorld;
  private readonly harvest: Harvest;
  private readonly chunks = new Map<number, Chunk>();
  private readonly spot: NodeSpot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };

  constructor(world: ServerWorld, harvest: Harvest) {
    this.world = world;
    this.harvest = harvest;
  }

  /** The trees and rocks of a chunk that stand where he can walk. */
  private chunk(key: number): Chunk {
    const known = this.chunks.get(key);
    if (known) return known;
    const { source } = this.harvest.field, { reg } = this.world, s = this.spot;
    const slot: number[] = [], kind: number[] = [], x: number[] = [], z: number[] = [];
    for (let i = 0; i < source.perChunk; i++) {
      source.at(key, i, s);
      const def = s.kind ? reg.defs[s.kind] : undefined;
      if (def?.type !== "node" || def.material !== "wood" && def.material !== "stone" || deep(this.world, s.x, s.z)) continue;
      slot.push(i);
      kind.push(s.kind);
      x.push(s.x);
      z.push(s.z);
    }
    const chunk = { slot: Uint8Array.from(slot), kind: Uint16Array.from(kind), x: Float32Array.from(x), z: Float32Array.from(z) };
    this.chunks.set(key, chunk);
    return chunk;
  }

  /**
   * The best place within `radius` metres of `home` to fill a pack with `item` from nodes worked for `what`: near, and with enough standing that he
   * need not go on to another. The same place until it is used up. Null where there is none, and undefined while chunks
   * are still to be read: ask again.
   */
  patch(what: Gathered, item: string, home: Spot, radius: number, skip?: (x: number, z: number) => boolean): Patch | null | undefined {
    const { world: { dims, reg }, harvest } = this;
    const cx = Math.floor(home.x / CHUNK_SIZE), cz = Math.floor(home.z / CHUNK_SIZE), most = Math.ceil(radius / CHUNK_SIZE);
    const gives = new Map<number, boolean>();
    let best: Patch | null = null, least = Infinity, fresh = 0;
    for (let ring = 0; ring <= most; ring++) {
      if (best && (ring - 1) * CHUNK_SIZE > least) break;
      for (let dz = -ring; dz <= ring; dz++) {
        const z = cz + dz;
        if (z < 0 || z >= dims.chunksZ) continue;
        for (let dx = -ring; dx <= ring; dx += Math.abs(dz) === ring ? 1 : 2 * ring || 1) {
          const x = cx + dx;
          if (x < 0 || x >= dims.chunksX) continue;
          const key = z * dims.chunksX + x;
          if (!this.chunks.has(key) && ++fresh > CHUNKS_A_CALL) return undefined;
          const c = this.chunk(key), seen = harvest.field.store.chunks[key];
          let n = 0, sx = 0, sz = 0;
          const stands: number[] = [];
          for (let i = 0; i < c.slot.length; i++) {
            let yes = gives.get(c.kind[i]!);
            if (yes === undefined) gives.set(c.kind[i]!, yes = harvest.serves(c.kind[i]!, what) && (reg.defs[c.kind[i]!] as NodeDef).yields.some(y => y.item === item && y.max > 0));
            // Near somebody the ground itself tells: a house clears the rocks under it, and the map's list does not know.
            if (!yes || (seen ? !harvest.field.standing(key, c.slot[i]!) : harvest.regrowsAt(key, c.slot[i]!) > 0) || skip?.(c.x[i]!, c.z[i]!)) continue;
            stands.push(i);
            sx += c.x[i]!;
            sz += c.z[i]!;
            n++;
          }
          if (!n) continue;
          // The site is a node of the place, the nearest to its middle, so he never sets out for open water between two.
          let at = stands[0]!, off = Infinity;
          for (const i of stands) {
            const d = Math.hypot(c.x[i]! - sx / n, c.z[i]! - sz / n);
            if (d < off) (off = d), (at = i);
          }
          const nodes = Math.min(n, PACKFUL), cost = Math.hypot(c.x[at]! - home.x, c.z[at]! - home.z) + SPARSE / nodes - SPARSE / PACKFUL;
          if (cost >= least || Math.hypot(c.x[at]! - home.x, c.z[at]! - home.z) > radius) continue;
          least = cost;
          best = { x: c.x[at]!, z: c.z[at]!, nodes };
        }
      }
    }
    return best;
  }
}
