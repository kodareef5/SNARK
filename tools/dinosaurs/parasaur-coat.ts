// bun tools/dinosaurs/parasaur-coat.ts [output directory]
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { findAssets } from "../art/assets.ts";
import { materialsOf } from "../art/materials.ts";
import { ModelView } from "../snap.ts";
import { rgbaOf } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";

const out = resolve(process.argv[2] ?? "var/parasaur/review");
const asset = (await findAssets()).find(a => a.id === "core:parasaur")!;
if (asset.spec.kind !== "creature") throw new Error("The parasaur needs a creature pack");
const pack = parsePack(readFileSync(asset.file));
const body = pack.meshIndex.get(asset.id)!;
const mesh = pack.header.meshes[body]!;
const material = materialsOf(asset).find(m => m.name === "parasaur_hide")!;
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
sampleClip(rig.clips.get("idle")!, 0, rig.a);
solve(rig, rig.a, rig.solved);
const view = new ModelView(pack, 1100, 560, [.91, .92, .90]);
for (const [slot, t] of (pack.header.textures ?? []).entries()) {
  if (t.id === material.id + "/" + t.role) view.texture(slot, t.role, rgbaOf(material, t.role, t.top).pictures);
}
const defaults = asset.spec.regions.map(r => r.sample);
const dyes = [52, 47, 67, 46];
const names = asset.spec.regions.map(r => r.name);
const dir = mkdtempSync(join(tmpdir(), "parasaur-coat-"));
function draw(name: string, colors: number[], level: number) {
  view.draw({ mesh: body, rig, colors, level, around: 79, above: 5,
    centre: [0, 1.73, -.69], radius: 2.20, textured: true, studio: {} });
  writeFileSync(join(dir, name + ".png"), encodePng(view.raster.width, view.raster.height, view.raster.color));
}
try {
  mkdirSync(out, { recursive: true });
  draw("default", defaults, 0);
  for (const [i, name] of names.entries()) draw(name, defaults.map((c, j) => i === j ? dyes[j]! : c), 0);
  for (const [level] of mesh.lods.entries()) draw("level-" + level, dyes, level);
  view.draw({ mesh: body, rig, colors: defaults, level: 0, around: 63, above: 5,
    centre: [0, 2.96, 2.16], radius: .67, textured: true, studio: {} });
  writeFileSync(join(dir, "eye.png"), encodePng(view.raster.width, view.raster.height, view.raster.color));
  const rgb = (index: number) => Array.from(pack.palette.subarray(index * 4, index * 4 + 3));
  writeFileSync(join(dir, "coat.json"), JSON.stringify({
    zones: names.map((name, i) => ({ name, natural: rgb(defaults[i]!), color: rgb(dyes[i]!), id: dyes[i] })),
    levels: mesh.lods.map((l, i) => ({ triangles: l.indexCount / 3, textured: i < mesh.flat! })),
  }));
  execFileSync("python3", [join(import.meta.dir, "parasaur-coat.py"), dir, out], { stdio: "inherit" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
