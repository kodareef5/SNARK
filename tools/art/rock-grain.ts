// Rocks keep their sculpt and broad colour. Two linear masks mix the shared detail tiles over it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { paintedGrainMaterial, ROCK_GRAIN_MESH } from "../../content/rock-grain.ts";
import type { PackHeader, PackMaterial, PackTexture } from "../../shared/pack/pack.ts";
import type { TextureSource } from "../pack/encode.ts";
import { packedMips, readPicture, type Picture } from "../pack/image.ts";
import type { SourceMesh } from "../pack/write.ts";

const PAINT = [
  [4, "ore/stone", 0.02], [5, "ore/fresh", 0.02], [6, "ore/vein", 0.02],
  [9, "rubble/coral", 0.03], [10, "rubble/block", 0.03],
] as const;

/** Ore keeps its authored colour and metal maps so its thin seams survive at arm's length. */
export function rockTextureTops(name: string): Partial<Record<"base" | "normal" | "mro", number>> {
  return name.startsWith("metal_rock_") ? { normal: 1024 } : { base: 1024, normal: 512, mro: 256 };
}

/** The old release's surface indices still point at the same textures after adding the masks. */
export function rockGrainHeader(header: PackHeader): void {
  const textures = header.textures!;
  for (const m of header.materials ?? []) {
    if (!m.id.startsWith("core:rocks/")) continue;
    const name = m.id.slice("core:rocks/".length);
    const tops = rockTextureTops(name);
    for (const role of ["base", "normal", "mro"] as const) {
      const top = tops[role];
      if (top !== undefined && m[role] >= 0) textures[m[role]]!.top = Math.min(textures[m[role]]!.top, top);
    }
    for (const role of (name.startsWith("rubble_") ? ["mask", "mask2"] : ["mask"]) as ("mask" | "mask2")[]) {
      if (m[role] >= 0) continue;
      m[role] = textures.length;
      textures.push({ id: `${m.id}/${role}`, role, top: 256 });
    }
  }
}

/** The five pictures share a mesh page. Their triangles are never placed in the world. */
export function rockGrainMesh(): SourceMesh {
  const textures = PAINT.map(([k]): PackTexture => ({ id: paintedGrainMaterial(k) + "/mask", role: "mask", top: 1024 }));
  const materials = PAINT.map(([k], i): PackMaterial => ({
    id: paintedGrainMaterial(k), mask: i, mask2: -1, normal: -1, mro: -1, base: -1, tint: [1, 1, 1],
    flags: 0, cutoff: 0, span: 1.5, emissive: 0, grey: 1,
  }));
  const lods = [[0, 1, 2], [3, 4]].map((sections, level) => ({
    positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 0, 1]), colors: new Uint8Array(3),
    indices: Uint32Array.from(sections.flatMap(() => [0, 2, 1])), sections: Uint8Array.from(sections),
    uvs: Float32Array.from([0, 0, 1, 0, 0, 1]), normals: Float32Array.from([0, 1, 0, 0, 1, 0, 0, 1, 0]),
    error: level,
  }));
  return { id: ROCK_GRAIN_MESH, flat: lods.length, materials, textures, lods };
}

/** A wrapping box blur transposes the image so both axes read consecutive pixels. */
function blurAcross(src: Float32Array, dest: Float32Array, side: number, radius: number): void {
  const width = radius * 2 + 1, wrap = side - 1;
  for (let y = 0; y < side; y++) {
    const row = y * side;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += src[row + (k & wrap)]!;
    for (let x = 0; x < side; x++) {
      dest[x * side + y] = sum / width;
      sum += src[row + ((x + radius + 1) & wrap)]! - src[row + ((x - radius) & wrap)]!;
    }
  }
}

/** Three box blurs give the broad light or height already present on the rock at a two-centimetre scale. */
function broad(src: Float32Array, side: number): Float32Array {
  const result = src.slice(), temp = new Float32Array(src.length);
  const radius = Math.max(1, Math.round((side * 0.02) / 1.5 - 0.5));
  for (let i = 0; i < 3; i++) {
    blurAcross(result, temp, side, radius);
    blurAcross(temp, result, side, radius);
  }
  return result;
}

