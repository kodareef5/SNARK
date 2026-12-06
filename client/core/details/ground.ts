// Ground cues use each map's authored surface and fall back to its shore, slope and palette.

import type { Heightfield } from "../../../shared/world/heightfield.ts";
import { GROUND_CLASS } from "../../../shared/world/vehicle-surface.ts";
import { seaHere } from "../../../shared/world/water.ts";

/** The kinds, in the order of shared/pack/details.ts GROUNDS. */
export const GROUND_GRASS = 0;
export const GROUND_SAND = 1;
export const GROUND_STONE = 2;
export const GROUND_WATER = 3;
export const GROUND_BUILT = 4;

/** Palette colours a map paints paving with: the plaza and concrete. */
const PAVED = new Set([1, 2]);
/** Metres above the sea that are beach, where the sea is within SHORE metres. */
const BEACH = 1.5;
const SHORE = 12;
/** The cosine of the slope beyond which ground is bare rock: about 40 degrees. */
const ROCK_SLOPE = 0.77;
/** Dry soil, which grass ground gives as dust, and the dust of a wooden or stone floor. sRGB. */
const SOIL = [138, 115, 86] as const;
const FLOOR_DUST = [168, 159, 143] as const;

/** The kind of ground at (x, z) for a body whose feet are at height `y`. */
export function groundAt(hf: Heightfield, x: number, y: number, z: number): number {
  if (y < hf.waterTop(x, y, z) - 0.1) return GROUND_WATER;
  const h = hf.heightAt(x, z);
  if (y > h + 0.3) return GROUND_BUILT;
  const surface = hf.groundClassAt(x, z);
  if (surface === GROUND_CLASS.SAND) return GROUND_SAND;
  if (surface === GROUND_CLASS.MUD) return GROUND_GRASS;
  if (surface === GROUND_CLASS.ASPHALT || surface === GROUND_CLASS.PAVING || surface === GROUND_CLASS.GRAVEL) return GROUND_STONE;
  if (PAVED.has(tintAt(hf, x, z))) return GROUND_STONE;
  if (h < hf.seaLevel + BEACH && nearSea(hf, x, z)) return GROUND_SAND;
  return hf.slopeCosAt(x, z) < ROCK_SLOPE ? GROUND_STONE : GROUND_GRASS;
}

/** Whether the sea comes within SHORE metres of (x, z), looked for in eight ways. A lake's basin is not the sea. */
function nearSea(hf: Heightfield, x: number, z: number): boolean {
  for (let k = 0; k < 8; k++) {
    const sx = x + Math.cos(k * 0.785) * SHORE, sz = z + Math.sin(k * 0.785) * SHORE;
    if (hf.heightAt(sx, sz) < hf.seaLevel && seaHere(hf.water, sx, sz)) return true;
  }
  return false;
}

function tintAt(hf: Heightfield, x: number, z: number): number {
  const i = Math.max(0, Math.min(hf.nx - 1, Math.round(x / hf.cell)));
  const j = Math.max(0, Math.min(hf.nz - 1, Math.round(z / hf.cell)));
  return hf.tintOf(i, j);
}

/**
 * The sRGB colour of the dust thrown up from the ground at (x, z), into `out`: sand and stone lightened a little, grass
 * the colour of dry soil with a little of its green, a floor a pale dust. Water has none and leaves `out` as it was.
 */
export function dustColour(hf: Heightfield, palette: Uint8Array, kind: number, x: number, z: number, out: number[]): boolean {
  if (kind === GROUND_WATER) return false;
  const t = tintAt(hf, x, z) * 4;
  for (let k = 0; k < 3; k++) {
    if (kind === GROUND_BUILT) out[k] = FLOOR_DUST[k]!;
    else if (kind === GROUND_GRASS) out[k] = SOIL[k]! * 0.8 + palette[t + k]! * 0.2 + (255 - SOIL[k]!) * 0.2;
    else out[k] = palette[t + k]! + (255 - palette[t + k]!) * 0.12;
  }
  return true;
}
