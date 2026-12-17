import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nearestColour, REGION_BASE } from "../../../../../shared/pack/palette.ts";
import { readAccessor, readGltf } from "../../../../../tools/pack/gltf.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

const srgb = (x: number) => 255 * (x <= .0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - .055);

export function distanceLods(names: readonly string[], palette: Uint8Array): SourceLod[] {
  const weights: Record<string, string>[] = JSON.parse(readFileSync(join(import.meta.dir, "distance.json"), "utf8"));
  return weights.map((points, i) => {
    const glb = readGltf(join(import.meta.dir, "body_LOD" + (i + 4) + ".glb"));
    const p = glb.json.meshes![0]!.primitives[0]!;
    const positions = Float32Array.from(readAccessor(glb, p.attributes.POSITION!).data);
    const rgb = readAccessor(glb, p.attributes.COLOR_0!);
    const colors = new Uint8Array(rgb.count), bones = new Uint8Array(rgb.count);
    for (let v = 0; v < rgb.count; v++) {
      const key = positions.subarray(v * 3, v * 3 + 3).map(c => Math.round(c * 100000)).join();
      const name = points[key], bone = name === undefined ? -1 : names.indexOf(name);
      if (bone < 0) throw new Error(glb.path + ": no skin for vertex " + v);
      bones[v] = bone;
      const k = v * rgb.size;
      colors[v] = name === "lure" ? REGION_BASE + 4 :
        nearestColour(palette, srgb(rgb.data[k]!), srgb(rgb.data[k + 1]!), srgb(rgb.data[k + 2]!));
    }
    return { positions, indices: Uint32Array.from(readAccessor(glb, p.indices!).data), colors, bones };
  });
}
