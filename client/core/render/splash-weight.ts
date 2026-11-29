// Particle recipes and the late-loaded mesh pass share the handoff for small impacts.

import type { Tier } from "../assets/tiers.ts";

/** The impact radius where the sheet first appears and where it takes over. */
export const MESH_LEAST = 0.35;
const MESH_FULL = 0.5;

export const meshesDraw = (tier: Tier): boolean => tier.lit && tier.splashMeshes > 0;

/** `least` is where the sheet first appears (the server's SplashMeshSize); it takes over the same span above it. */
export function meshWeight(tier: Tier, size: number, least = MESH_LEAST): number {
  if (!meshesDraw(tier)) return 0;
  const t = Math.max(0, Math.min(1, (size - least) / (MESH_FULL - MESH_LEAST)));
  return t * t * (3 - 2 * t);
}
