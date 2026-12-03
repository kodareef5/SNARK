import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PAINTED_GRAIN_LAYERS, ROCK_GRAIN_MESH, paintedGrainMaterial } from "../../content/rock-grain.ts";
import { rockGrainMetres } from "../../content/rock-grain-span.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { paintedRockGrain, rockGrainHeader, rockGrainMesh, rockGrainSources } from "../../tools/art/rock-grain.ts";
import { namedTextures, rgbaOf } from "../../tools/snap/files.ts";
import { gameTextures } from "../../tools/art/materials.ts";
import { readPacks, SOURCE } from "../../tools/art/source.ts";
import { bootManifest, splitPack, writePages } from "../../tools/pack/split.ts";
import { buildPack } from "../../tools/pack/write.ts";
import { artTest } from "../fixtures/needs-art.ts";

test("painted grain turns down the height slope and keeps a flat tile neutral", () => {
  const side = 16;
  const height = { width: side, height: side, depth: 8 as const, channels: 1, data: new Uint8Array(side * side).fill(100) };
  const colour = { ...height, channels: 3, data: new Uint8Array(side * side * 3).fill(128) };
  const flat = paintedRockGrain(height, colour, 0.03, side);
  expect(Array.from(flat.data.slice(0, 4))).toEqual([180, 128, 128, 255]);
  height.data[0] = 240;
  const map = paintedRockGrain(height, colour, 0.03, side);
  expect(map.data[(side - 1) * 4 + 1]).toBeLessThan(128);
  expect(map.data[(side - 1) * side * 4 + 2]).toBeGreaterThan(128);
  expect(map.data[4 + 1]).toBeGreaterThan(128);
});

test("shared paint packs onto one page and stays outside the boot material table", () => {
  const { manifest, blobs } = splitPack(buildPack([rockGrainMesh()], defaultPalette()), "grain", { boot: () => false });
  const mesh = manifest.meshes[0]!;
  expect(mesh.id).toBe(ROCK_GRAIN_MESH);
  expect(mesh.page).toBe(0);
  expect(mesh.levels).toHaveLength(1);
  const used = mesh.levels.flatMap(l => l.sections!.filter((_, i) => i % 3 === 0));
  expect(used.map(i => manifest.materials![i]!.id).sort()).toEqual(PAINTED_GRAIN_LAYERS.map(paintedGrainMaterial).sort());
  expect(writePages(manifest, blobs).length).toBeGreaterThan(0);
  const boot = bootManifest(manifest) as { materials: unknown[] };
  expect(boot.materials.every(m => m === null)).toBe(true);
});

artTest("the release keeps its complete ore and depleted small rubble surfaces", async () => {
  const dir = join(SOURCE, "core/nodes/rocks");
  const pack = parsePack(await Bun.file(join(dir, "rocks.snpk")).bytes());
  const ore = pack.header.materials!.find(m => m.id === "core:rocks/metal_rock_1")!;
  const small = pack.header.materials!.find(m => m.id === "core:rocks/rubble_8_depleted")!;
  const rubble = pack.header.materials!.find(m => m.id === "core:rocks/rubble_2_depleted")!;
  const shipped = pack.header.textures!;
  const intact = (m: typeof ore) => [m.mask, m.mask2, shipped[m.base]!.top, shipped[m.normal]!.top, shipped[m.mro]!.top];
  const stock = [intact(ore), intact(small)];
  const geometry = JSON.stringify(pack.header.meshes);
  rockGrainHeader(pack.header);
  const named = shipped.length;
  rockGrainHeader(pack.header);
  expect(shipped.length).toBe(named);
  expect(JSON.stringify(pack.header.meshes)).toBe(geometry);
  expect([intact(ore), intact(small)]).toEqual(stock);
  expect([shipped[rubble.base]!.top, shipped[rubble.normal]!.top, shipped[rubble.mro]!.top]).toEqual([1024, 512, 256]);
  expect(shipped[rubble.mask2]!.id).toBe(rubble.id + "/mask2");
  expect(rockGrainMetres(rubble.id)).toBeCloseTo(3.534, 2);
  const weight = rockGrainSources(dir, pack.header).find(t => t.id === rubble.id + "/mask")!;
  const pixels = weight.mips().at(-1)!;
  expect(pixels.length).toBe(256 * 256 * 4);
  expect(pixels.some((_, i) => i % 4 === 0 && pixels[i]! + pixels[i + 1]! + pixels[i + 2]! > 255)).toBe(true);
  const meshes = readPacks(dir).meshes;
  expect(meshes.find(m => m.id === ROCK_GRAIN_MESH)?.materials?.length).toBe(PAINTED_GRAIN_LAYERS.length);
  expect(meshes.find(m => m.id === "core:metal_rock_1")?.materials?.[0]?.mask).toBe(-1);
});


artTest("a stock art install supplies grain and a source-only checkout omits it", async () => {
  const dir = join(SOURCE, "core/nodes/rocks"), root = mkdtempSync(join(tmpdir(), "rock-art-"));
  try {
    const installed = join(root, "core/nodes/rocks");
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, "asset.ts"), `export { default } from ${JSON.stringify(pathToFileURL(join(dir, "asset.ts")).href)};`);
    for (const name of ["rocks.snpk", "grain", "tex"]) symlinkSync(join(dir, name), join(installed, name));
    const sources = await gameTextures(root, null, new Set());
    const paint = sources.find(t => t.id === "core:rock_grain/9/mask");
    expect(paint?.top).toBe(1024);
    expect(paint?.key?.()).toHaveLength(64);
    expect(sources.find(t => t.id === "core:rocks/rock_1/base")?.top).toBe(1024);
    expect(sources.find(t => t.id === "core:rocks/rock_1/normal")?.top).toBe(512);
    expect(sources.find(t => t.id === "core:rocks/rock_1/mask")?.top).toBe(256);
    const review = await namedTextures(root);
    const masked = review.get("core:rocks/rock_1/mask")!;
    expect(rgbaOf(masked.material, masked.role, 128, null).pictures.at(-1)?.length).toBe(128 * 128 * 4);
    expect(review.get("core:rock_grain/9/mask")?.top).toBe(1024);
    rmSync(join(installed, "rocks.snpk"));
    expect(await gameTextures(root)).toEqual([]);
    expect(readPacks(root).meshes).toEqual([]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
