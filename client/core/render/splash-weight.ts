// How a plunge is shared between its meshes and its particles (splash-meshes.ts, splashes.ts). It is apart from the
// meshes so the particles, which the first frame's script holds, do not bring the meshes' text with them: that comes
// after the first frame (splash-late.ts).

import type { Tier } from "../assets/tiers.ts";

/** The least size of a plunge or slap that throws up a crown, in metres; and the share of the particles' crown and column kept where meshes draw. */
export const MESH_LEAST = 0.35;
export const MESH_STEP = 0.35;

const smoothstep = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Whether a tier draws splashes as meshes: then its particles' crown and column step back (splashes.ts). */
export const meshesDraw = (tier: Tier): boolean => tier.lit && tier.splashMeshes > 0;

/**
 * How far from the eye, in sizes of the hit, a plunge is drawn by its particles alone, and past which its meshes are
 * whole: large on the screen a mesh's cup reads as made by a computer, and the particles read as water. A rex's are 8.5
 * and 14.5 m. Looked down on, a crown reads well nearer, so a steep look brings both in by as much as ABOVE.
 */
export const MESH_NEAR = 5, MESH_FAR = 8.5, ABOVE = 0.5;

/**
 * How much of a hit's crown and column the meshes draw on `tier`, 0 to 1, for a hit `size` across at (dx, dy, dz) from
 * the eye. The pass fades its meshes by it and the particles' crown and column step back by it (`meshParticles`).
 */
export function meshWeight(tier: Tier, size: number, dx: number, dy: number, dz: number): number {
  if (!meshesDraw(tier) || size < MESH_LEAST) return 0;
  const d = Math.hypot(dx, dy, dz);
  if (!(d < Infinity)) return 1;
  const near = size * (1 - ABOVE * smoothstep(0.3, 0.75, -dy / Math.max(d, 1e-3)));
  return smoothstep(MESH_NEAR * near, MESH_FAR * near, d);
}

/** The share of a plunge's particle crown and column kept where its meshes draw `weight` of it. */
export const meshParticles = (weight: number): number => 1 - (1 - MESH_STEP) * weight;
