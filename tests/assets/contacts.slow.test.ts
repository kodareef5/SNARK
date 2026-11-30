import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BODY_REACH } from "../../shared/anim/zones.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { bodiesOf, lowest } from "../../tools/art/audition.ts";
import { artModule } from "../../tools/art/source.ts";
import type { HumanClipsAsset } from "../../tools/art/spec.ts";
import { convertHumanClips } from "../../tools/pack/anim.ts";
import { clipReach, plantedDrift } from "../../tools/pack/contacts.ts";
import { readGltf } from "../../tools/pack/gltf.ts";
import { artTest } from "../fixtures/needs-art.ts";

const assets = new URL("../../assets/", import.meta.url).pathname;

artTest("the pinned motion sources convert on the survivor rig", () => {
  const dir = join(assets, "raw/mesh2motion");
  for (const line of readFileSync(join(dir, "SHA256SUMS"), "utf8").trim().split("\n")) {
    const [hash, path] = line.split("  ");
    const file = join(dir, path!);
    expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toBe(hash!);
    const g = readGltf(file);
    const specs = g.json.animations!.map(a => ({ source: a.name!, id: a.name! }));
    const made = convertHumanClips(g, specs, { Head: "head" }, false);
    expect(made.warnings).toEqual([]);
    expect(made.clips).toHaveLength(specs.length);
    for (const take of made.clips) expect(take.root.every(Number.isFinite) && take.rot.every(Number.isFinite)).toBe(true);
  }
});

artTest("fitted takes keep their footprints and clear both survivor skins", async () => {
  const spec = (await artModule("core/humans/human-clips/asset.ts")).default as HumanClipsAsset;
  const bodies = bodiesOf(parsePack(readFileSync(join(assets, "source/core/humans/human-bodies/human-bodies.snpk"))));
  for (const lib of spec.libraries) {
    const g = readGltf(join(assets, "raw", lib.raw));
    for (const row of lib.clips.filter(row => row.fit)) {
      const [raw, fitted] = convertHumanClips(g, [{ ...row, fit: undefined }, row], lib.joints).clips;
      expect(clipReach(fitted!)).toBeLessThanOrEqual(BODY_REACH);
      for (const body of bodies) {
        const label = `${row.id} on ${body.rig.id}`;
        expect(lowest(body, fitted!, 0), label).toBeGreaterThanOrEqual(-.022);
        expect(plantedDrift(fitted!, raw!, body.rig.rest), label).toBeLessThan(.025);
      }
    }
  }
});
