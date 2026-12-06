// Compare both reducers with the game's surface, skin and geometry encoding.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lodSkin, lodSurface, parsePack } from "../../../../../shared/pack/pack.ts";
import { FILTER_LEVEL, FILTER_NONE, FILTER_PLANES, FILTER_SURFACE, filterPart, unfilterPart } from "../../../../../shared/pack/stored.ts";
import { orderPack } from "../../../../../tools/pack/order.ts";
import { simplifySurface } from "../../../../../tools/pack/simplify.ts";
import { PartStore } from "../../../../../tools/pack/store.ts";
import { tangentsOf } from "../../../../../tools/pack/surface.ts";
import { buildPack, type SourceLod } from "../../../../../tools/pack/write.ts";

const [dir, ...args] = process.argv.slice(2);
if (!dir) throw new Error("Supply the scratch directory and triangle targets");

function read(prefix: string): SourceLod {
  function array(field: string): ArrayBuffer {
    return Uint8Array.from(readFileSync(join(dir!, prefix + field + ".bin"))).buffer;
  }
  const positions = new Float32Array(array("positions"));
  const uvs = new Float32Array(array("uvs"));
  const normals = new Float32Array(array("normals"));
  const indices = new Uint32Array(array("indices"));
  const joints = new Uint8Array(array("joints"));
  const bones = Uint8Array.from({ length: positions.length / 3 }, (_, i) => joints[i * 4]!);
  return { positions, uvs, normals, indices, tangents: tangentsOf({ positions, uvs, normals, indices }),
    bones, colors: new Uint8Array(bones.length), joints, weights: new Float32Array(array("weights")) };
}

async function measure(lod: SourceLod): Promise<number> {
  const pack = parsePack(orderPack(buildPack([{ id: "surface", lods: [lod], skeleton: "family", flat: 1, materials: [{
    id: "body", base: -1, normal: -1, mro: -1, mask: -1, mask2: -1, tint: [1, 1, 1], grey: 1, emissive: 0, flags: 0, cutoff: 0, span: 1,
  }] }], new Uint8Array(768))));
  const level = pack.header.meshes[0]!.lods[0]!;
  const store = new PartStore({ workers: 1, cache: join(dir!, "parts") });
  try {
    const geometry = await store.part(pack.blob.subarray(level.indexOffset, level.surfaceOffset!),
      [[FILTER_LEVEL, [level.indexCount, level.indexBytes]], [FILTER_NONE, []]], "geometry");
    const raw = lodSurface(pack, level)!;
    const filtered = filterPart(raw, FILTER_SURFACE);
    const surface = await store.smallest(unfilterPart(filtered, raw.length)!, [filtered], [[FILTER_SURFACE, []]], "surface");
    const weights = lodSkin(pack, level);
    const skin = weights && await store.part(weights, [[FILTER_PLANES, [8]], [FILTER_NONE, []]], "skin");
    return geometry.length + surface.length + (skin?.length ?? 0);
  } finally {
    await store.close();
  }
}

if (args[0] === "--measure") {
  for (const label of args.slice(1)) console.log(`${label} surface, skin and geometry: ${await measure(read(label + "-"))} bytes`);
} else {
  const preserve: number[] = JSON.parse(readFileSync(join(dir, "preserve.json"), "utf8"));
  for (const [level, { lod }] of simplifySurface(read(""), args.map(Number), preserve).entries()) {
    for (const field of ["positions", "indices", "uvs", "normals", "joints", "weights"] as const) {
      const data = lod[field]!;
      writeFileSync(join(dir, `engine${level + 1}-${field}.bin`), new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    }
  }
}
