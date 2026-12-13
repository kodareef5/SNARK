// What he knows of the land, as a veteran of the map would: where a body can wade in and drink.

import type { ServerWorld } from "../../world.ts";

export interface Spot {
  x: number;
  z: number;
}

/** Metres across a tile of the water map, and between its samples. */
const TILE = 128, STEP = 8;
/** Metres of water a body stands in to drink and to fill a skin: over the ankle, under the chest. */
const WADE_LEAST = 0.15, WADE_MOST = 0.7;
/** Tiles the search reads in one call. A further call goes on where this one stopped. */
const TILES_A_CALL = 96;

export class Land {
  private readonly world: ServerWorld;
  private readonly tiles = new Map<number, Float32Array>();
  private readonly across: number;

  constructor(world: ServerWorld) {
    this.world = world;
    this.across = Math.ceil(world.hf.sizeX / TILE);
  }

  /** Whether the map has open water at all. */
  get wet(): boolean {
    const hf = this.world.hf;
    return hf.seaLevel !== -Infinity || !!hf.water;
  }

  /** The wading spots of one tile, as x and z pairs: each lies beside dry ground, so a walker can reach it. */
  private tile(tx: number, tz: number): Float32Array {
    const key = tz * this.across + tx, known = this.tiles.get(key);
    if (known) return known;
    const hf = this.world.hf, out: number[] = [];
    const depth = (x: number, z: number): number => {
      if (x < 1 || z < 1 || x > hf.sizeX - 1 || z > hf.sizeZ - 1) return Infinity;
      const y = hf.heightAt(x, z);
      return hf.waterTop(x, y, z) - y;
    };
    for (let z = tz * TILE + STEP / 2; z < (tz + 1) * TILE; z += STEP) {
      for (let x = tx * TILE + STEP / 2; x < (tx + 1) * TILE; x += STEP) {
        const d = depth(x, z);
        if (d < WADE_LEAST || d > WADE_MOST) continue;
        if (depth(x - STEP, z) < 0 || depth(x + STEP, z) < 0 || depth(x, z - STEP) < 0 || depth(x, z + STEP) < 0) out.push(x, z);
      }
    }
    const spots = Float32Array.from(out);
    this.tiles.set(key, spots);
    return spots;
  }

  /**
   * The nearest wading water to (x, z) within `radius` metres that `skip` does not refuse. Null where there is none,
   * and undefined while the search still has tiles to read: ask again.
   */
  water(x: number, z: number, radius: number, skip?: (x: number, z: number) => boolean): Spot | null | undefined {
    if (!this.wet) return null;
    const hf = this.world.hf, cx = Math.floor(x / TILE), cz = Math.floor(z / TILE);
    const most = Math.ceil(radius / TILE), down = Math.ceil(hf.sizeZ / TILE);
    let best: Spot | null = null, bestD = radius * radius, fresh = 0;
    for (let ring = 0; ring <= most; ring++) {
      // A spot in this ring lies at least a ring less one tile away.
      if (best && ((ring - 1) * TILE) ** 2 > bestD) break;
      for (let dz = -ring; dz <= ring; dz++) {
        const tz = cz + dz;
        if (tz < 0 || tz >= down) continue;
        const edge = Math.abs(dz) === ring;
        for (let dx = -ring; dx <= ring; dx += edge ? 1 : 2 * ring || 1) {
          const tx = cx + dx;
          if (tx < 0 || tx >= this.across) continue;
          if (!this.tiles.has(tz * this.across + tx) && ++fresh > TILES_A_CALL) return undefined;
          const spots = this.tile(tx, tz);
          for (let i = 0; i < spots.length; i += 2) {
            const d = (spots[i]! - x) ** 2 + (spots[i + 1]! - z) ** 2;
            if (d < bestD && !skip?.(spots[i]!, spots[i + 1]!)) {
              best = { x: spots[i]!, z: spots[i + 1]! };
              bestD = d;
            }
          }
        }
      }
    }
    return best;
  }
}
