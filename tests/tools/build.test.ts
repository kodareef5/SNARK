// The client build's Brotli copies: the smallest there is for a build that is served, and a quick one for a rebuild while developing.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { audioCatalogues, brotli } from "../../tools/build-client.ts";
import { FIRST_FRAME_BUDGET, sizeResult } from "../../tools/sizes.ts";
import { inventory } from "../../tools/bench/asset-cost.ts";
import { describePack } from "../../shared/pack/manifest.ts";
import { corePack, corePackBytes } from "../fixtures/pack.ts";

test("the build compresses only the audio lists that shipped", () => {
  const dist = mkdtempSync(join(tmpdir(), "snark-audio-"));
  try {
    const names = ["assets/radio/stations.json", "assets/music/music.json", "assets/radio/songs/songs.json"];
    expect(audioCatalogues(dist)).toEqual([]);
    for (const name of names) {
      mkdirSync(join(dist, dirname(name)), { recursive: true });
      writeFileSync(join(dist, name), "{}");
      expect(audioCatalogues(dist).sort()).toEqual(names.slice(0, names.indexOf(name) + 1).sort());
    }
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test("the quick Brotli copy reads back the same as the best one, and is a little larger for far less work", () => {
  const bytes = corePackBytes().subarray(0, 32 * 1024);
  const best = brotli(bytes, false);
  const quick = brotli(bytes, true);
  const binary = brotli(bytes, false, true);
  expect(Buffer.compare(brotliDecompressSync(binary), bytes)).toBe(0);
  expect(binary.length).toBeLessThanOrEqual(best.length);
  expect(Buffer.compare(brotliDecompressSync(best), bytes)).toBe(0);
  expect(Buffer.compare(brotliDecompressSync(quick), bytes)).toBe(0);
  // Less work shows as a larger copy, though not by much.
  expect(quick.length).toBeGreaterThan(best.length);
  expect(quick.length).toBeLessThan(best.length * 1.3);
});

test("a large first-frame subtotal warns and missing measurements fail", () => {
  expect(sizeResult(FIRST_FRAME_BUDGET + 1, FIRST_FRAME_BUDGET, true)).toBe("WARN");
  expect(sizeResult(NaN, FIRST_FRAME_BUDGET, true)).toBe("MISS");
  expect(sizeResult(1, 0)).toBe("MISS");
  expect(sizeResult(0, 0)).toBe("ok");
});

test("a shared mesh range costs one copy across levels and keeps its view count", () => {
  const m = describePack(corePack(), { name: "sample", bytes: corePackBytes().length });
  const mesh = m.meshes[0]!, level = mesh.levels[0]!;
  m.meshes = [{ ...mesh, levels: [level, level] }];
  const bill = { mesh: mesh.id, level: 0, group: "tree", colour: 4, shadow: 5, fading: 0, draws: 1, instances: 1 };
  const report = inventory(m, [[bill, bill], []]);
  expect(report.meshPartBytes).toBe(level.parts.reduce((n, p) => n + (p.stored ?? p.bytes), 0));
  expect(report.meshes[0]).toMatchObject({ views: 1, draws: 2, colour: 8, shadow: 10 });
});
