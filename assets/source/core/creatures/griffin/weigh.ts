// What a player fetches of a creature, read off a built client: bun assets/source/core/creatures/griffin/weigh.ts [CLIENT] [name...]
// For each creature it prints each level's stored bytes and each texture step's, desktop (bc) and phone (astc), and the
// sum of the steps up to each size a tier asks for. CLIENT is client/dist. The names default to griffin, rex, carbonemys.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { parseManifest, readPages, storedBytes, storedStep } from "../../../../../shared/pack/manifest.ts";
import { stepOf, topIn, type TextureFormat } from "../../../../../shared/pack/texture.ts";

const args = process.argv.slice(2);
const client = resolve(args.find((a) => a.includes("/")) ?? "client/dist");
const names = args.filter((a) => !a.includes("/"));
const folder = join(client, "assets");
const manifest = parseManifest(readFileSync(join(folder, "manifest.json"), "utf8"));
readPages(manifest, (f) => new Uint8Array(readFileSync(join(folder, manifest.files[f]!.name))), (bytes) => new Uint8Array(inflateRawSync(bytes)));
const kb = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;
const mb = (bytes: number): string => `${(bytes / 1048576).toFixed(2)} MB`;

for (const name of names.length ? names : ["griffin", "rex", "carbonemys"]) {
  const id = `core:${name}`;
  const mesh = manifest.meshes.find((m) => m.id === id);
  if (!mesh) {
    console.log(`${id}: not in this build`);
    continue;
  }
  console.log(`${id}`);
  const levels = mesh.levels.map((l) => l.parts.reduce((n, p) => n + storedBytes(p), 0));
  mesh.levels.forEach((l, k) => console.log(`  level ${k}: ${l.tris} triangles, ${l.verts} vertices, ${kb(levels[k]!)}${k < (mesh.flat ?? 0) ? "" : ", flat"}`));
  console.log(`  levels together: ${mb(levels.reduce((a, b) => a + b, 0))}`);
  // Its own maps and those of what it wears: every texture under its id or a saddle's of its name.
  const textures = (manifest.textures ?? []).filter((t) => t.id.startsWith(`${id}/`) || t.id.startsWith(`core:saddle_${name}`));
  for (const format of ["bc", "astc"] as TextureFormat[]) {
    const upTo = new Map<number, number>();
    for (const t of textures) {
      const v = t.in[format];
      if (!v) continue;
      const steps: string[] = [];
      for (let step = 0; step <= stepOf(topIn(format, t.top)); step++) {
        const bytes = storedStep(v, format, t.role, step);
        const side = 64 << step;
        for (const top of [512, 1024, 2048, 4096]) if (side <= top) upTo.set(top, (upTo.get(top) ?? 0) + bytes);
        steps.push(`${side}${((v.pictures ?? 0) >> step) & 1 ? " AVIF" : ""} ${kb(bytes)}`);
      }
      if (name === (names[0] ?? "griffin")) console.log(`  ${format} ${t.id.slice(id.length + 1)}: ${steps.join(", ")}`);
    }
    console.log(`  ${format} textures up to 512: ${mb(upTo.get(512) ?? 0)}, 1024: ${mb(upTo.get(1024) ?? 0)}, 2048: ${mb(upTo.get(2048) ?? 0)}, 4096: ${mb(upTo.get(4096) ?? 0)}`);
  }
}
