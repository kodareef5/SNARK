// bun tools/dinosaurs/tek-review.ts OUTPUT [built client directory] [--levels-only | --study]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { solve } from "../../shared/anim/skeleton.ts";
import { joinPacks } from "../../shared/pack/join.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { nearestColour } from "../../shared/pack/palette.ts";
import { findAssets } from "../art/assets.ts";
import { bindBuiltTextures } from "../art/built-textures.ts";
import { materialsOf } from "../art/materials.ts";
import { ModelView, type ModelShot } from "../snap.ts";
import { rgbaOf } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";

const out = resolve(process.argv[2] ?? "var/tek/stills");
mkdirSync(out, { recursive: true });
const assets = await findAssets();
const variant = assets.find(a => a.id === "core:tek_parasaur")!;
if (variant.spec.kind !== "creature") throw new Error("A Tek Parasaur body is required");
const parentId = variant.spec.sharedRig;
const parent = assets.find(a => a.id === parentId)!;
const base = parsePack(readFileSync(parent.file)), tek = parsePack(readFileSync(variant.file));
const pack = joinPacks(base, tek);
const rig = buildRig(base.header.rigs[0]!, base.clips)!;
const body = pack.meshIndex.get(variant.id)!, saddle = pack.meshIndex.get("core:saddle_parasaur/worn")!;
const row = pack.header.meshes[body]!;
const materials = [parent, variant].flatMap(materialsOf);
const defaults = variant.spec.regions.map(r => r.sample);
const accent = [0xe35c43, 0x3b9faa, 0x6272ab, 0xe6b33b, 0xf4a332].map(rgb =>
  nearestColour(pack.palette, rgb >> 16, rgb >> 8 & 255, rgb & 255));
const rgb = (id: number) => Array.from(pack.palette.subarray(id * 4, id * 4 + 3));
const drawColor = (dark: boolean): [number, number, number] => dark ? [.045, .078, .094] : [.75, .78, .77];
const width = 1008, height = 576;
const views = [new ModelView(pack, width, height, drawColor(false)), new ModelView(pack, width, height, drawColor(true))];
for (const view of views) {
  for (const [slot, t] of (pack.header.textures ?? []).entries()) {
    const m = materials.find(m => t.id === m.id + "/" + t.role)!;
    view.texture(slot, t.role, rgbaOf(m, t.role, t.top).pictures);
  }
}
function shot(name: string, overrides: Partial<ModelShot> = {}, dark = false) {
  const view = views[dark ? 1 : 0]!;
  view.draw({ mesh: body, level: 0, rig, colors: defaults, around: 74, above: 8, centre: [0,1.7,-.73],
    radius: 2.36, textured: true, ...(dark ? { hour: 23 } : { studio: {} }), ...overrides });
  writeFileSync(join(out, name + ".png"), encodePng(width, height, view.raster.color));
}
function pose(name: string, frame: number) {
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}
pose("idle", 4);
if (!process.argv.includes("--levels-only")) {
  for (const [n, preset] of ["day", "night", "paint"].entries()) {
    const frames = process.argv.includes("--study") ? 1 : 48;
    for (let i = 0; i < frames; i++) {
      shot(preset + "-" + String(i).padStart(2, "0"), { around: 67 + 360 * i / 48,
        colors: n === 2 ? accent : defaults }, n === 1);
    }
  }
  shot("profile", { around: 89, above: 4 });
  shot("saddle", { around: 65, above: 14, also: [saddle] });
  shot("crest", { around: 67, above: 8, centre: [0,2.83,2.14], radius: .89 });
  shot("optic", { around: 63, above: 6, centre: [0,2.83,2.20], radius: .79 }, true);
  shot("drive", { around: 113, above: 4, centre: [0,1.72,-.11], radius: 1.28 });
  for (let i = 0; i < defaults.length; i++) {
    shot("zone-" + i, { colors: defaults.map((c, j) => i === j ? accent[j]! : c) });
  }
}
for (let level = 0; level < row.lods.length; level++) shot("lod-" + level, { level, around: 83, above: 5 });
const meta = { regions: variant.spec.regions.map((r, i) => ({ name: r.name, rgb: rgb(r.sample), dyed: rgb(accent[i]!) })),
  materials: Object.fromEntries((tek.header.materials ?? []).map(m => [m.id.split("/").at(-1)!, { grey: m.grey, tint: m.tint, emissive: m.emissive }])),
  levels: row.lods.map(l => l.indexCount / 3), flat: row.flat,
  clips: [...rig.clips.keys()], joints: rig.bones, packBytes: readFileSync(variant.file).length };
writeFileSync(join(out, "model.json"), JSON.stringify(meta, null, 2));
if (process.argv[3] && !process.argv[3].startsWith("--")) {
  const evidence = [];
  for (const format of ["rgba", "bc", "astc"] as const) {
    const camera = new ModelView(tek, width, height, drawColor(false));
    evidence.push(bindBuiltTextures(camera, tek, resolve(process.argv[3]), format));
    camera.draw({ mesh: tek.meshIndex.get(variant.id)!, level: 0, rig, colors: defaults, around: 66,
      above: 7, centre: [0,2.82,2.15], radius: .9, textured: true, studio: {} });
    writeFileSync(join(out, "codec-" + format + ".png"), encodePng(width, height, camera.raster.color));
  }
  writeFileSync(join(out, "texture-ranges.json"), JSON.stringify(evidence));
}
console.log(variant.id, meta.joints, "bones", meta.clips.length, "motions", meta.levels, "triangles");
