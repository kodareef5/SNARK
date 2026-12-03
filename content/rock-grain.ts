/** The shared grain pictures live on one paged mesh. Limestone makes all its grain locally. */
export const ROCK_GRAIN_MESH = "core:rock_grain";
export const PAINTED_GRAIN_LAYERS = [9, 10] as const;
export const paintedGrainMaterial = (layer: number): string => ROCK_GRAIN_MESH + "/" + layer;

/** Limestone (0) and rubble (2) add grain. The smallest depleted heap keeps all its authored maps. */
export function rockGrainKind(id: string): number {
  if (id.startsWith("core:rocks/rock_")) return 0;
  return id.startsWith("core:rocks/rubble_") && id !== "core:rocks/rubble_8_depleted" ? 2 : -1;
}
