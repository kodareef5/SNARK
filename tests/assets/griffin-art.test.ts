// The griffin's skin as packed: its levels against their budgets, the one atlas they share, its dye regions and layers.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GRIFFIN_SIZE } from "../../content/creatures/griffin.ts";
import { fastBlocks } from "../../shared/pack/fastblocks.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { measureSurface } from "../../tools/art/check.ts";
import type { CreatureAsset } from "../../tools/art/spec.ts";
import { decodeBc5 } from "../../tools/pack/bc.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { unpackMeshes, type SourceLod } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const built = await fromArt(async () => {
  const asset = (await findAssets()).find((a) => a.id === "core:griffin")!;
  const pack = parsePack(await Bun.file(asset.file).bytes());
  return { asset, spec: asset.spec as CreatureAsset, pack, body: unpackMeshes(pack).find((m) => m.id === "core:griffin")! };
});

/** A vertex's point and texture coordinate as text, rounded past the pack's storage steps. */
const corner = (lod: SourceLod, v: number): string =>
  [0, 1, 2].map((k) => Math.round(lod.positions[v * 3 + k]! * 2e3)).join() + ";" + [0, 1].map((k) => Math.round(lod.uvs![v * 2 + k]! * 2e4)).join();

/** The islands of a level's texture layout: its vertices are split along every seam, so an island is what shares vertices. */
function islands(lod: SourceLod): number {
  const parent = Int32Array.from({ length: lod.positions.length / 3 }, (_, i) => i);
  const find = (v: number): number => {
    while (parent[v] !== v) v = parent[v] = parent[parent[v]!]!;
    return v;
  };
  for (let t = 0; t < lod.indices.length; t += 3) {
    parent[find(lod.indices[t + 1]!)] = find(lod.indices[t]!);
    parent[find(lod.indices[t + 2]!)] = find(lod.indices[t]!);
  }
  return new Set(Array.from(lod.indices, find)).size;
}

/** The share of the picture a level's triangles cover. */
function cover(lod: SourceLod): number {
  let sum = 0;
  for (let t = 0; t < lod.indices.length; t += 3) {
    const [a, b, c] = [lod.indices[t]! * 2, lod.indices[t + 1]! * 2, lod.indices[t + 2]! * 2];
    sum += Math.abs((lod.uvs![b]! - lod.uvs![a]!) * (lod.uvs![c + 1]! - lod.uvs![a + 1]!) - (lod.uvs![c]! - lod.uvs![a]!) * (lod.uvs![b + 1]! - lod.uvs![a + 1]!)) / 2;
  }
  return sum;
}

test("the griffin's levels keep to their budgets, two with the atlas and three flat", () => {
  const { body, spec } = built;
  const budgets = spec.budgets.triangles;
  expect(body.lods.length).toBe(budgets.length);
  expect(body.flat).toBe(spec.flat!);
  body.lods.forEach((lod, level) => {
    const triangles = lod.indices.length / 3;
    expect(triangles).toBeLessThanOrEqual(budgets[level]!);
    // The reducer reaches each budget: no seam stops it far short.
    expect(triangles).toBeGreaterThan(0.9 * budgets[level]!);
    expect(lod.uvs === undefined).toBe(level >= body.flat!);
    if (level < body.flat!) expect(new Set(lod.sections ?? [0]).size).toBe(1);
  });
  expect(body.materials!.map((m) => m.id)).toEqual(["core:griffin/griffin"]);
});

test("the second level draws with the finest level's texture coordinates", () => {
  const [fine, second] = built.body.lods as [SourceLod, SourceLod];
  const had = new Set(Array.from({ length: fine.positions.length / 3 }, (_, v) => corner(fine, v)));
  let strangers = 0;
  for (let v = 0; v < second.positions.length / 3; v++) if (!had.has(corner(second, v))) strangers++;
  expect(strangers).toBe(0);
});

test("the close level fits one mesh and splits few points along its seams", () => {
  const lod = built.body.lods[0]!;
  const vertices = lod.positions.length / 3;
  const points = new Set(Array.from({ length: vertices }, (_, v) => corner(lod, v).split(";")[0])).size;
  expect(vertices).toBeLessThan(65535);
  expect(vertices / points).toBeLessThan(1.45);
});

test("the atlas has few islands and they cover over half of it", () => {
  const lod = built.body.lods[0]!;
  expect(islands(lod)).toBeLessThan(700);
  expect(cover(lod)).toBeGreaterThan(0.55);
});

test("every level's surface is closed and faces outward", () => {
  for (const [level, lod] of built.body.lods.entries()) {
    expect([level, measureSurface(lod).holes, measureSurface(lod).insideOut]).toEqual([level, 0, 0]);
  }
});

test("the textures are a 2048 base and normal, 1024 packed map and masks and a 512 layer", () => {
  const tops = Object.fromEntries(built.pack.header.textures!.filter((t) => t.id.startsWith("core:griffin/")).map((t) => [t.role, t.top]));
  expect(tops).toEqual({ base: 2048, normal: 2048, mro: 1024, mask: 1024, mask2: 1024, layer: 512 });
  expect(built.spec.budgets.texture!.top).toBe(2048);
});

