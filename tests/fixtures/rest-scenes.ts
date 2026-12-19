// Places a limp body is dropped to see how it comes to rest: a slope of ground, a built floor, a ramp, a roof's ridge
// and a crack. The ragdoll tests and tools/bodies/settle.ts lay the same ones.

import { slopeKind } from "../../content/slopes.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";

export interface RestWorld {
  hf: Heightfield;
  structs: StructureStore;
}

/** Ground rising `slope` metres a metre toward +X, and a structure store for what is built on it. */
export function slopeWorld(reg: Registry, slope: number): RestWorld {
  const dims = { chunksX: 2, chunksZ: 2 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.setSample(i, j, i * TERRAIN_CELL * slope);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  return { hf, structs };
}

/** Flat ground with a crack one sample wide along Z at x = 64: two faces of 82 degrees meeting `deep` metres down. */
export function crackWorld(reg: Registry, deep = 15): RestWorld {
  const w = slopeWorld(reg, 0);
  for (let j = 10; j <= 54; j++) w.hf.setSample(32, j, -deep);
  return w;
}

/** The height a floor's pieces stand at. A body dropped on it starts at `top`. */
export const FLOOR_Y = 2.5;

/**
 * A square floor FLOOR_Y up about (60, 64), of pieces enough to hold a body `reach` metres long lying down: six
 * metres or more across.
 */
export function layFloor(w: RestWorld, reg: Registry, reach: number): { refs: number[]; top: number } {
  const ceiling = reg.index.get("core:ceiling_wood")!;
  const side = 2 * reg.halfX[ceiling]!;
  const n = Math.max(2, Math.ceil(reach / side));
  const at = (i: number): number => (i - (n - 1) / 2) * side;
  const refs = Array.from({ length: n * n }, (_, i) => w.structs.add(ceiling, 60 + at(i % n), FLOOR_Y, 64 + at(Math.floor(i / n)), 0, 0, 1));
  return { refs, top: FLOOR_Y + reg.halfY[ceiling]! };
}

/**
 * A ramp about (60, 64) rising a third toward +Z (18 degrees), its top 0.2 m over its middle line: as many pieces
 * side by side along X as a body `reach` long needs to lie across it, an odd number so that it falls on the middle
 * of a piece. `height` is the ramp's top at a place, -Infinity off it.
 */
export function layRamp(w: RestWorld, reg: Registry, reach: number): { refs: number[]; dropY: number; height(x: number, z: number): number } {
  const kind = reg.index.get(slopeKind("ramp"))!, wide = 2 * reg.halfX[kind]!;
  const n = 2 * Math.ceil(Math.max(0, reach - wide) / (2 * wide)) + 1;
  const refs = Array.from({ length: n }, (_, i) => w.structs.add(kind, 60 + (i - (n - 1) / 2) * wide, 1.5, 64, 0, 0, 1));
  const across = (n * wide) / 2;
  const height = (x: number, z: number) => Math.abs(x - 60) < across && Math.abs(z - 64) < 3 ? 1.7 + (z - 64) / 3 : -Infinity;
  // A tail longer than the ramp needs to clear its high edge when the body goes limp.
  const dropY = reach > 2 * reg.halfZ[kind]! ? 1.5 + reg.halfY[kind]! + 0.2 : height(60, 64.5);
  return { refs, height, dropY };
}

/** A pitched roof of 32 degrees about (90, 64), 2.75 m high at its ridge along X. `height` is its top at a place. */
export function layRoof(w: RestWorld, reg: Registry): { ref: number; height(x: number, z: number): number } {
  const ref = w.structs.add(reg.index.get(slopeKind("roof"))!, 90, 1.375, 64, 0, 0, 1);
  return { ref, height: (x, z) => (Math.abs(x - 90) < 4 && Math.abs(z - 64) < 4 ? 2.75 - (Math.abs(z - 64) * 2.5) / 4 : -Infinity) };
}
