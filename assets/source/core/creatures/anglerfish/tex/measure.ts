// Run with Bun and pass the Pillow Python as the first argument.
import { join, resolve } from "node:path";
import { fastBlocks } from "../../../../../../shared/pack/fastblocks.ts";
import type { TextureRole } from "../../../../../../shared/pack/texture.ts";
import { decodeBc5, encodeBc5, encodeBc7 } from "../../../../../../tools/pack/bc.ts";
import { PictureCook, pictureBlocks, pictureEligible } from "../../../../../../tools/pack/pictures.ts";
import { layerPicture, normalMips, readPicture } from "../../../../../../tools/pack/image.ts";
import { PartStore, textureFilters } from "../../../../../../tools/pack/store.ts";
import { materialMips } from "../../../../../../tools/pack/texture.ts";

const folder = resolve(Bun.argv[3] ?? import.meta.dir);
const work = folder === import.meta.dir ? resolve(import.meta.dir, "../../../../../../var/anglerfish") : folder;
const input = (kind: string) => readPicture(join(folder, `anglerfish_${kind}.png`));
const normal = input("normal");
const hurt = input("hurt");
const decay = input("decay");
const hidden = layerPicture(hurt, decay).hidden;
if (hidden) throw new Error(`The hurt layer hides ${hidden} decay texels`);
const mips = materialMips({
  base: input("base"), normal, mro: input("packed"), regions: input("mask"), hurt, decay,
});
function angles(want: Uint8Array, side: number, blocks = fastBlocks(want, side, side, "bc5")) {
  const got = decodeBc5(blocks, side, side);
  let sum = 0, over = 0;
  for (let at = 0; at < want.length; at += 4) {
    const x = want[at]! / 127.5 - 1, y = want[at + 1]! / 127.5 - 1;
    const u = got[at]! / 127.5 - 1, v = got[at + 1]! / 127.5 - 1;
    const z = Math.sqrt(Math.max(0, 1 - x*x - y*y)), w = Math.sqrt(Math.max(0, 1 - u*u - v*v));
    const dot = (x*u + y*v + z*w) / (Math.hypot(x, y, z) * Math.hypot(u, v, w));
    const degrees = Math.acos(Math.min(1, Math.max(-1, dot))) * 180/Math.PI;
    sum += degrees;
    if (degrees > 5) over++;
  }
  return { over, percent: 100*over/side**2, meanDegrees: sum/side**2 };
}

const side = normal.width;
const beforeFile = Bun.file(join(work, "normal-before.rgb"));
const after = angles(mips.normal!.at(-1)!, side);
let before;
if (await beforeFile.exists() && beforeFile.size === side**2*3) {
  const data = new Uint8Array(await beforeFile.arrayBuffer());
  before = angles(normalMips({ ...normal, data }).pictures.at(-1)!, side);
}
const bytesByRole: Record<string, number[]> = {}, avifSteps: Record<string, number[]> = {};
const normalAfterAvif: Record<number, ReturnType<typeof angles>> = {};
const layerTop = 256;
const parts = new PartStore({ workers: 1, cache: null });
const cook = new PictureCook(null, Bun.argv[2]);
try {
  for (const [key, levels] of Object.entries(mips)) {
    const role = key as TextureRole;
    const id = "core:anglerfish/anglerfish/" + role;
    const tail: Uint8Array[] = [], bytes: number[] = [], avif: number[] = [];
    for (const [i, rgba] of levels.entries()) {
      const size = 2 ** i, step = Math.max(0, i - 6);
      if (role === "layer" && size > layerTop) break;
      const alpha = role === "layer";
      const blocks = role === "normal" ? encodeBc5(rgba, size, size) : encodeBc7(rgba, size, size, alpha ? 4 : 3);
      if (size <= 64) tail.push(blocks);
      if (size < 64) continue;
      const raw = size === 64 ? Buffer.concat(tail) : blocks;
      const compressed = await parts.part(raw, textureFilters("bc", role, step), id);
      const pic = size >= 256 && pictureEligible(id, role) ? await cook.part(rgba, "", size, role, alpha) : null;
      if (pic && pic.length < compressed.length) {
        avif.push(size);
        if (role === "normal") normalAfterAvif[size] = angles(rgba, size, pictureBlocks(pic, size, role, Bun.argv[2]));
        bytes.push(pic.length);
      } else {
        bytes.push(compressed.length);
      }
    }
    bytesByRole[role] = bytes;
    avifSteps[role] = avif;
    console.log(role, bytes, "AVIF", avif);
  }
} finally {
  await parts.close();
}
const bytesThrough = (steps: number) => Object.values(bytesByRole).flatMap(a => a.slice(0, steps)).reduce((a,b) => a+b,0);
const report = { before, after, layerTop, hiddenDecay: hidden, normalAfterAvif, bytesByRole, avifSteps, through1024: bytesThrough(5), through2048: bytesThrough(6) };
console.log(JSON.stringify(report, null, 2));
await Bun.write(join(work, "texture-metrics.json"), JSON.stringify(report, null, 2));
