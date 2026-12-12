// bun tools/bench/asset-cost.ts [--dist client/dist] [--out var/bench/assets.json] [arrival.json ...]
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { inflateRawSync } from "node:zlib";
import { parseManifest, readPages, storedBytes, storedStep, type Manifest } from "../../shared/pack/manifest.ts";
import { blockOf, stepBytes, type TextureFormat } from "../../shared/pack/texture.ts";
import type { Bill } from "../map/composition.ts";

function storage() {
  const seen = new Set<string>();
  let total = 0;
  return {
    add(file: number, at: number, bytes: number) {
      const key = [file, at, bytes].join("/");
      if (!seen.has(key)) total += bytes;
      seen.add(key);
    },
    bytes: () => total,
  };
}

export function inventory(manifest: Manifest, samples: readonly Bill[][]) {
  const geometry = storage(), pictures = storage();
  const meshes = manifest.meshes.map((mesh) => {
    const levels = mesh.levels.map((l, level) => {
      let stored = 0, expanded = 0, file = l.file, at = l.at;
      for (const [index, part] of l.parts.entries()) {
        if (index === 1 && l.surface) ({ file, at } = l.surface);
        const bytes = storedBytes(part);
        geometry.add(file, at, bytes);
        stored += bytes;
        at += bytes;
        expanded += part.bytes;
      }
      return { level, triangles: l.tris, vertices: l.verts, stored, expanded };
    });
    let colour = 0, shadow = 0, draws = 0, views = 0;
    for (const rows of samples) {
      let present = false;
      for (const row of rows) {
        if (row.mesh !== mesh.id) continue;
        colour += row.colour;
        shadow += row.shadow;
        draws += row.draws;
        present = true;
      }
      if (present) views++;
    }
    const stored = levels.reduce((n, l) => n + l.stored, 0);
    return { id: mesh.id, stored, views, colour, shadow, draws, levels };
  }).sort((a, b) => b.colour + b.shadow - a.colour - a.shadow || b.stored - a.stored);
  const textures = (manifest.textures ?? []).map((t) => {
    const variants = Object.entries(t.in).map(([key, v]) => {
      const format = key as TextureFormat;
      let stored = 0, expanded = 0;
      for (let i = 0; i < v.hash.length; i++) {
        const bytes = storedStep(v, format, t.role, i);
        pictures.add(v.file, v.at + stored, bytes);
        stored += bytes;
        expanded += stepBytes(format, t.role, i, blockOf(format, v));
      }
      return { format, stored, expanded };
    });
    return { id: t.id, role: t.role, top: t.top, variants };
  });
  return { meshPartBytes: geometry.bytes(), textureBytes: pictures.bytes(), meshes, textures };
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    dist: { type: "string", default: "client/dist" }, out: { type: "string", default: "var/bench/assets.json" },
  } });
  const from = (path: string) => readFileSync(path, "utf8");
  const samples = positionals.map((path) => JSON.parse(from(path)).bill.rows as Bill[]);
  const catalogue = (path: string) => {
    const m = parseManifest(from(path));
    readPages(m, (f) => readFileSync(join(dirname(path), m.files[f]!.name)), (bytes) => inflateRawSync(bytes));
    const report = inventory(m, samples);
    console.log(path, report.meshes.length, "meshes,", report.textures.length, "textures");
    return report;
  };
  const assets = join(values.dist!, "assets"), dir = join(assets, "landmarks");
  const core = catalogue(join(assets, "manifest.json"));
  const landmarks = Object.fromEntries(readdirSync(dir).filter((n) => n.endsWith(".json")).sort().map((n) => [n, catalogue(join(dir, n))]));
  mkdirSync(dirname(values.out!), { recursive: true });
  writeFileSync(values.out!, JSON.stringify({ views: positionals, core, landmarks }));
}
