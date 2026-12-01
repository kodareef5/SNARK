// The last three levels keep the crest, bill and each moving joint on their original bones.
import { nearestColour, REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";
import levels from "./distance.json";

export function distanceLods(names: readonly string[], palette: Uint8Array): SourceLod[] {
  const fixed = [[51,55,63],[112,125,138],[143,86,55],[48,53,65],[173,177,177],[130,140,151],
    [42,43,46],[139,135,133],[53,59,64],[164,171,170],[45,48,52],[154,164,172]];
  const swatches = [0,1,2,3].map(region => REGION_BASE + region)
    .concat(fixed.map(([r,g,b]) => nearestColour(palette, r!, g!, b!)), REGION_BASE + 4);
  return levels.map(level => {
    const positions: number[] = [], bones: number[] = [], colors: number[] = [], indices: number[] = [];
    const map = new Map<number, number>();
    for (const [a,b,c,tile] of level.faces) {
      for (const vertex of [a!,b!,c!]) {
        const key = vertex * swatches.length + tile!;
        let index = map.get(key);
        if (index === undefined) {
          const [x,y,z,bone] = level.vertices[vertex]! as [number,number,number,string];
          const joint = names.indexOf(bone);
          if (joint < 0) throw new Error("The Tek Parasaur needs joint " + bone);
          index = bones.length;
          map.set(key, index);
          positions.push(x,y,z);
          colors.push(swatches[tile!]!);
          bones.push(joint);
        }
        indices.push(index);
      }
    }
    return { positions: Float32Array.from(positions), bones: Uint8Array.from(bones),
      colors: Uint8Array.from(colors), indices: Uint32Array.from(indices) };
  });
}
