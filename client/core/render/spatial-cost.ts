// Estimate near node triangles before a turn, from the same cells and mesh levels as the near store.
import { CHUNK_SIZE } from "../../../shared/coords.ts";
import type { Assets } from "../assets/assets.ts";
import type { Camera } from "./camera.ts";
import { NODE_BUFFERS, type ChunkBatch } from "./passes/near-store.ts";
import type { RenderWorld } from "./scene.ts";

const SECTOR = Math.PI / 4;
const STEP = 4;
const DRIFT = 2 * STEP;
export const CELL_LIMIT = 384;
const SLOT_LIMIT = 4096;

/** Largest sum in a view that may straddle either end of an octant. */
export function heaviest(cost: Float64Array, offset: number, width: number): number {
  const span = Math.min(8, 1 + Math.ceil(width / SECTOR));
  let peak = 0;
  for (let i = 0; i < 8; i++) {
    let sum = 0;
    for (let j = 0; j < span; j++) sum += cost[offset + ((i + j) & 7)]!;
    peak = Math.max(peak, sum);
  }
  return peak;
}

export class SpatialCost {
  ready = false;
  /** Triangles of near nodes at the rejected level, cleared with the next estimate. */
  refused = 0;
  /** The last time the camera crossed the whole near band in one frame. */
  arrived = -Infinity;
  base = 0;
  double = 0;
  full = 0;
  cells = 0;
  scanned = 0;

  private readonly costs = new Float64Array(24);
  private readonly held = new Array<ChunkBatch | undefined>(144);
  private total = 0;
  private at = 0;
  private slot = 0;
  private count = 0;
  private x = Infinity;
  private y = Infinity;
  private z = Infinity;
  private lastX = Infinity;
  private lastY = Infinity;
  private lastZ = Infinity;
  private size = 0;
  private finest = 0;
  private band = 0;
  private width = 0;
  private previous = -Infinity;
  private px = 0;
  private py = 0;
  private pz = 0;
  private speed = 0;

  /** The ordinary distance choices always stand. Only extra detail draws on this allowance. */
  bonus(cam: Camera, assets: Assets, world: RenderWorld, batches: ReadonlyMap<number, ChunkBatch>, now: number): number {
    const dx = cam.x - this.px, dy = cam.y - this.py, dz = cam.z - this.pz;
    const dt = Math.max(1, now - this.previous);
    const metres = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (this.previous > -Infinity && metres > assets.tier.nodes.band[1]) this.arrived = now;
    this.speed = Math.max(0, this.speed - dt / 20, Math.min(24, metres * 1000 / dt));
    this.previous = now;
    this.px = cam.x;
    this.py = cam.y;
    this.pz = cam.z;
    this.update(cam, assets, world, batches);
    if (!this.ready) return 0;
    // Keep half of the spending ceiling for ground, buildings and bodies.
    const limit = (assets.tier.budget.spendTo ?? assets.tier.budget.triangles) * 0.5;
    if (this.base >= limit) return 0;
    const room = this.double > limit ? (limit - this.base) / (this.double - this.base)
      : this.full > limit ? 1 + (limit - this.double) / (this.full - this.double) : 2;
    // A walk keeps its allowance. A fast crossing gives it back before the next field.
    return Math.min(room, (24 - this.speed) / 8);
  }

  /** A missing page or a newly laid out chunk invalidates even a partial count. */
  clear(): void {
    this.ready = false;
    this.refused = 0;
    this.held.fill(undefined, 0, this.total);
    this.at = this.slot = this.cells = this.scanned = this.total = 0;
    this.x = this.lastX = Infinity;
  }

