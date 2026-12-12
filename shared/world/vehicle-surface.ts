// Physical road properties travel with content and the normal replicated structure kind, never with a render color.
import type { VehicleSurface } from "../sim/vehicle.ts";
import type { CollisionWorld } from "./collide.ts";
import { HIT_STRUCTURE } from "./ray.ts";

export const OFFROAD: VehicleSurface = { id: "ground", grip: 5.5, rolling: .45, drag: .012 };
export const ASPHALT: VehicleSurface = { id: "asphalt", grip: 7, rolling: 0.15, drag: 0.009 };
export const PAVING: VehicleSurface = { id: "paving", grip: 6.5, rolling: 0.2, drag: 0.01 };
// Traction strips on the deployed carrier give tyres purchase on its 1:2 grade.
// Gravity costs about 8 m/s² along that slope, above ordinary asphalt grip.
export const DRIVE_TREAD: VehicleSurface = { id: "grayzer_tread", grip: 12, rolling: .12, drag: .006 };
export const GRAVEL: VehicleSurface = { id: "gravel", grip: 3.5, rolling: 0.5, drag: 0.018 };
export const SAND: VehicleSurface = { id: "sand", grip: 2.6, rolling: 0.9, drag: 0.03 };
export const MUD: VehicleSurface = { id: "mud", grip: 1.8, rolling: 1.1, drag: 0.035 };

/**
 * The ground's surfaces by the class a map gives each 4 m of its ground (MapData.ground; the build sets it from what it
 * made each sample, tools/mapworld/ground.ts): what a wheel meets where it stands on the terrain, not on a structure.
 * A class the table has no row for is ground.
 */
export const GROUND_CLASS = { GROUND: 0, ASPHALT: 1, PAVING: 2, GRAVEL: 3, SAND: 4, MUD: 5 } as const;
const GROUND_SURFACES: readonly VehicleSurface[] = [OFFROAD, ASPHALT, PAVING, GRAVEL, SAND, MUD];

type SurfaceNumbers = Readonly<Record<string, number>>;
interface GroundTuning { readonly surfaceGrip?: SurfaceNumbers; readonly surfaceRolling?: SurfaceNumbers; readonly surfaceDrag?: SurfaceNumbers }

/** The ground's surfaces as a server's settings tuned them, made once for each tuning, by its first table. */
const tuned = new WeakMap<object, readonly VehicleSurface[]>();

/** The ground's surfaces by class, as the content's parts tune them, if they do. Untuned, they are the constants above. */
function groundOf(parts: GroundTuning | undefined): readonly VehicleSurface[] {
  const grip = parts?.surfaceGrip, rolling = parts?.surfaceRolling, drag = parts?.surfaceDrag;
  const key = grip ?? rolling ?? drag;
  if (!key) return GROUND_SURFACES;
  let made = tuned.get(key);
  if (!made) {
    made = GROUND_SURFACES.map((s) => {
      const g = grip?.[s.id] ?? s.grip, r = rolling?.[s.id] ?? s.rolling, d = drag?.[s.id] ?? s.drag;
      return g === s.grip && r === s.rolling && d === s.drag ? s : Object.freeze({ ...s, grip: g, rolling: r, drag: d });
    });
    tuned.set(key, made);
  }
  return made;
}

export function validVehicleSurface(value: unknown): value is VehicleSurface {
  if (!value || typeof value !== "object") return false;
  const s = value as VehicleSurface;
  return typeof s.id === "string" && s.id.length > 0 && s.id.length <= 96 &&
    Number.isFinite(s.grip) && s.grip > 0 && s.grip <= 30 &&
    Number.isFinite(s.rolling) && s.rolling >= 0 && s.rolling <= 10 &&
    Number.isFinite(s.drag) && s.drag >= 0 && s.drag <= 1;
}

/** Called for the actual supporting face; a road overhead or beside the wheel supplies no bonus. */
export function vehicleSurfaceAt(world: CollisionWorld, hit: number, ref: number, x = NaN, z = NaN): VehicleSurface {
  // A world of ground alone, as a map's own tools make, has no structures and so no tuning.
  const ground = groundOf((world.structs as CollisionWorld["structs"] | undefined)?.parts);
  if (hit !== HIT_STRUCTURE) return Number.isNaN(x) ? ground[0]! : ground[world.hf.groundClassAt(x, z)] ?? ground[0]!;
  const chunk = world.structs.chunks[Math.floor(ref / 65536)], slot = ref & 65535;
  const kind = chunk?.kind[slot] ?? 0;
  const frame = chunk?.fr?.[slot];
  if (frame && ((world.structs.frames.get(frame)?.mount ?? 0) & 1) && world.structs.forms?.def[kind]?.layer === "slab")
    return DRIVE_TREAD;
  return world.structs.parts.vehicleSurface?.[kind] ?? ground[0]!;
}
