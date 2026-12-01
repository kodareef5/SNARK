// The two closed far hides keep their foot bones and the crest's own dye.
import { nearestColour, REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";
import levels from "./ref/distance.json";

export function distanceLods(names: readonly string[], palette: Uint8Array): SourceLod[] {
  const pigments = [REGION_BASE, REGION_BASE + 1, REGION_BASE + 2, REGION_BASE + 3,
    ...[[64, 59, 55], [98, 68, 64], [117, 82, 76], [137, 96, 88]].map(
      ([r, g, b]) => nearestColour(palette, r!, g!, b!))];
  return levels.map(level => {
    const positions: number[] = [], bones: number[] = [], colors: number[] = [], indices: number[] = [];
    const mapped = new Map<number, number>();
    for (const [a, b, c, pigment] of level.faces) {
      for (const source of [a!, b!, c!]) {
        const key = source * pigments.length + pigment!;
        let index = mapped.get(key);
        if (index === undefined) {
          const [x, y, z, bone] = level.vertices[source]! as [number, number, number, string];
          const joint = names.indexOf(bone);
          if (joint < 0) throw new Error(`The parasaur distance mesh needs ${bone}`);
          index = bones.length;
          mapped.set(key, index);
          positions.push(x, y, z);
          bones.push(joint);
          colors.push(pigments[pigment!]!);
        }
        indices.push(index);
      }
    }
    return { positions: Float32Array.from(positions), bones: Uint8Array.from(bones),
      colors: Uint8Array.from(colors), indices: Uint32Array.from(indices) };
  });
}
