import { expect } from "bun:test";
import { CORE_CONTENT } from "../../content/core.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { iconSubjects } from "../../tools/pack/icons.ts";
import { boundsOf } from "../../tools/pack/lying.ts";
import { unpackMeshes, type SourceLod } from "../../tools/pack/write.ts";
import { artTest } from "../fixtures/needs-art.ts";

function frontArea(lod: SourceLod, material: number): number {
  const { positions: p, indices, sections } = lod;
  let area = 0;
  for (let i = 0; i < indices.length; i += 3) {
    if (sections![i / 3] !== material) continue;
    const a = 3 * indices[i]!, b = 3 * indices[i + 1]!, c = 3 * indices[i + 2]!;
    const abX = p[b]! - p[a]!, abY = p[b + 1]! - p[a + 1]!;
    const acX = p[c]! - p[a]!, acY = p[c + 1]! - p[a + 1]!;
    // Only faces toward the operator on the -Z side contribute to the front view.
    area += Math.max(0, abY * acX - abX * acY) / 2;
  }
  return area;
}

artTest("Tek storage fits its placement boxes and shares the power optics", async () => {
  const asset = (await findAssets()).find(a => a.id === "core:tek-storage")!;
  const meshes = unpackMeshes(parsePack(await Bun.file(asset.file).bytes()));
  const icons = iconSubjects(CORE_CONTENT, id => meshes.some(m => m.id === id));
  for (const name of ["tek_vault", "tek_dedicated_storage"]) {
    const id = "core:" + name;
    const def = CORE_CONTENT.find(d => d.id === id && d.type === "structure");
    if (def?.type !== "structure") throw new Error(id);
    expect(icons.find(i => i.owner === "core:piece_" + name)?.mesh).toBe(id);
    const mesh = meshes.find(m => m.id === id)!;
    const lens = mesh.materials!.findIndex(m => m.id === "core:tek-energy/current");
    const display = mesh.materials!.findIndex(m => m.id === "core:tek-storage/display");
    expect(lens).toBeGreaterThanOrEqual(0);
    expect(display).toBeGreaterThanOrEqual(0);
    expect(mesh.materials!.some(m => m.id === "core:tek-energy/machined")).toBe(true);
    const [w, h] = def.half;
    for (const [level, lod] of mesh.lods.entries()) {
      const [min, max] = boundsOf(lod);
      for (const [axis, half] of def.half.entries()) {
        expect(min[axis]!, id).toBeGreaterThanOrEqual(-half - .001);
        expect(max[axis]!, id).toBeLessThanOrEqual(half + .001);
      }
      expect(min[1], id).toBeCloseTo(-h, 3);
      if (level) expect(lod.indices.length, id).toBeLessThanOrEqual(.55 * mesh.lods[level - 1]!.indices.length);
      if (level < 2) {
        const ratio = frontArea(lod, lens) / (4 * w * h);
        expect(frontArea(lod, display), id).toBeGreaterThan(name === "tek_vault" ? .95 : .025);
        expect(ratio, id).toBeGreaterThan(.001);
        expect(ratio, id).toBeLessThan(.025);
        expect(new Set(lod.sections).size, id).toBeLessThanOrEqual(3);
      } else {
        expect(lod.sections, id).toBeUndefined();
        expect(new Set(lod.colors).size, id).toBeGreaterThan(1);
      }
    }
  }
});
