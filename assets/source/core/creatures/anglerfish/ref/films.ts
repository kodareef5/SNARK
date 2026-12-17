// nice -n 10 bun assets/source/core/creatures/anglerfish/ref/films.ts [clip ...]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CreatureAnim, creaturePose } from "../../../../../../shared/anim/creature.ts";
import { AnimState, LAYER_EAT, LAYER_FLINCH } from "../../../../../../shared/anim/pose.ts";
import { MODE_SWIM } from "../../../../../../shared/sim/character.ts";
import { sampleClip } from "../../../../../../shared/anim/clip.ts";
import { buildRig } from "../../../../../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../../../../../shared/anim/skeleton.ts";
import { parsePack } from "../../../../../../shared/pack/pack.ts";
import { findAssets } from "../../../../../../tools/art/assets.ts";
import { materialsOf } from "../../../../../../tools/art/materials.ts";
import { ModelView, type ModelShot } from "../../../../../../tools/snap.ts";
import { rgbaOf } from "../../../../../../tools/snap/files.ts";
import { glyphPixel } from "../../../../../../tools/snap/font.ts";
import { encodePng } from "../../../../../../tools/snap/png.ts";
import { ANGLERFISH_REGIONS } from "../../../../../../content/creatures/anglerfish.ts";

const out = resolve("var/anglerfish");
const films = join(out, "films");
mkdirSync(films, { recursive: true });
const asset = (await findAssets()).find(a => a.id === "core:anglerfish")!;
const pack = parsePack(readFileSync(asset.file));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const mesh = pack.meshIndex.get(asset.id)!;
const width = 336, height = 216, bar = 18, span = 2 * width, rows = 2 * (height + bar);
const view = new ModelView(pack, width, height, [.74, .79, .80]);
const materials = materialsOf(asset);
for (const [i, t] of (pack.header.textures ?? []).entries()) {
  const m = materials.find(entry => t.id === entry.id + "/" + t.role)!;
  view.texture(i, t.role, rgbaOf(m, t.role, t.top).pictures);
}
const colors = ANGLERFISH_REGIONS.map(r => r.colors[0]![0]);
const seat = rig.sockets.get("seat")!;
const anim = new CreatureAnim(rig, 0, 3.3, undefined, true, true);

function riderPoint(up: number, forward: number): [number, number, number] {
  const p: [number, number, number] = [0, 0, 0];
  boneToModel(rig.solved, seat.bone, seat.x, seat.y + up, seat.z + forward, p);
  return p;
}

function draw(angle: number) {
  let shot: Pick<ModelShot, "around" | "above" | "radius" | "centre" | "perspective">;
  if (angle === 3) {
    const eye = riderPoint(.75, .10), centre = riderPoint(-.29, 1.0);
    const [dx, dy, dz] = eye.map((x, i) => x - centre[i]!) as [number, number, number];
    const distance = Math.hypot(dx, dy, dz);
    shot = { around: Math.atan2(dx, dz) * 180 / Math.PI, above: Math.asin(dy / distance) * 180 / Math.PI,
      centre, radius: 2.5, perspective: { distance, fovY: 1.12 } };
  } else {
    shot = { around: [90, 90, 47][angle]!, above: [2, 89.99, 14][angle]!,
      centre: [0, .69, .17], radius: 1.48, perspective: { distance: 8, fovY: .335 } };
  }
  view.draw({ mesh, rig, colors, level: 0, studio: {}, textured: true, ...shot });
}

function paste(dst: Uint8ClampedArray, pitch: number, x: number, y: number) {
  for (let row = 0; row < height; row++) {
    dst.set(view.raster.color.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * pitch + x) * 4);
  }
}

function label(dst: Uint8ClampedArray, pitch: number, x: number, y: number, text: string) {
  for (const ch of text.toUpperCase()) {
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
      if (glyphPixel(ch.charCodeAt(0), c, r)) dst.set([224, 237, 241, 255], ((y + r) * pitch + x + c) * 4);
    }
    x += 6;
  }
}

const selected = process.argv.slice(2);
for (const name of selected) if (!rig.clips.has(name)) throw new Error("Unknown clip " + name);
const strip = new Uint8ClampedArray(8 * width * (height + bar) * 4).fill(30);
const panels = new Uint8ClampedArray(span * rows * 4).fill(30);
for (const [name, clip] of rig.clips) {
  if (selected.length && !selected.includes(name)) continue;
  const state = new AnimState();
  state.mode = MODE_SWIM;
  state.grounded = false;
  state.out = name === "torpor_eat";
  state.layer = state.out ? LAYER_EAT : LAYER_FLINCH;
  const layered = name === "flinch" || state.out;
  const ticks = clip.loop ? clip.frames : clip.frames - 1;
  const temp = mkdtempSync(join(tmpdir(), "anglerfish-film-"));
  const master = join(temp, "samples.mp4");
  const encode = Bun.spawn(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba",
    "-s", span + "x" + rows, "-framerate", "60", "-i", "-", "-threads", "1", "-c:v", "libx264",
    "-pix_fmt", "yuv420p", "-crf", "16", "-preset", "veryfast", master], { stdin: "pipe", stderr: "inherit" });
  try {
    panels.fill(30);
    for (const [i, angle] of ["SIDE", "TOP", "THREE-QUARTER", "RIDER"].entries()) {
      const x = i % 2 * width, y = (i >> 1) * (height + bar);
      label(panels, span, x + 6, y + 5, name + " / " + angle);
    }
    for (let step = 0; step < ticks * 2 + (clip.loop ? 0 : 1); step++) {
      if (layered) creaturePose(anim, state, step / 2, rig.a);
      else sampleClip(clip, step / 2, rig.a);
      solve(rig, rig.a, rig.solved);
      for (let i = 0; i < 4; i++) {
        draw(i);
        paste(panels, span, i % 2 * width, (i >> 1) * (height + bar) + bar);
      }
      encode.stdin.write(panels);
      await encode.stdin.flush();
    }
    encode.stdin.end();
    if (await encode.exited) throw new Error("Could not render " + name);
    for (const speed of ["1X", "1-4X"]) {
      const badge = new Uint8ClampedArray(42 * bar * 4).fill(30);
      for (let i = 3; i < badge.length; i += 4) badge[i] = 255;
      label(badge, 42, 6, 5, speed.replace("-", "/"));
      writeFileSync(join(temp, speed + ".png"), encodePng(42, bar, badge));
    }
    const filter = "[0:v]split[a][b];[a]fps=30,setpts=PTS-STARTPTS[n];[b]setpts=4*(PTS-STARTPTS),fps=30[s];[n][1:v]overlay=W-w:0[real];[s][2:v]overlay=W-w:0[slow];[real][slow]concat=n=2:v=1:a=0";
    const mux = Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", "-i", master, "-i", join(temp, "1X.png"), "-i", join(temp, "1-4X.png"), "-filter_complex", filter,
      "-threads", "1", "-pix_fmt", "yuv420p", "-crf", "18", "-movflags", "+faststart", join(films, name + ".mp4")]);
    if (mux.exitCode) throw new Error(mux.stderr.toString());
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  if (name === "swim") {
    for (let i = 0; i < 8; i++) {
      sampleClip(clip, ticks * i / 8, rig.a);
      solve(rig, rig.a, rig.solved);
      draw(1);
      paste(strip, width * 8, width * i, bar);
      label(strip, width * 8, width * i + 6, 5, "SWIM / " + i * 12.5 + "%");
    }
    writeFileSync(join(out, "swim-wave.png"), encodePng(width * 8, height + bar, strip));
  }
  console.log(name);
}