  update(cam: Camera, assets: Assets, world: Pick<RenderWorld, "dims" | "hf" | "nodes" | "farNodes">, batches: ReadonlyMap<number, ChunkBatch>): void {
    this.scanned = 0;
    const { nodes, farNodes, dims } = world, { tier } = assets;
    if (!nodes || !farNodes || cam.zoom > 1 || cam.x < 0 || cam.z < 0 || cam.x >= dims.chunksX * CHUNK_SIZE || cam.z >= dims.chunksZ * CHUNK_SIZE) return this.clear();
    const band = tier.nodes.band[1], radius = band + DRIFT;
    const size = tier.threshold * assets.residency.relax / assets.scale;
    const width = 2 * Math.atan(cam.aspect * Math.tan(cam.fovY / 2));
    let changed = width !== this.width || band !== this.band || size !== this.size || tier.finest !== this.finest;
    // An empty chunk is free only once its ground and field are both here.
    const x0 = Math.max(0, Math.floor((cam.x - radius) / CHUNK_SIZE)), x1 = Math.min(dims.chunksX - 1, Math.floor((cam.x + radius) / CHUNK_SIZE));
    const z0 = Math.max(0, Math.floor((cam.z - radius) / CHUNK_SIZE)), z1 = Math.min(dims.chunksZ - 1, Math.floor((cam.z + radius) / CHUNK_SIZE));
    let n = 0;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const dx = Math.max(0, x * CHUNK_SIZE - cam.x, cam.x - (x + 1) * CHUNK_SIZE);
      const dz = Math.max(0, z * CHUNK_SIZE - cam.z, cam.z - (z + 1) * CHUNK_SIZE);
      if (dx * dx + dz * dz >= radius * radius) continue;
      const id = z * dims.chunksX + x;
      if (!world.hf.exact[id] || !farNodes.held(id)) return this.clear();
      const table = nodes.chunks[id];
      if (!table?.live) continue;
      const batch = batches.get(NODE_BUFFERS + id);
      if (!batch || batch.shape !== table.shape || batch.unknown.length) return this.clear();
      if (n >= this.held.length) return this.clear();
      if (this.held[n] !== batch) changed = true;
      this.held[n++] = batch;
    }
    if (changed || n !== this.total) {
      this.ready = false;
      this.held.fill(undefined, n, this.total);
      this.total = n;
      this.width = width;
      this.band = band;
      this.size = size;
      this.finest = tier.finest;
      this.x = Infinity;
    }

    const drift = Math.max(Math.abs(cam.x - this.lastX), Math.abs(cam.y - this.lastY), Math.abs(cam.z - this.lastZ));
    if (drift > DRIFT) this.ready = false;
    const moved = Math.max(Math.abs(cam.x - this.x), Math.abs(cam.y - this.y), Math.abs(cam.z - this.z));
    if (moved > DRIFT || (this.at === n && moved >= STEP)) {
      this.x = cam.x;
      this.y = cam.y;
      this.z = cam.z;
      this.at = this.slot = this.count = 0;
      this.costs.fill(0);
    } else if (this.at === n) return;

    // Bound empty slots too, as a chunk can hold many kinds with one instance each.
    let left = SLOT_LIMIT;
    for (; this.at < n; this.at++) {
      const b = this.held[this.at]!, box = b.cellBox;
      for (; this.slot < b.cellReach.length; this.slot++) {
        if (--left < 0 || this.scanned === CELL_LIMIT) return;
        const s = this.slot, q = Math.floor(s / b.cells), i = s + q;
        const count = b.cellFirst[i + 1]! - b.cellFirst[i]!;
        if (!count) continue;
        this.scanned++;
        const k = 6 * s;
        const dx = Math.max(0, box[k]! - this.x, this.x - box[k + 3]!);
        const dy = Math.max(0, box[k + 1]! - this.y, this.y - box[k + 4]!);
        const dz = Math.max(0, box[k + 2]! - this.z, this.z - box[k + 5]!);
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (distance >= radius) continue;
        const mesh = b.ranges[3 * q]!, tris = assets.table.tris[mesh]!, errors = assets.table.error[mesh]!;
        const angle = Math.atan2(box[k + 2]! + box[k + 5]! - 2 * this.z, box[k]! + box[k + 3]! - 2 * this.x);
        const sector = Math.floor(angle / SECTOR) & 7;
        let seen = Math.max(0, distance - DRIFT) / b.cellReach[s]!;
        for (let j = sector; j < 24; j += 8) {
          this.costs[j]! += count * tris[assets.choose(errors, seen, -1)]!;
          seen *= 0.5;
        }
        this.count++;
      }
      this.slot = 0;
    }
    this.base = heaviest(this.costs, 0, width);
    this.double = heaviest(this.costs, 8, width);
    this.full = heaviest(this.costs, 16, width);
    this.cells = this.count;
    this.lastX = this.x;
    this.lastY = this.y;
    this.lastZ = this.z;
    this.refused = 0;
    this.ready = true;
  }
}
