// The greatsword built from the HY 3D scan: one mesh in the held frame, two textured levels and three flat.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { parsePack } from "../../shared/pack/pack.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { checkAsset } from "../../tools/art/check.ts";
import { unpackMeshes, type SourceLod } from "../../tools/pack/write.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const BUDGETS = [8000, 3000, 1000, 300, 80];
const built = await fromArt(async () => {
  const asset = (await findAssets()).find((a) => a.id === "core:greatsword")!;
  const pack = parsePack(await Bun.file(asset.file).bytes());
  return { asset, pack, sword: unpackMeshes(pack).find((m) => m.id === "core:greatsword")! };
});

/** Each vertex's point, rounded to a tenth of a millimetre, so the vertices split for texture seams count once. */
function uniquePoints(lod: SourceLod): number {
  const seen = new Set<string>();
  for (let v = 0; v < lod.positions.length; v += 3) seen.add([0, 1, 2].map((k) => Math.round(lod.positions[v + k]! * 1e4)).join());
  return seen.size;
}

test("the packed greatsword passes the art check", () => {
  expect(checkAsset(built.asset, built.pack, true).faults).toEqual([]);
});

test("the grip's middle is at the origin and the blade runs up +Z", () => {
  const lod = built.sword.lods[0]!;
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  const grip = [Infinity, -Infinity];
  let radius = 0;
  for (let v = 0; v < lod.positions.length; v += 3) {
    const [x, y, z] = [lod.positions[v]!, lod.positions[v + 1]!, lod.positions[v + 2]!];
    for (let k = 0; k < 3; k++) [low[k], high[k]] = [Math.min(low[k]!, lod.positions[v + k]!), Math.max(high[k]!, lod.positions[v + k]!)];
    if (Math.abs(z) > 0.6) continue;
    radius = Math.max(radius, Math.hypot(x, y));
    [grip[0], grip[1]] = [Math.min(grip[0]!, y), Math.max(grip[1]!, y)];
  }
  // The grip is a rod about 0.2 m thick on the Z axis.
  expect(radius).toBeLessThan(0.12);
  expect(grip[0]! + grip[1]!).toBeCloseTo(0, 1);
  expect(low[0]).toBeCloseTo(-high[0]!, 3);
  expect(low[2]).toBeCloseTo(-1.53, 1);
  expect(high[2]).toBeCloseTo(6.95, 1);
  expect(high[1]! - low[1]!).toBeGreaterThan(2);
});

test("five levels keep to their budgets, two textured with one material and three flat", () => {
  const { sword } = built;
  expect(sword.lods.length).toBe(5);
  expect(sword.flat).toBe(2);
  sword.lods.forEach((lod, level) => {
    const triangles = lod.indices.length / 3;
    expect(triangles).toBeLessThanOrEqual(BUDGETS[level]!);
    // The reducer reaches each budget: no seam stops it far short.
    if (level > 0) expect(triangles).toBeGreaterThan(0.85 * BUDGETS[level]!);
  });
  for (const level of [0, 1]) {
    expect(sword.lods[level]!.uvs).toBeDefined();
    expect(new Set(sword.lods[level]!.sections ?? [0]).size).toBe(1);
  }
  for (const level of [2, 3, 4]) expect(sword.lods[level]!.uvs).toBeUndefined();
  expect(sword.materials!.map((m) => m.id)).toEqual(["core:greatsword/greatsword"]);
});

test("the close level draws at most 1.35 vertices a point", () => {
  const lod = built.sword.lods[0]!;
  expect(lod.positions.length / 3 / uniquePoints(lod)).toBeLessThanOrEqual(1.35);
});

test("the art archive list carries the pack, the close mesh, the maps and the normal's steps", () => {
  const listed = new Set(readFileSync(new URL("../../distribution/source-files.txt", import.meta.url), "utf8").trimEnd().split("\n"));
  const maps = ["base", "normal", "packed"].map((m) => `tex/greatsword_${m}.png`);
  const steps = Array.from({ length: 11 }, (_, level) => `tex/normal/${2 ** level}.png`);
  const files = ["CREDIT.txt", "greatsword.snpk", "low0.npz", ...maps, ...steps];
  for (const file of files) expect(listed.has(`assets/source/core/items/greatsword/${file}`)).toBe(true);
});

test("the sword's textures are a 2048 base, a 1024 normal and a 256 packed map", () => {
  const tops = Object.fromEntries(built.pack.header.textures!.filter((t) => t.id.startsWith("core:greatsword/")).map((t) => [t.role, t.top]));
  expect(tops).toEqual({ base: 2048, normal: 1024, mro: 256 });
});
