// bun tools/dinosaurs/shark-review.ts OUTPUT [clip name | --codecs CLIENT_DIST]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { nearestColour } from "../../shared/pack/palette.ts";
import { findAssets } from "../art/assets.ts";
import { bindBuiltTextures } from "../art/built-textures.ts";
import { materialsOf } from "../art/materials.ts";
import { ModelView, type ModelShot } from "../snap.ts";
import { rgbaOf } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";

const [folder = "var/shark/review", mode, client] = process.argv.slice(2);
const out = resolve(folder);
mkdirSync(out, { recursive: true });
const asset = (await findAssets()).find(a => a.id === "core:great_white_shark")!;
if (asset.spec.kind !== "creature") throw new Error("Expected the shark rig");
const bytes = readFileSync(asset.file), pack = parsePack(bytes);
const mesh = pack.meshIndex.get(asset.id)!, saddle = pack.meshIndex.get("core:saddle_great_white_shark/worn")!;
const tek = pack.meshIndex.get("core:saddle_great_white_shark_tek/worn")!;
const row = pack.header.meshes[mesh]!, worn = pack.header.meshes[saddle]!;
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const w = mode && mode !== "--codecs" ? 816 : 1120, h = Math.round(w * 9 / 16);
const view = new ModelView(pack, w, h, [.66, .75, .75]);
const flatColors = asset.spec.regions.map(r => r.sample);
const undyed = flatColors.map(() => 0);
const colors = [0x365b75, 0x58a4ab, 0xf0e7c9, 0x293649].map(c => nearestColour(pack.palette, c >> 16, (c >> 8) & 255, c & 255));
function pose(name: string, frame: number) {
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}
function draw(changes: Partial<ModelShot> = {}, camera = view) {
  camera.draw({ mesh, level: 0, rig, colors: (changes.level ?? 0) >= (row.flat ?? row.lods.length) ? flatColors : undyed, around: 73, above: 9,
    centre: row.center, radius: 1.91, textured: true, studio: { exposure: 1.09 }, ...changes });
}
function still(name: string, changes: Partial<ModelShot> = {}, camera = view) {
  draw(changes, camera);
  writeFileSync(join(out, name + ".png"), encodePng(w, h, camera.raster.color));
}
pose("swim", 5);
if (mode === "--codecs") {
  const evidence = [];
  for (const format of ["rgba", "bc", "astc"] as const) {
    const camera = new ModelView(pack, w, h, [.66, .75, .75]);
    evidence.push(bindBuiltTextures(camera, pack, resolve(client!), format));
    still("codec-" + format, { also: [tek], around: 63, above: 14, centre: [0,1.19,.97], radius: 1.25 }, camera);
  }
  writeFileSync(join(out, "codecs.json"), JSON.stringify(evidence));
} else {
  const materials = materialsOf(asset);
  for (const [slot, texture] of (pack.header.textures ?? []).entries()) {
    const material = materials.find(m => texture.id === m.id + "/" + texture.role)!;
    view.texture(slot, texture.role, rgbaOf(material, texture.role, texture.top).pictures);
  }
  if (mode) {
    const clip = rig.clips.get(mode);
    if (!clip) throw new Error("Unknown clip " + mode);
    const proc = Bun.spawn(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba",
      "-s", w + "x" + h, "-r", "30", "-i", "-", "-an", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      "-c:v", "libx264", "-threads", "2", "-crf", "17", "-preset", "fast", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", join(out, mode + ".mp4")], { stdin: "pipe", stderr: "inherit" });
    try {
      for (let i = 0; i < clip.frames; i++) {
        pose(mode, i);
        const angle = mode === "swim_turn" ? 49 : mode === "attack" ? 59 : 78;
        draw({ around: angle, above: mode === "swim_turn" ? 31 : 7 });
        proc.stdin.write(view.raster.color);
        await proc.stdin.flush();
      }
    } finally { await proc.stdin.end(); }
    if (await proc.exited !== 0) throw new Error("Could not encode " + mode);
  } else {
    for (let i = 0; i < 32; i++) {
      const suffix = String(i).padStart(2, "0"), around = 70 + i * 360 / 32;
      still("body-" + suffix, { around });
      still("saddle-" + suffix, { also: [saddle], around });
      still("tek-" + suffix, { also: [tek], around });
    }
    still("paint", { colors, around: 77 });
    still("bridle", { also: [saddle], around: 55, above: 24, centre: [0,1.32,.73], radius: 1.14 });
    still("tek-shell", { also: [tek], around: 59, above: 20, centre: [0,1.38,1.15], radius: 1.25 });
    still("tek-cockpit", { also: [tek], around: 148, above: 34, centre: [0,1.49,1.04], radius: .95 });
    still("tek-emitters", { also: [tek], around: 34, above: 5, centre: [0,1.30,1.58], radius: .90 });
    pose("attack", 15);
    still("jaw", { around: 49, above: 0, centre: [0,1.13,1.93], radius: .78 });
    pose("swim", 5);
    for (const [i] of row.lods.entries()) still("level-" + i, { level: i, also: [tek], around: 84 });
    const meta = { joints: rig.bones, bytes: bytes.length, clips: [...rig.clips].map(([name, c]) => ({ name, frames: c.frames, loop: c.loop })),
      body: row.lods.map(l => l.indexCount / 3), saddle: worn.lods.map(l => l.indexCount / 3),
      tek: pack.header.meshes[tek]!.lods.map(l => l.indexCount / 3),
      regions: asset.spec.regions.map(r => r.name), textures: pack.header.textures, materials: pack.header.materials?.map(m => m.id) };
    writeFileSync(join(out, "review.json"), JSON.stringify(meta, null, 2));
  }
}
