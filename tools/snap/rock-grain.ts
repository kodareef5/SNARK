// CPU material sampling for the close view of a resource node.
import { sample, type Texture } from "../../client/core/render/cpu-texture.ts";
import { ROCK_LAYERS, RockPaint, rockTileMetres } from "../../client/core/render/rock-grain.ts";
import { smoothstep } from "../../client/core/texgen/noise.ts";
import { rockGrainMetres } from "../../content/rock-grain-span.ts";
import type { PackMaterial } from "../../shared/pack/pack.ts";
import { generatedRockTile } from "./rock-tile.ts";

export interface RockLook {
  kind: number;
  layers: readonly number[];
  tiles: (Texture | undefined)[];
  scale: number[];
  lod: number[];
}

/** A partially loaded rock draws its broad maps until all masks and its family's paint have reached the card. */
export function rockLook(kind: number, material: PackMaterial, paint: RockPaint, textures: ReadonlyMap<number, Texture>): RockLook | undefined {
  if (kind < 0 || !textures.has(material.mask) || (kind === 2 && !textures.has(material.mask2))) return;
  const slots = paint.ready(kind, textures);
  if (!slots) return;
  const layers = ROCK_LAYERS[kind]!;
  const tiles = layers.map(layer => {
    if (layer >= 4 && layer <= 6) return textures.get(slots[layer - 4]!);
    if (layer === 9 || layer === 10) return textures.get(slots[layer - 9]!);
    return undefined;
  });
  const metres = rockGrainMetres(material.id), scale = layers.map(layer => metres / rockTileMetres(layer));
  return { kind, layers, tiles, scale, lod: scale.map(k => Math.log2(k)) };
}

const weights = new Float64Array(6), a = new Float64Array(4), b = new Float64Array(4);

function read(look: RockLook, layer: number, u: number, v: number, spread: number, out: Float64Array): void {
  const t = look.tiles[layer] ??= generatedRockTile(look.layers[layer]!);
  const k = look.scale[layer]!;
  sample(t, u * k, v * k, spread + look.lod[layer]!, out);
}

/** Match the GLSL overlay order, top-two blend, and signed slope added before the tangent frame is applied. */
export function rockGrain(look: RockLook, albedo: Float64Array, bump: Float64Array, metal: number, mask: Float64Array, mask2: Float64Array, u: number, v: number, spread: number, distance: number): void {
  const near = 1 - smoothstep(12, 20, distance);
  if (near === 0) return;
  weights[0] = 1;
  weights[1] = mask[0]!;
  weights[2] = mask[1]!;
  weights[3] = mask[2]!;
  weights[4] = mask2[0]!;
  weights[5] = mask2[1]!;
  let left = 1;
  for (let i = look.layers.length - 1; i >= 0; i--) {
    weights[i]! *= left;
    left -= weights[i]!;
  }
  let first = 0, second = 0, largest = 0, next = 0;
  for (let i = 0; i < look.layers.length; i++) {
    const w = weights[i]!;
    if (w > largest) {
      second = first;
      next = largest;
      first = i;
      largest = w;
    } else if (w > next) {
      second = i;
      next = w;
    }
  }
  read(look, first, u, v, spread, a);
  if (next > 0.06) {
    read(look, second, u, v, spread, b);
    for (let c = 0; c < 3; c++) a[c]! += (b[c]! - a[c]!) * (next / (largest + next));
  }
  const vein = look.kind === 1 ? smoothstep(0.08, 0.55, metal) : 1;
  const light = 1 + (2 * a[0]! * a[0]! - 1) * near * (0.75 + 0.25 * vein);
  const slope = near * (0.5 * 127 / 255) * (0.6 + 0.4 * vein);
  for (let i = 0; i < 3; i++) albedo[i]! *= light;
  bump[0]! += (2 * a[1]! - 1) * slope;
  bump[1]! += (2 * a[2]! - 1) * slope;
}
