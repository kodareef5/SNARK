import type { CollisionWorld } from "../world/collide.ts";
import { castWorld, HIT_NONE } from "../world/ray.ts";
import type { Tops } from "../world/tops.ts";

/** A metre on either side of the two-metre cell centre spans the whole cell. */
export function opaqueRoadCell(w: CollisionWorld, tops: Tops, i: number, j: number, mx: number, mz: number, feet: number): boolean {
  return !tops.cellFree(i, j, feet, 1.5) || !!w.nodes && w.nodes.topIn(mx - 1, mz - 1, mx + 1, mz + 1) > feet;
}

/** A physical ray at window height checks a road user hidden by the obstacle raster. */
export function carHeightVisible(w: CollisionWorld, x: number, z: number, peer: {x: number; z: number}): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(peer.x) || !Number.isFinite(peer.z)) return false;
  const dx = peer.x - x, dz = peer.z - z;
  if (Math.hypot(dx, dz) > 90) return false;
  const from = w.hf.heightAt(x, z) + 1.3, to = w.hf.heightAt(peer.x, peer.z) + 1.3;
  if (!Number.isFinite(from + to)) return false;
  const dy = to - from, length = Math.hypot(dx, dy, dz);
  return length <= .05 || castWorld(w, x, from, z, dx / length, dy / length, dz / length, length - .05, true) === HIT_NONE;
}
