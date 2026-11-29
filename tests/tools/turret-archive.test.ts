import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { gameTextures } from "../../tools/art/materials.ts";
import { coreTurretMeshes } from "../../tools/pack/build.ts";
import { asPicture, encodePng } from "../../tools/pack/image.ts";
import { installedTurrets } from "../../tools/pack/turret-finish.ts";
import { MOUNT_RANGE_MESH } from "../../tools/pack/turrets.ts";
import { boxMesh, buildPack } from "../../tools/pack/write.ts";
import { namedTextures } from "../../tools/snap/files.ts";

test("the optional turret archive supplies the core meshes and their atlas", async () => {
  const source = mkdtempSync(join(tmpdir(), "snark-turret-archive-"));
  try {
    expect(installedTurrets(source)).toBeUndefined();
    const dir = join(source, "core", "structures", "turrets");
    mkdirSync(join(dir, "textures"), { recursive: true });
    const id = "core:turret_heavy_head";
    const native = { id, lods: [boxMesh([3, 2, 1], 6)] };
    writeFileSync(join(dir, "turrets.snpk"), buildPack([native], defaultPalette()));
    const image = new Uint8Array(512 * 512 * 4);
    for (let i = 0; i < image.length; i += 4) image.set([32, 64, 128, 255], i);
    for (const file of ["paint.png", "normal.png", "finish.png"]) {
      writeFileSync(join(dir, "textures", file), encodePng(asPicture(image)));
    }
    const pieces = coreTurretMeshes(source);
    expect(pieces.map((m) => m.id)).toContain("core:turret_auto_head");
    expect(pieces.map((m) => m.id)).toContain(MOUNT_RANGE_MESH);
    expect(pieces.find((m) => m.id === id)!.lods[0]!.indices.length).toBe(native.lods[0]!.indices.length);
    const preview = await namedTextures(source);
    expect(preview.get("core:turret_dockyard/finish/base")!.material.dir).toBe(join(dir, "textures"));
    const textures = await gameTextures(source);
    expect(textures.map((t) => t.role).sort()).toEqual(["base", "mro", "normal"]);
    expect([...textures.find((t) => t.role === "base")!.mips()[9]!.slice(0, 4)]).toEqual([32, 64, 128, 255]);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("the old release keeps approved art and the collection supplies the new Tek", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-turret-upgrade-"));
  try {
    const save = (folder: string, file: string, names: string[], half: number) => {
      const dir = join(root, "core", "structures", folder);
      mkdirSync(dir, { recursive: true });
      const models = names.map(id => ({ id, lods: [boxMesh([half,half,half], 6)] }));
      writeFileSync(join(dir, file), buildPack(models, defaultPalette()));
    };
    const heavy = "core:turret_heavy_head", tek = "core:turret_tek_head";
    const coloured = "core:turret_transit_tek_head";
    save("turrets", "turrets.snpk", [heavy, tek], 2);
    const farX = (id: string, models: ReturnType<typeof coreTurretMeshes>) => {
      const p = models.find(m => m.id === id)!.lods[0]!.positions;
      return Math.max(...p.filter((_, i) => i % 3 === 0));
    };
    const old = coreTurretMeshes(root);
    expect(farX(heavy, old)).toBeCloseTo(2);
    expect(farX(tek, old)).toBeLessThan(1);
    expect(old.some(m => m.id === coloured)).toBe(true);
    save("turret-collection", "turret-collection.snpk", [tek, coloured], 3);
    const current = coreTurretMeshes(root);
    expect(farX(heavy, current)).toBeCloseTo(2);
    expect(farX(tek, current)).toBeCloseTo(3);
    expect(farX(coloured, current)).toBeCloseTo(3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