// Places on the skin of a griffin 0.8 of the kit, read off the bake: x to its left, y up, z ahead. The test brings each
// to the size built. A region of -1 takes no dye.
const PROBED_AT = 0.8;
const PROBES: { patch: string; point: number[]; region: number }[] = [
  { patch: "breast feathers", point: [0.629, 2.453, 0.299], region: 0 },
  { patch: "wing coverts", point: [1.933, 3.399, -0.009], region: 1 },
  { patch: "flight feather", point: [3.411, 5.010, 0.173], region: 2 },
  { patch: "haunch", point: [0.450, 1.634, -1.438], region: 3 },
  { patch: "beak", point: [-0.175, 3.899, 1.426], region: 4 },
  { patch: "foretalon scales", point: [0.692, 0.384, 0.940], region: 4 },
  { patch: "tail tuft", point: [-0.703, 1.137, -3.125], region: 5 },
  { patch: "eye", point: [0.098, 4.021, 1.064], region: -1 },
];

test("six dye regions are named and each mask holds its own patch", () => {
  const { spec, body, asset } = built;
  expect(spec.regions.map((r) => r.name)).toEqual(["Pale plumage", "Rust plumage", "Flight feathers", "Hide", "Beak and talons", "Tail tuft"]);
  const first = readPicture(join(asset.dir, "tex/griffin_mask.png"));
  const second = readPicture(join(asset.dir, "tex/griffin_mask2.png"));
  const lod = body.lods[0]!;
  const size = GRIFFIN_SIZE / PROBED_AT;
  for (const { patch, point: probed, region } of PROBES) {
    const point = probed.map((c) => c * size);
    let nearest = Infinity, at = 0;
    for (let v = 0; v < lod.positions.length; v += 3) {
      const d = (lod.positions[v]! - point[0]!) ** 2 + (lod.positions[v + 1]! - point[1]!) ** 2 + (lod.positions[v + 2]! - point[2]!) ** 2;
      if (d < nearest) [nearest, at] = [d, v / 3];
    }
    expect(nearest, patch).toBeLessThan((0.04 * size) ** 2);
    const [u, w] = [lod.uvs![at * 2]!, lod.uvs![at * 2 + 1]!];
    const weights = [first, second].flatMap((map) => {
      const texel = (Math.min(map.height - 1, Math.floor(w * map.height)) * map.width + Math.min(map.width - 1, Math.floor(u * map.width))) * map.channels;
      return [...map.data.slice(texel, texel + 3)];
    });
    const sum = weights.reduce((a, b) => a + b, 0);
    expect(sum, patch).toBeLessThanOrEqual(255);
    if (region < 0) expect(sum, patch).toBeLessThan(16);
    else expect(weights[region], patch).toBeGreaterThan(sum * 0.6);
  }
});

test("the material carries the hurt and decay layer", () => {
  expect(built.body.materials![0]!.layer).toBeDefined();
});

test("the art archive list carries the pack, the close mesh, the maps and the normal's steps", () => {
  const folder = "assets/source/core/creatures/griffin/";
  // Its sound takes ride in the same archive: tests/sound/griffin-sound.test.ts holds those.
  const listed = readFileSync(new URL("../../distribution/source-files.txt", import.meta.url), "utf8").trimEnd().split("\n")
    .filter((line) => line.startsWith(folder) && !line.startsWith(`${folder}sound/`)).map((line) => line.slice(folder.length));
  const maps = ["base", "decay", "hurt", "mask", "mask2", "normal", "packed"].map((m) => `tex/griffin_${m}.png`);
  const steps = Array.from({ length: 12 }, (_, level) => `tex/normal/${2 ** level}.png`);
  expect(listed.sort()).toEqual(["CREDIT.txt", "griffin.snpk", "low0.npz", "source.glb", ...maps, ...steps].sort());
});

test("the 256 normal step stays within the picture gate after the player's BC5", () => {
  const step = readPicture(join(built.asset.dir, "tex/normal/256.png"));
  const rgba = new Uint8Array(256 * 256 * 4).fill(255);
  for (let i = 0; i < 256 * 256; i++) for (let c = 0; c < 3; c++) rgba[i * 4 + c] = step.data[i * step.channels + c]!;
  const got = decodeBc5(fastBlocks(rgba, 256, 256, "bc5"), 256, 256);
  let sum = 0, over = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const [x, y, u, v] = [rgba[i]! / 127.5 - 1, rgba[i + 1]! / 127.5 - 1, got[i]! / 127.5 - 1, got[i + 1]! / 127.5 - 1];
    const [z, w] = [Math.sqrt(Math.max(0, 1 - x * x - y * y)), Math.sqrt(Math.max(0, 1 - u * u - v * v))];
    const angle = Math.acos(Math.min(1, (x * u + y * v + z * w) / (Math.hypot(x, y, z) * Math.hypot(u, v, w)))) * 180 / Math.PI;
    sum += angle;
    if (angle > 5) over++;
  }
  // The gate of tools/pack/pictures.ts: 1.5 degrees on average, and at most 1% of texels over 5.
  expect(sum / (256 * 256)).toBeLessThanOrEqual(1.5);
  expect(over / (256 * 256)).toBeLessThanOrEqual(0.01);
});
