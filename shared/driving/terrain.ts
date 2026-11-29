import { groundUnder, type CollisionWorld } from "../world/collide.ts";
import { castWorld, HIT_STRUCTURE, HIT_TERRAIN, rayHit } from "../world/ray.ts";
import { vehicleSurfaceAt } from "../world/vehicle-surface.ts";
import type { DrivingWorld } from "./world.ts";

type RoadTerrain = Pick<DrivingWorld, "sizeX" | "sizeZ" | "ground" | "surface" | "water" | "blocked">;
type Fits = (x: number, y: number, z: number, radius: number, height: number) => boolean;

/** Wheel rays read the supporting road piece. Collision probes use the obstacles available to this driver. */
export function roadTerrain(world: CollisionWorld, fits: Fits): RoadTerrain {
  const { hf, structs } = world;
  const support = { hf, structs };
  const inside = (x: number, z: number) => x >= 0 && z >= 0 && x < hf.sizeX && z < hf.sizeZ;
  return {
    sizeX: hf.sizeX,
    sizeZ: hf.sizeZ,
    ground: (x, z) => inside(x, z) ? hf.groundClassAt(x, z) : -1,
    water: (x, z) => inside(x, z) ? hf.waterAt(x, z) - hf.heightAt(x, z) : 0,
    blocked: (x, z, r = 0.35) => x < 1 || z < 1 || x >= hf.sizeX - 1 || z >= hf.sizeZ - 1 || !fits(x, groundUnder(hf, x, z, r) + 0.3, z, r, 1.5),
    surface: (x, z) => {
      if (!inside(x, z)) return vehicleSurfaceAt(world, HIT_TERRAIN, 0);
      const hit = castWorld(support, x, hf.heightAt(x, z) + 1, z, 0, -1, 0, 2, true);
      const kind = structs.chunks[Math.floor(rayHit.ref / 65536)]?.kind[rayHit.ref & 65535] ?? 0;
      const road = hit === HIT_STRUCTURE && structs.parts.vehicleSurface?.[kind];
      return vehicleSurfaceAt(world, road ? hit : HIT_TERRAIN, rayHit.ref, x, z);
    },
  };
}
