import type { MapZone } from "../shared/content/defs.ts";
import type { Heightfield } from "../shared/world/heightfield.ts";
import { seaHere } from "../shared/world/water.ts";

/** A square kilometre holds one hunter if a patch of open water reaches six metres. */
export function oceanRegions(hf: Heightfield, spawns: string): MapZone[] {
  const zones: MapZone[] = [];
  if (!Number.isFinite(hf.seaLevel)) return zones;
  for (let z = 0; z < hf.sizeZ; z += 1024) {
    for (let x = 0; x < hf.sizeX; x += 1024) {
      let deepest = 6;
      let centre: [number, number] | undefined;
      for (let pz = z + 64; pz < Math.min(z + 1024, hf.sizeZ); pz += 128) {
        for (let px = x + 64; px < Math.min(x + 1024, hf.sizeX); px += 128) {
          if (!seaHere(hf.water, px, pz)) continue;
          const depth = hf.seaLevel - hf.heightAt(px, pz);
          if (depth > deepest) {
            deepest = depth;
            centre = [px, pz];
          }
        }
      }
      if (centre) zones.push({ kind: "spawn", at: centre, radius: 50, count: 1, spawns });
    }
  }
  return zones;
}
