// The two smallest closed skins retain the shark's nose, dorsal tip and both caudal lobes.
import type { SourceLod } from "../../../../../tools/pack/write.ts";
import levels from "./distance.json";

export function distanceLods(names: readonly string[]): SourceLod[] {
  return levels.map(level => ({
    positions: Float32Array.from(level.positions),
    indices: Uint32Array.from(level.indices),
    bones: Uint8Array.from(level.bones, name => names.indexOf(name)),
    colors: Uint8Array.from(level.colors),
  }));
}
