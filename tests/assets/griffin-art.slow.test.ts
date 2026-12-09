// The griffin's texture steps at the build's picture gate: each as AVIF and then the card's blocks, against its source.
import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { parsePack } from "../../shared/pack/pack.ts";
import { findAssets } from "../../tools/art/assets.ts";
import { materialsOf, mipsOf } from "../../tools/art/materials.ts";
import { PictureCook, picturePython } from "../../tools/pack/pictures.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const built = await fromArt(async () => {
  const asset = (await findAssets()).find((a) => a.id === "core:griffin")!;
  const pack = parsePack(await Bun.file(asset.file).bytes());
  return { material: materialsOf(asset)[0]!, textures: pack.header.textures!.filter((t) => t.id.startsWith("core:griffin/")) };
});

// The steps that must pass, by their side. The base's 256 and 512 steps hold many feathers to a block and are stored as
// blocks, and so is the 256 layer.
const PASSING = { base: [1024, 2048], normal: [256, 512, 1024, 2048], mro: [256, 512, 1024] } as const;

for (const role of ["base", "normal", "mro"] as const) {
  test(`the ${role} steps that weigh most pass the picture gate`, async () => {
    const cook = new PictureCook(null, picturePython);
    expect(cook.available).toBe(true);
    const mips = mipsOf(built.material, role, built.textures.find((t) => t.role === role)!.top);
    const missed: number[] = [];
    for (const side of PASSING[role]) {
      const rgba = Uint8Array.from(mips[Math.log2(side)]!);
      // The build reads no alpha from these three.
      if (role !== "normal") for (let a = 3; a < rgba.length; a += 4) rgba[a] = 255;
      const part = await cook.part(rgba, createHash("sha256").update(rgba).digest("hex"), side, role, false);
      if (!part) missed.push(side);
    }
    expect(missed).toEqual([]);
  }, 240_000);
}
