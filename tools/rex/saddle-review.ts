// bun tools/rex/saddle-review.ts OUTPUT [--fit | --clips [CLIP...] | --codecs CLIENT_DIST]
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sampleClip } from "../../shared/anim/clip.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { findAssets } from "../art/assets.ts";
import { bindBuiltTextures } from "../art/built-textures.ts";
import { materialsOf } from "../art/materials.ts";
import { ModelView, type ModelShot } from "../snap.ts";
import { rgbaOf } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";

const [folder = "var/rex-tek/studio", mode, ...args] = process.argv.slice(2);
const out = resolve(folder);
mkdirSync(out, { recursive: true });
const asset = (await findAssets()).find(a => a.id === "core:rex");
if (asset?.spec.kind !== "creature") throw Error("Install the Rex pack first");
const bytes = readFileSync(asset.file), pack = parsePack(bytes);
const body = pack.meshIndex.get(asset.id)!, leather = pack.meshIndex.get("core:saddle_rex/worn")!;
const tek = pack.meshIndex.get("core:saddle_rex_tek/worn");
if (tek === undefined && mode !== "--fit") throw Error("The installed Rex pack needs the Tek saddle");
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const colors = asset.spec.regions.map(r => r.sample);
const width = mode === "--clips" ? 832 : 1200, height = Math.round(width * 9 / 16);
const makeView = () => new ModelView(pack, width, height, [.55, .63, .65]);
const view = makeView(), also = tek === undefined ? [leather] : [tek];
const wide = { around: 66, above: 11, centre: [0, 2.92, -.15], radius: 3.72 } as const;
const details = {
  brow: { around: 46, above: 7, centre: [0, 4.84, 4.60], radius: 1.4 },
  flank: { around: 111, above: 10, centre: [0, 3.62, -.2], radius: 2.38 },
  cockpit: { around: 132, above: 33, centre: [0, 4.97, 1.0], radius: 1.43 },
  emitters: { around: 34, above: 14, centre: [0, 4.65, 2.98], radius: 1.75 },
} as const;
const performances: Record<string, Partial<ModelShot>> = {
  call: { centre: [0, 3.65, -.15], radius: 4.62 },
  fall: { centre: [0, 2.65, -.15], radius: 4.12 },
  torpor_eat: { around: -52, above: 38, centre: [.7, 1.10, 4.27], radius: 1.55 },
  torpor_idle: { around: -64, above: 24, centre: [0, 1.3, 0], radius: 3.86 },
  turn: { around: 72, above: 20 },
};
function pose(name: string, frame: number) {
  const clip = rig.clips.get(name);
  if (!clip) throw Error("Unknown Rex animation " + name);
  sampleClip(clip, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}
function draw(shot: Partial<ModelShot> = {}, camera = view) {
  const level = shot.level ?? 0;
  camera.draw({ mesh: body, also, level, rig, colors,
    textured: true, studio: { exposure: 1.09 }, ...wide, ...shot });
}
function still(name: string, shot: Partial<ModelShot>, camera = view) {
  draw(shot, camera);
  writeFileSync(join(out, name + ".png"), encodePng(width, height, camera.raster.color));
}
pose("idle", 2);
const aperture = rig.sockets.get("tek_muzzle_l");
const centre: [number, number, number] = [0, 0, 0];
if (aperture) boneToModel(rig.solved, aperture.bone, aperture.x, aperture.y, aperture.z, centre);
const optic = { around: 22, above: 9, centre, radius: .36 } as const;
if (mode === "--codecs") {
  if (!args[0]) throw Error("Give the production client directory after --codecs");
  const reports = [];
  for (const fmt of ["bc", "astc", "rgba"] as const) {
    const camera = makeView();
    reports.push(bindBuiltTextures(camera, pack, resolve(args[0]), fmt));
    still("codec-" + fmt, details.emitters, camera);
    still("optic-" + fmt, optic, camera);
  }
  writeFileSync(join(out, "codecs.json"), JSON.stringify(reports));
} else {
  const materials = materialsOf(asset);
  for (const [slot, texture] of (pack.header.textures ?? []).entries()) {
    const material = materials.find(m => texture.id === m.id + "/" + texture.role);
    if (!material) throw Error("Missing material for " + texture.id);
    view.texture(slot, texture.role, rgbaOf(material, texture.role, texture.top).pictures);
  }
  if (mode === "--clips") {
    for (const name of args.length ? args : rig.clips.keys()) {
      const clip = rig.clips.get(name);
      if (!clip) throw Error("Unknown Rex animation " + name);
      const process = Bun.spawn(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba",
        "-s", width + "x" + height, "-r", "30", "-i", "pipe:0", "-an", "-c:v", "libx264", "-threads", "2",
        "-crf", "17", "-preset", "fast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(out, name + ".mp4")],
      { stdin: "pipe", stderr: "inherit" });
      try {
        for (let f = 0; f < clip.frames; f++) {
          pose(name, f);
          draw({ around: 76, above: 8, radius: 3.96, ...performances[name] });
          process.stdin.write(view.raster.color);
          await process.stdin.flush();
        }
      } finally { await process.stdin.end(); }
      if (await process.exited) throw Error("Video encoding failed for " + name);
      console.log(name);
    }
  } else {
    const n = mode === "--fit" ? 1 : 24;
    for (const [name, gear] of [["bare", []], ["leather", [leather]], ["tek", also]] as const)
      for (let i = 0; i < n; i++) still(name + "-" + i, { also: gear, around: wide.around + 360 * i / n });
    for (const [name, shot] of Object.entries(details)) still(name, shot);
    if (tek !== undefined) {
      still("optic", optic);
      still("flank-raking", { ...details.flank, keyLight: [0.05, 0.35, 0.93] });
      const shell = pack.header.meshes[tek]!;
      for (const [level] of shell.lods.entries()) still("lod-" + level, { level });
      const report = { nativeSha256: createHash("sha256").update(bytes).digest("hex"), credit: asset.spec.modelCredit,
        joints: rig.bones, shell: shell.lods.map(l => l.indexCount / 3), shellFlat: shell.flat, orbit: n,
        clips: [...rig.clips].map(([name, clip]) => ({ name, frames: clip.frames, loop: clip.loop })),
        materials: materials.map(m => m.id),
      };
      writeFileSync(join(out, "review.json"), JSON.stringify(report));
    }
    pose("attack", 7);
    still("approach", { around: 49, above: -2, centre: [0, 4.30, 2.83], radius: 2.05 });
  }
}
