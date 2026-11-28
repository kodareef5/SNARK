// Particle recipes and the late-loaded mesh pass share the handoff for small impacts.

import type { Tier } from "../assets/tiers.ts";

/** The impact radius where the sheet first appears and where it takes over. */
export const MESH_LEAST = 0.35;
const MESH_FULL = 0.5;

export const meshesDraw = (tier: Tier): boolean => tier.lit && tier.splashMeshes > 0;

export function meshWeight(tier: Tier, size: number): number {
  if (!meshesDraw(tier)) return 0;
  const t = Math.max(0, Math.min(1, (size - MESH_LEAST) / (MESH_FULL - MESH_LEAST)));
  return t * t * (3 - 2 * t);
}

/** Smaller hits keep more of the particle sheet as the mesh fades. */
export const meshParticles = (weight: number): number => 1 - weight;
