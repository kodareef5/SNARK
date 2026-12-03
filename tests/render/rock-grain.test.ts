import { expect, test } from "bun:test";
import { forTouch, tierOf } from "../../client/core/assets/tiers.ts";
import { PROGRAMS, UNIT } from "../../client/core/render/programs.ts";
import { GRAIN_UNIT, PAINT_UNITS, ROCK_ATLAS_BYTES, ROCK_PEAK_BYTES, ROCK_GENERATED, RockPaint, rockSurface, rockTileMetres } from "../../client/core/render/rock-grain.ts";
import { sceneSet, sceneWorld } from "../fixtures/sceneworld.ts";
import type { PackMaterial } from "../../shared/pack/pack.ts";

test("ore reads its three painted surfaces and keeps its authored metal", () => {
  const base = PROGRAMS.surfaceUndyed!(tierOf("high"), "rgba", false, true);
  const ore = rockSurface(base, 1);
  expect(ore.vertex).toBe(base.vertex);
  expect(ore.samplers.uRockGrain).toBeUndefined();
  expect([ore.samplers.uRockPaint0, ore.samplers.uRockPaint1, ore.samplers.uRockPaint2]).toEqual([...PAINT_UNITS]);
  expect(ore.samplers.uRockMask).toBe(UNIT.maps + 3);
  expect(ore.samplers.uRockMask2).toBeUndefined();
  expect(ore.fragment).toContain("mix(0.6,1.0,vein)");
  expect(ore.fragment).toContain("if (handDrops() || swapDrops()) discard;");
});

test("rubble mixes both weight maps and keeps the short rust pitch", () => {
  const base = PROGRAMS.surfaceUndyedWhole!(tierOf("medium"), "bc");
  const rubble = rockSurface(base, 2);
  expect(rubble.samplers.uRockMask2).toBe(UNIT.maps + 4);
  expect(rubble.samplers.uRockGrain).toBe(GRAIN_UNIT);
  expect(rubble.samplers.uRockPaint2).toBeUndefined();
  expect(rockTileMetres(12)).toBe(0.125);
  expect(rockTileMetres(10)).toBe(1.5);
  expect(ROCK_GENERATED).toContain(12);
});

test("ore waits for painted pages, uses their slots, and survives their eviction", () => {
  const mats: PackMaterial[] = [];
  const images = new Map<number, boolean>();
  const paint = new RockPaint(mats);
  expect(paint.ready(1, images)).toBeUndefined();
  for (const layer of [4, 5, 6]) {
    mats.push({ id: "core:rock_grain/" + layer, mask: layer } as PackMaterial);
    images.set(layer, true);
  }
  for (let frame = 0; frame < 16; frame++) paint.frame();
  expect(paint.ready(1, images)).toEqual([4, 5, 6]);
  images.delete(5);
  expect(paint.ready(1, images)).toBeUndefined();
  images.set(5, true);
  expect(paint.ready(1, images)).toEqual([4, 5, 6]);
  expect(paint.ready(0, images)).toEqual([]);
});

test("a distant rock and a depth-only draw leave the grain idle", () => {
  const set = sceneSet(), manifest = structuredClone(set.manifest);
  const material = manifest.materials!.findIndex(m => m.mask >= 0);
  manifest.materials![material]!.id = "core:rocks/rubble_2";
  const w = sceneWorld({}, {}, { ...set, manifest }), r = w.scene.assets.residency;
  w.frame();
  r.material(material, 512, 30);
  r.material(material, 512, 12, 1);
  expect(r.rockNear).toBe(0);
  r.material(material, 512, 12);
  expect(r.rockNear).toBe(1 << 2);
  w.frame();
  expect(r.rockNear).toBe(0);
  w.scene.assets.tier = forTouch(tierOf("medium"), true);
  w.frame();
  r.material(material, 512, 12);
  expect(r.rockNear).toBe(0);
});

test("the GPU budget charges scratch until the atlas is ready and releases on loss", () => {
  const w = sceneWorld(), p = w.frame(), assets = w.scene.assets, r = assets.residency;
  const initial = r.reserved;
  p.rockBytes = ROCK_PEAK_BYTES;
  w.frame();
  expect(r.reserved - initial).toBe(ROCK_PEAK_BYTES);
  expect(r.budget).toBe(assets.gpuBudget - r.reserved);
  p.rockBytes = ROCK_ATLAS_BYTES;
  w.frame();
  expect(r.reserved - initial).toBe(ROCK_ATLAS_BYTES);
  expect(ROCK_PEAK_BYTES - ROCK_ATLAS_BYTES).toBe(512 * 512 * 8);
  w.scene.resetUploads();
  expect(p.rockBytes).toBe(0);
  expect(r.reserved).toBe(initial);
  p.rockBytes = ROCK_PEAK_BYTES;
  assets.tier = forTouch(tierOf("medium"), true);
  w.frame();
  expect(p.rockBytes).toBe(0);
});
