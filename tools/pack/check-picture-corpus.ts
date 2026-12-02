// Forty shipped steps, with the RGBA8 pixels the build gives its encoder and their AVIF files.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { SURFACE_PREFIX } from "../../content/surfaces.ts";
import { parseManifest, readPages, storedStep } from "../../shared/pack/manifest.ts";
import { MATERIAL_CUTOUT, parsePack } from "../../shared/pack/pack.ts";
import { stepOf } from "../../shared/pack/texture.ts";
import { gameTextures } from "../art/materials.ts";
import { unpackMeshes } from "./write.ts";

export interface Sample {
  id: string;
  side: number;
  role: "base" | "normal" | "mro" | "layer";
  alpha: boolean;
  wire: number;
}

const encode = `
from PIL import Image
from pathlib import Path
import sys
path, side, role, alpha = Path(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4] == "true"
im = Image.frombytes("RGBA", (side, side), path.with_suffix(".rgba").read_bytes())
if role == "normal":
    out = Image.new("L", (2 * side, side))
    out.paste(im.getchannel("R"), (0, 0))
    out.paste(im.getchannel("G"), (side, 0))
    out.save(path, quality=75, speed=6, subsampling="4:0:0", max_threads=2)
else:
    im.convert("RGB").save(path, quality=85 if role == "mro" else 80, speed=6, subsampling="4:4:4", max_threads=2)
if alpha:
    im.getchannel("A").save(path.with_suffix(".alpha.avif"), quality=90, speed=6, subsampling="4:0:0", max_threads=2)
`;

export async function makeCorpus(dir: string, source: string, assets: string, python: string): Promise<void> {
  if (existsSync(dir) && readdirSync(dir).length) throw new Error(`Choose an empty folder for the picture corpus: ${dir}`);
  mkdirSync(dir, { recursive: true });
  const manifest = parseManifest(readFileSync(join(assets, "manifest.json"), "utf8"));
  readPages(manifest, f => readFileSync(join(assets, manifest.files[f]!.name)), b => inflateRawSync(b));
  const rows = manifest.textures!;
  const sources = new Map((await gameTextures(source)).map(s => [s.id, s]));
  const alphaSlots = new Set<number>();
  for (const m of manifest.materials ?? []) {
    if ((m.flags & MATERIAL_CUTOUT) || m.emissive > 0) alphaSlots.add(m.base);
    if (m.id.startsWith(SURFACE_PREFIX)) { alphaSlots.add(m.base); alphaSlots.add(m.mro); }
  }
  const samples: Sample[] = [];
  const used = new Set<string>();
  for (const side of [256, 512, 1024, 2048]) {
    for (const [role, count] of [["base", 4], ["normal", 3], ["mro", 2], ["layer", 1]] as const) {
      const candidates = rows.filter(t => t.role === role && t.top >= side && t.in.bc && sources.has(t.id) && !used.has(t.id))
        .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      if (candidates.length < count) throw new Error(`The built pack and art sources need ${count} more ${role} textures at ${side}`);
      for (let n = 0; n < count; n++) {
        const t = candidates[Math.floor((n + 0.5) * candidates.length / count)]!;
        used.add(t.id);
        const pixels = sources.get(t.id)!.mips()[Math.log2(side)]!;
        const alpha = (role === "layer" || alphaSlots.has(rows.indexOf(t))) && pixels.some((v, i) => (i & 3) === 3 && v !== 255);
        const i = samples.length;
        writeFileSync(join(dir, i + ".rgba"), pixels);
        const encoded = Bun.spawnSync([python, "-c", encode, join(dir, i + ".avif"), String(side), role, String(alpha)]);
        if (encoded.exitCode !== 0) throw new Error(`${t.id}: ${encoded.stderr.toString()}`);
        samples.push({ id: t.id, side, role, alpha, wire: storedStep(t.in.bc!, "bc", role, stepOf(side)) });
        console.log(`Prepared ${i + 1}/40  ${side}  ${t.id}`);
        Bun.gc(true);
      }
    }
  }
  const pack = parsePack(readFileSync(join(source, "core/vehicles/compact/compact.snpk")));
  const body = unpackMeshes(pack).reduce((a, b) => a.lods[0]!.indices.length >= b.lods[0]!.indices.length ? a : b).lods[0]!;
  writeFileSync(join(dir, "positions.bin"), new Uint8Array(body.positions.buffer, body.positions.byteOffset, body.positions.byteLength));
  writeFileSync(join(dir, "indices.bin"), new Uint8Array(body.indices.buffer, body.indices.byteOffset, body.indices.byteLength));
  writeFileSync(join(dir, "samples.json"), JSON.stringify(samples, null, 2));
}
