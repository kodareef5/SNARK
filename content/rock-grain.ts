/** The shared grain pictures live on one paged mesh. Limestone makes all its grain locally. */
export const ROCK_GRAIN_MESH = "core:rock_grain";
export const PAINTED_GRAIN_LAYERS = [4, 5, 6, 9, 10] as const;
export const paintedGrainMaterial = (layer: number): string => ROCK_GRAIN_MESH + "/" + layer;

/** 0 for limestone, 1 for ore, 2 for rubble, and -1 for other materials. */
export function rockGrainKind(id: string): number {
  if (id.startsWith("core:rocks/rock_")) return 0;
  if (id.startsWith("core:rocks/metal_rock_")) return 1;
  return id.startsWith("core:rocks/rubble_") ? 2 : -1;
}