/** The ore and rubble use their painted light and slope. Veins take their colour from the rock's base map. */
export function paintedRockGrain(height: Picture, colour: Picture | undefined, distance: number, top = 1024): Picture {
  const side = height.width, scale = side / top;
  if (height.height !== side || (side & (side - 1)) || !Number.isInteger(scale) || scale < 1
    || (colour && (colour.width !== side || colour.height !== side || colour.channels < 3))) throw new Error("rock grain needs square, matching source maps");
  const n = side * side, h = new Float32Array(n), light = new Float32Array(n);
  const peak = height.depth === 16 ? 65535 : 255;
  const linear = (v: number): number => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const rgbMax = colour?.depth === 16 ? 65535 : 255;
  const rgb = colour && Float32Array.from({ length: rgbMax + 1 }, (_, i) => linear(i / rgbMax));
  for (let i = 0; i < n; i++) {
    h[i] = height.data[i * height.channels]! / peak;
    if (colour && rgb) {
      const j = i * colour.channels;
      light[i] = 0.2126 * rgb[colour.data[j]!]! + 0.7152 * rgb[colour.data[j + 1]!]! + 0.0722 * rgb[colour.data[j + 2]!]!;
    }
  }
  const smoothHeight = broad(h, side), smoothLight = colour && broad(light, side);
  const relief = new Float32Array(top * top), ratio = new Float32Array(top * top);
  const area = scale * scale;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const i = y * side + x, tile = Math.floor(y / scale) * top + Math.floor(x / scale);
    relief[tile]! += (h[i]! - smoothHeight[i]!) / area;
    ratio[tile]! += (smoothLight ? Math.min(2, light[i]! / Math.max(0.001, smoothLight[i]!)) : 1) / area;
  }
  const data = new Uint8Array(top * top * 4), slope = distance * top / (2 * 1.5), wrap = top - 1;
  for (let y = 0; y < top; y++) for (let x = 0; x < top; x++) {
    const i = y * top + x;
    const dx = (relief[y * top + ((x + 1) & wrap)]! - relief[y * top + ((x - 1) & wrap)]!) * slope;
    const dy = (relief[((y + 1) & wrap) * top + x]! - relief[((y - 1) & wrap) * top + x]!) * slope;
    const z = 1 / Math.sqrt(1 + dx * dx + dy * dy);
    data[i * 4] = Math.round(255 * Math.sqrt(ratio[i]! / 2));
    data[i * 4 + 1] = Math.round(127.5 * (1 - dx * z));
    data[i * 4 + 2] = Math.round(127.5 * (1 + dy * z));
    data[i * 4 + 3] = 255;
  }
  return { width: top, height: top, channels: 4, depth: 8, data };
}

/** The bootstrapped art release holds the paint. The independent blend masks live beside its authored rock meshes. */
export function rockGrainSources(dir: string, header: PackHeader): TextureSource[] {
  const inputs = (id: string, files: string[]): string => {
    const hash = createHash("sha256").update("rock-grain-v1").update(id);
    for (const file of files) hash.update(readFileSync(file));
    return hash.digest("hex");
  };
  const out: TextureSource[] = [];
  for (const t of header.textures ?? []) {
    if (t.role !== "mask" && t.role !== "mask2") continue;
    const name = t.id.split("/")[1]!;
    const file = join(dir, "grain", `${name}_w${t.role === "mask" ? 0 : 1}.png`);
    out.push({ ...t, key: () => inputs(t.id, [file]), mips: () => packedMips(readPicture(file)) });
  }
  for (const [layer, name, distance] of PAINT) {
    const path = join(dir, "tex", name), height = path + "_height.png", base = path + "_base.png";
    const files = layer === 6 ? [height] : [height, base], id = paintedGrainMaterial(layer) + "/mask";
    out.push({ id, role: "mask", top: 1024, key: () => inputs(id, files),
      mips: () => packedMips(paintedRockGrain(readPicture(height), layer === 6 ? undefined : readPicture(base), distance)),
    });
  }
  return out;
}
