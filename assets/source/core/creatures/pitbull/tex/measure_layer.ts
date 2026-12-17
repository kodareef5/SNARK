// Measure the stored overlay and put the desktop decoder's pixels on the review mesh.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { LAYER_STAGES, wounded } from "../../../../../../client/core/render/surface.ts";
import { stepBytes } from "../../../../../../shared/pack/texture.ts";
import { decodeBc7 } from "../../../../../../tools/pack/bc.ts";
import { encodeTextures } from "../../../../../../tools/pack/encode.ts";
import { layerMips, layerPicture, readPicture } from "../../../../../../tools/pack/image.ts";
import { pictureBlocks } from "../../../../../../tools/pack/pictures.ts";
import { PartStore, textureFilters } from "../../../../../../tools/pack/store.ts";
import { bodyMaterials } from "../materials.ts";

const spec = bodyMaterials.pitbull;
const top = spec.tops.layer;
const id = "core:pitbull/pitbull/layer";
const dir = spec.dir;
const out = resolve(dir, "../../../../../var/pitbull/round2");
mkdirSync(out, { recursive: true });
const source = (path: string) => readPicture(resolve(dir, path));
const hurt = source(spec.hurt), decay = source(spec.decay);
for (const map of [hurt, decay]) {
  if (map.width !== 1024 || map.height !== 1024 || map.channels !== 4 || map.depth !== 8) {
    throw new Error("A pit bull overlay needs 1024 × 1024 RGBA8 pixels");
  }
}
const { picture, hidden } = layerPicture(hurt, decay);
if (hidden) throw new Error(`Hurt covers ${hidden} authored decay texels`);
const mips = () => layerMips(picture).slice(0, Math.log2(top) + 1);
const { variants } = await encodeTextures([{ id, role: "layer", top, mips }], {
  workers: 2, cache: null, parts: null, pictures: true, python: Bun.argv[2],
});
const bc = variants.find(v => v.format === "bc")!;
const placed = bc.placed[0]!;
let at = placed.at;
const steps: number[] = [];
const halfVisible: number[] = [];
const store = new PartStore({ workers: 1, cache: null });
try {
  for (let step = 0; step < placed.hash.length; step++) {
    const bytes = placed.stored?.[step] ?? stepBytes("bc", "layer", step, 4);
    const data = bc.bytes.subarray(at, at + bytes);
    at += bytes;
    const avif = !!((placed.pictures ?? 0) & (1 << step));
    steps.push(avif ? bytes : (await store.part(data, textureFilters("bc", "layer", step), id)).length);
    if (step + 1 !== placed.hash.length) continue;
    const blocks = avif ? pictureBlocks(data, top, "layer", Bun.argv[2]) : data;
    const rgba = decodeBc7(blocks, top, top);
    await Bun.write(resolve(out, "layer.rgba"), rgba);
    for (let stage = 1; stage <= LAYER_STAGES; stage++) {
      // White on black isolates replacement strength after the corpse colour change.
      const level = stage / LAYER_STAGES, full = [0, 0, 0];
      wounded(full, [1, 1, 0], [1, 1, 1, 1], level);
      let n = 0;
      for (let i = 3; i < rgba.length; i += 4) {
        const colour = [0, 0, 0];
        wounded(colour, [1, 1, 0], [1, 1, 1, rgba[i]! / 255], level);
        if (colour[0]! >= full[0]! / 2) n++;
      }
      halfVisible.push(n);
    }
  }
} finally {
  await store.close();
}
const metrics = { sourceSide: hurt.width, top, hidden, steps, storedBytes: steps.reduce((a, b) => a + b),
  halfVisible, pngBytes: { hurt: Bun.file(resolve(dir, spec.hurt)).size, decay: Bun.file(resolve(dir, spec.decay)).size } };
await Bun.write(resolve(out, "layer-metrics.json"), JSON.stringify(metrics, null, 2) + "\n");
