// bun tools/dinosaurs/tek-lineup.ts OUTPUT SPECIES [--film] [--dist CLIENT_DIST]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildRig } from "../../shared/anim/rigs.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { solve } from "../../shared/anim/skeleton.ts";
import { joinPacks } from "../../shared/pack/join.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { findAssets } from "../art/assets.ts";
import { bindBuiltTextures } from "../art/built-textures.ts";
import { materialsOf } from "../art/materials.ts";
import { ModelView, type ModelShot } from "../snap.ts";
import { rgbaOf } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";

const studies: Record<string, { body: string; natural?: string; worn?: string; clip: string; centre: [number,number,number]; radius: number; detail: [number, number, number]; detailRadius: number }> = {
  stego: { body: "tek_stego", natural: "stego", clip: "attack", centre: [0,2,-1.35], radius: 3.4, detail: [0,2.45,1.18], detailRadius: 1.20 },
  trike: { body: "tek_trike", natural: "trike", clip: "charge", centre: [0,1.5,0], radius: 2.75, detail: [0,1.75,1.9], detailRadius: 1.23 },
  parasaur: { body: "tek_parasaur", natural: "parasaur", clip: "run", centre: [0,1.7,-.73], radius: 2.65, detail: [.38,1.60,-.5], detailRadius: 1.18 },
  rex: { body: "rex", worn: "saddle_rex_tek", clip: "call", centre: [0,2.94,-.15], radius: 4.25, detail: [.85,3.8,2.1], detailRadius: 1.35 },
  shark: { body: "great_white_shark", worn: "saddle_great_white_shark_tek", clip: "swim", centre: [0,1.09,-.55], radius: 2.25, detail: [.48,1.22,1.14], detailRadius: 1.06 },
  anky: { body: "tek_anky", clip: "club", centre: [0,1.06,-.88], radius: 2.42, detail: [.48,1.43,.88], detailRadius: 1.13 },
};
const [folder, name] = process.argv.slice(2), spec = studies[name!];
if (!folder || !spec) throw Error("Give an output folder and a species: " + Object.keys(studies).join(", "));
const out = resolve(folder), width = 960, height = 540;
mkdirSync(out, { recursive: true });
const assets = await findAssets();
function asset(name: string) {
  const result = assets.find(a => a.id === "core:"+name);
  if (result?.spec.kind !== "creature") throw Error("Missing creature " + name);
  return { asset: result, spec: result.spec, pack: parsePack(readFileSync(result.file)) };
}
const body = asset(spec.body), host = spec.natural ? asset(spec.natural) : body;
const pack = body === host ? body.pack : joinPacks(host.pack, body.pack);
const rig = buildRig(host.pack.header.rigs[0]!,host.pack.clips)!;
const mesh = (id: string) => {
  const slot = pack.meshIndex.get("core:"+id);
  if (slot === undefined) throw Error("Missing native mesh " + id);
  return slot;
};
const armor = spec.worn ? mesh(spec.worn+"/worn") : mesh(spec.body);
const natural = mesh(host.asset.id.slice(5));
const tack = pack.meshIndex.get("core:saddle_"+(spec.natural ?? spec.body)+"/worn");
const colors = body.spec.regions.map(r => r.sample);
const background = [.31,.34,.35] as const;
const camera = () => new ModelView(pack,width,height,background);
const view = camera();
const materials = (host === body ? [body] : [body,host]).flatMap(a => materialsOf(a.asset));
for (const [slot,t] of (pack.header.textures ?? []).entries()) {
  const m = materials.find(m => t.id === m.id+"/"+t.role);
  if (!m) throw Error("Missing review material "+t.id);
  view.texture(slot,t.role,rgbaOf(m,t.role,t.top).pictures);
}
const clayPalette = Uint8Array.from(pack.palette, (_,i) => i%4 === 3 ? 255 : 155);
const clay = new ModelView({ ...pack, palette: clayPalette },width,height,background);
function pose(name: string, t: number) {
  const clip = rig.clips.get(name);
  if (!clip) throw Error("Missing "+name+" in "+host.asset.id);
  sampleClip(clip,t*(clip.frames-1),rig.a);
  solve(rig,rig.a,rig.solved);
}
const setup: ModelShot = { mesh: spec.worn ? natural : armor, also: spec.worn ? [armor] : [],
  colors, level: 0, rig, around: 64, above: 11, centre: spec.centre, radius: spec.radius, textured: true, studio: { exposure: 1.03 } };
function render(v: ModelView, changes: Partial<ModelShot> = {}) {
  const shot = { ...setup, ...changes }, angle = (shot.around-30)*Math.PI/180;
  v.draw({ ...shot, keyLight: [.72*Math.cos(angle),.70,.72*Math.sin(angle)] });
  return v.raster.color;
}
function still(file: string, changes: Partial<ModelShot> = {}, v = view) {
  writeFileSync(join(out,file+".png"),encodePng(width,height,render(v,changes)));
}
pose("idle", .06);
still("front-quarter"); still("profile",{ around: 88, above: 5 });
still("rear-quarter",{ around: 132, above: 14 });
still("clay",{ textured: false },clay);
still("detail", { centre: spec.detail, radius: spec.detailRadius, around: 70, above: 14 });
still("night",{ studio: undefined, hour: 23 });
if (host !== body || spec.worn) {
  const plain = { mesh: natural, also: [], colors: host.spec.regions.map(r=>r.sample) };
  still("natural",plain);
  if (tack !== undefined) still("standard-saddle",{ ...plain, also: [tack] });
  if (!spec.worn && tack !== undefined) still("saddled",{ also: [tack] });
}
const levels = pack.header.meshes[armor]!.lods;
for (let level=0; level<levels.length; level++)
  still("level-"+level, { level, mesh: armor, also: [], around: 78 });
pose(spec.clip,.55);
still("action");
const dist = process.argv.indexOf("--dist");
if (dist >= 0) {
  const reports = [];
  for (const format of ["bc","astc","rgba"] as const) {
    const v = camera();
    reports.push(bindBuiltTextures(v,pack,resolve(process.argv[dist+1]!),format));
    still("codec-"+format,{},v);
  }
  writeFileSync(join(out,"codecs.json"),JSON.stringify(reports));
}
if (process.argv.includes("--film")) {
  const shots = 90;
  for (const [file,v,painted] of [["orbit",view,true],["clay-orbit",clay,false]] as const) {
    const encoder = Bun.spawn(["ffmpeg","-v","error","-nostdin","-y","-f","rawvideo","-pix_fmt","rgba","-s",width+"x"+height,
      "-r","24","-i","pipe:0","-an","-c:v","libx264","-threads","2","-preset","fast","-crf","17","-pix_fmt","yuv420p",
      "-movflags","+faststart",join(out,file+".mp4")],{ stdin:"pipe",stderr:"inherit" });
    try {
      for (let i=0;i<shots;i++) {
        pose(spec.clip,i%45/44);
        encoder.stdin.write(render(v,{ around: 64+360*i/shots, textured: painted }));
        await encoder.stdin.flush();
      }
    } finally { await encoder.stdin.end(); }
    if (await encoder.exited) throw Error("Could not encode "+file);
  }
}
writeFileSync(join(out,"review.json"),JSON.stringify({ body: body.asset.id, clip: spec.clip, levels: levels.map(l=>l.indexCount/3),
  packBytes: readFileSync(body.asset.file).length, materials: [...new Set((levels[0]!.sections ?? []).filter((_,i) => i%3===0))].map(slot=>pack.header.materials![slot]!.id) },null,2));
