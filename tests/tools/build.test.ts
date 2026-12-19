// The client build's Brotli copies: the smallest there is for a build that is served, and a quick one for a rebuild while developing.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { audioCatalogues, brotli } from "../../tools/build-client.ts";
import { FIRST_FRAME_GROWTH, FIRST_FRAME_LONG_GROWTH, firstFrameLine, sincePublish, sizeResult } from "../../tools/sizes.ts";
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

test("a first frame grown past the last publish's warns and missing measurements fail", () => {
  const was = { at: "2026-12-18T09:58:45.259Z", commit: "08e7f738fc", total: 1000 * 1024, maps: { miami: 1007 * 1024 } };
  // A map with landmarks is set against its own bytes at the publish, any other against the core's.
  expect([firstFrameLine(undefined, was), firstFrameLine("miami", was), firstFrameLine("tampa", was)]).toEqual([was.total + FIRST_FRAME_GROWTH, was.maps.miami + FIRST_FRAME_GROWTH, was.total + FIRST_FRAME_GROWTH]);
  expect(sizeResult(firstFrameLine(undefined, was), firstFrameLine(undefined, was), true)).toBe("ok");
  expect(sizeResult(firstFrameLine(undefined, was) + 1, firstFrameLine(undefined, was), true)).toBe("WARN");
  expect(sincePublish(1010 * 1024, undefined, was)).toBe("+10.0 KB since the publish of 2026-12-18, warns past +48 KB");
  expect(sincePublish(1005 * 1024, "miami", was)).toBe("-2.0 KB since the publish of 2026-12-18, warns past +48 KB");
  // Growth under the line at each publish still warns once it adds up past the long count's.
  const later = { ...was, at: "2027-02-01T00:00:00.000Z", total: was.total + 3 * 40 * 1024, since: was };
  expect(firstFrameLine(undefined, later)).toBe(was.total + FIRST_FRAME_LONG_GROWTH);
  expect(sizeResult(later.total + 30 * 1024, firstFrameLine(undefined, later), true)).toBe("WARN");
  expect(sincePublish(later.total + 1024, undefined, later)).toBe("+1.0 KB since the publish of 2027-02-01, warns past +48 KB; +121.0 KB since that of 2026-12-18, warns past +144 KB");
  expect(sizeResult(NaN, firstFrameLine(), true)).toBe("MISS");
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
