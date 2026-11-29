// The counts a builder and the preview ask about at the middle of a piece, in metres.

import type { LimitDetail } from "../net/placed.ts";
import { PLACED_CHUNK, PLACED_SLOTS, PLACED_SMALL } from "../net/protocol.ts";
import { MAX_SLOTS_PER_CHUNK, type Found, type StructureStore } from "./structures.ts";

/** The range limit counts 16 m squares up to six squares from the new piece's square. */
export const CLAIM_CELL = 16;
export const CAP_CELLS = 6;

export function chunkLimit(built: number, mapped: number, cap: number, out: LimitDetail): boolean {
  // Each map slot keeps its place even after the tree or building in it is gone.
  if (mapped + built >= MAX_SLOTS_PER_CHUNK) {
    [out.detail, out.a, out.b] = [PLACED_SLOTS, mapped + built, MAX_SLOTS_PER_CHUNK];
    return true;
  }
  if (cap > 0 && built >= cap) {
    [out.detail, out.a, out.b] = [PLACED_CHUNK, built, cap];
    return true;
  }
  return false;
}

export function smallLimit(structs: StructureStore, x: number, y: number, z: number, team: number, cap: number, radius: number, out: LimitDetail, found: Found, mappedAt?: (chunk: number) => number): boolean {
  if (cap <= 0 || radius <= 0) return false;
  const n = structs.query(x - radius, z - radius, x + radius, z + radius, found, y - radius, y + radius);
  const squared = radius * radius;
  let have = 0;
  for (let i = 0; i < n; i++) {
    const ref = found.refs[i]!;
    const chunk = Math.floor(ref / 65536);
    const slot = ref & 0xffff;
    const t = structs.chunks[chunk]!;
    if (slot < (mappedAt ? mappedAt(chunk) : t.mapped)) continue;
    if (t.owner[slot] !== 0 && t.owner[slot] !== team) continue;
    const dx = t.x[slot]! - x, dy = t.y[slot]! - y, dz = t.z[slot]! - z;
    if (dx * dx + dy * dy + dz * dz <= squared) have++;
  }
  if (have < cap) return false;
  [out.detail, out.a, out.b, out.radius] = [PLACED_SMALL, have, cap, radius];
  return true;
}
