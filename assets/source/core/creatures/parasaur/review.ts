// Draw the installed surface at game scale. An older source tree supplies its own pack and textures.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sampleClip } from "../../../../../shared/anim/clip.ts";
import { buildRig } from "../../../../../shared/anim/rigs.ts";
import { solve } from "../../../../../shared/anim/skeleton.ts";
import { parsePack } from "../../../../../shared/pack/pack.ts";
import { findAssets } from "../../../../../tools/art/assets.ts";
import { materialsOf } from "../../../../../tools/art/materials.ts";
import { ModelView } from "../../../../../tools/snap.ts";
import { rgbaOf } from "../../../../../tools/snap/files.ts";
import { encodePng } from "../../../../../tools/snap/png.ts";

const [source = "assets/source", out = "var/parasaur/views"] = process.argv.slice(2);
const asset = (await findAssets(resolve(source))).find(a => a.id === "core:parasaur")!;
if (asset.spec.kind !== "creature") throw new Error("The parasaur has no creature rig");
mkdirSync(out, { recursive: true });
const pack = parsePack(readFileSync(asset.file));
const materials = materialsOf(asset);
const rig = buildRig(pack.header.rigs[0]!,pack.clips)!;
const view = new ModelView(pack,1160,680,[.79,.81,.79]);
for (const [i,t] of (pack.header.textures ?? []).entries()) {
  const mat = materials.find(m => t.id === m.id + "/" + t.role)!;
  view.texture(i,t.role,rgbaOf(mat,t.role,t.top).pictures);
}
sampleClip(rig.clips.get("idle")!,0,rig.a);
solve(rig,rig.a,rig.solved);
const body = pack.meshIndex.get("core:parasaur")!;
const colors = asset.spec.regions.map(r => r.sample);
function draw(name: string, around: number, above: number, h: number, z: number, radius: number, level = 0, saddle = false) {
  view.draw({ mesh: body, level, rig, colors, around, above, centre:[0,h,z], radius,
    also: saddle ? [pack.meshIndex.get("core:saddle_parasaur/worn")!] : [], textured:true });
  writeFileSync(join(out,name+".png"), encodePng(view.raster.width,view.raster.height,view.raster.color));
}
draw("profile",89,3,1.67,-.72,2.64);
draw("quarter",57,7,1.70,-.57,2.52);
draw("crest",72,6,2.87,2.03,1.04);
draw("face",48,5,2.78,2.41,.64);
draw("saddle",65,12,1.86,-.41,2.59,0,true);
draw("tack",65,17,2.18,.50,1.22,0,true);
const mesh = pack.header.meshes[body]!;
const levels = mesh.lods.map((lod,i) => ({ triangles: lod.indexCount/3, textured: i < mesh.flat! }));
writeFileSync(join(out,"levels.json"), JSON.stringify(levels));
for (const [i] of levels.entries()) {
  draw("level-"+i,78,6,1.70,-.68,2.64,i);
}
