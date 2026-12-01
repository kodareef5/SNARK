// Each part keeps the palette colour of its swatch on the tack atlas.
import { nearestColour } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";
import levels from "./ref/saddle-distance.json";

export function saddleDistance(names: readonly string[], palette: Uint8Array): SourceLod[] {
  const colors = [[107, 87, 63], [140, 93, 57], [89, 61, 43], [154, 133, 87]].map(
    rgb => nearestColour(palette, rgb[0]!, rgb[1]!, rgb[2]!));
  const joints = ["pelvis", "chest"].map(name => names.indexOf(name));
  if (joints.includes(-1)) throw new Error("The Parasaur saddle needs its pelvis and chest");
  return levels.map(({ vertices, indices }) => ({
    positions: Float32Array.from(vertices.flatMap(v => v.slice(0, 3))),
    bones: Uint8Array.from(vertices, v => joints[v[3]!]!),
    colors: Uint8Array.from(vertices, v => colors[v[4]!]!),
    indices: Uint32Array.from(indices),
  }));
}
