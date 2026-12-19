import { CHUNK_SIZE } from "../shared/coords.ts";
import { preferredStart, type StartSpot } from "../shared/start-spots.ts";
import type { ServerWorld } from "./world.ts";

const entries = new WeakMap<ServerWorld, { points: StartSpot[]; preferred: number }>();
const NEAR = 128;

/** A map hint only. Look for native wood on this bank, independent of player activity and what is loaded. */
function nearTrees(world: ServerWorld, x: number, z: number): boolean | undefined {
  const { nodeField, reg, hf, dims } = world;
  if (!nodeField) return;
  if (hf.waterTop(x, hf.heightAt(x, z), z) > hf.heightAt(x, z)) return false;
  const { source } = nodeField, spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  const lo = (v: number) => Math.max(0, Math.floor((v - NEAR) / CHUNK_SIZE));
  const hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + NEAR) / CHUNK_SIZE));
  for (let cz = lo(z); cz <= hi(z, dims.chunksZ); cz++) for (let cx = lo(x); cx <= hi(x, dims.chunksX); cx++) {
    for (let i = 0; i < source.perChunk; i++) {
      source.at(cz * dims.chunksX + cx, i, spot);
      const def = reg.defs[spot.kind];
      if (def?.type !== "node" || def.material !== "wood" || !def.yields.some(y => y.item === "core:wood" && y.max)) continue;
      const d = Math.hypot(spot.x - x, spot.z - z);
      if (d > NEAR || hf.waterTop(spot.x, spot.y, spot.z) > spot.y) continue;
      let shallow = true;
      for (let m = 2; m < d; m += 2) {
        const u = x + (spot.x - x) * m / d, v = z + (spot.z - z) * m / d, y = hf.heightAt(u, v);
        if (hf.waterTop(u, y, v) > y + .7) { shallow = false; break; }
      }
      if (shallow) return true;
    }
  }
  return false;
}

export function startSpots(world: ServerWorld) {
  let value = entries.get(world);
  if (!value) {
    const points = world.spawns.map(({ name, x, z }) => ({ name, x, z, woodNearby: nearTrees(world, x, z) }));
    entries.set(world, value = { points, preferred: preferredStart(points) });
  }
  return value;
}

/** Where a first arrival with no chosen marker starts: the preferred public start where the map has several, else the spawn. */
export function firstStart(world: ServerWorld): ServerWorld["spawn"] {
  return (world.spawns.length > 1 ? world.spawns[startSpots(world).preferred] : undefined) ?? world.spawn;
}
