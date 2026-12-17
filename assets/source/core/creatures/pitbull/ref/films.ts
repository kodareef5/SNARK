// nice -n 10 bun assets/source/core/creatures/pitbull/ref/films.ts [adult|pup] [--strips-only|--films-only] [clip ...]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LAYER_LEVELS } from "../../../../../../client/core/render/surface.ts";
import { PITBULL_REGIONS } from "../../../../../../content/creatures/pitbull.ts";
import { quatRotate } from "../../../../../../shared/math/quat.ts";
import { sampleClip } from "../../../../../../shared/anim/clip.ts";
import { Fall, layCorpse, SETTLE_TICKS } from "../../../../../../shared/anim/corpse.ts";
import { CreatureAnim } from "../../../../../../shared/anim/creature.ts";
import { buildRig } from "../../../../../../shared/anim/rigs.ts";
import { solve } from "../../../../../../shared/anim/skeleton.ts";
import { parsePack } from "../../../../../../shared/pack/pack.ts";
import { findAssets } from "../../../../../../tools/art/assets.ts";
import { materialsOf } from "../../../../../../tools/art/materials.ts";
import { rgbaOf } from "../../../../../../tools/snap/files.ts";
import { Overlay } from "../../../../../../tools/art/sheet.ts";
import { ModelView } from "../../../../../../tools/snap.ts";
import { glyphPixel } from "../../../../../../tools/snap/font.ts";
import { encodePng } from "../../../../../../tools/snap/png.ts";
import { flatWorld } from "../../../../../../tests/fixtures/world.ts";

const pup = process.argv[2] === "pup";
const form = pup ? "pitbull_pup" : "pitbull";
const dir = resolve(import.meta.dir, "../..", form);
const output = resolve(process.env.PITBULL_REVIEW_DIR ?? "var/pitbull");
const films = join(output, "films", pup ? "pup" : "adult");
mkdirSync(films, { recursive: true });
const pack = parsePack(readFileSync(join(dir, form + ".snpk")));
const mesh = pack.meshIndex.get("core:" + form)!;
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const width = 384, height = 240, labelHeight = 28;
const view = new ModelView(pack, width, height, [.86, .88, .88]);
const asset = (await findAssets()).find(a => a.id === "core:" + form)!;
const materials = materialsOf(asset);
for (const [slot, picture] of (pack.header.textures ?? []).entries()) {
  const material = materials.find(m => picture.id === m.id + "/" + picture.role);
  if (!material) throw new Error("No source for packed picture " + picture.id);
  view.texture(slot, picture.role, rgbaOf(material, picture.role, picture.top).pictures);
}
const material = pack.header.materials?.[0];
if (!material || [material.base, material.mask, material.mask2, material.mro, material.normal].some(slot => slot < 0)) {
  throw new Error("The review needs a textured pack with both dye masks.");
}
const reference = PITBULL_REGIONS.map(region => region.colors[0]![0]);
const grid = new Overlay(view);
const centre = [0, .335, 0] as const;
const size = pup ? .52 : 1;
const ownerRise = 1.6 / size - centre[1];
const ownerRange = Math.sqrt(5) / size;
const degrees = 180 / Math.PI;
const cameras = [
  { around: 90, above: 4, radius: .475 },
  { around: 38, above: 12, radius: .455 },
  { around: Math.atan2(1, -2) * degrees, above: Math.atan2(ownerRise, ownerRange) * degrees,
    radius: .75, perspective: { distance: Math.hypot(ownerRise, ownerRange), fovY: .48 } },
  { around: 0, above: 0, radius: .475 },
  { around: 25, above: 7, radius: .55, perspective: { distance: 1.20, fovY: .255 } },
  { around: 81, above: 5, radius: .55, perspective: { distance: 1.20, fovY: .255 } },
  { around: 55, above: 20, radius: .65, perspective: { distance: 1.60, fovY: .31 } },
  { around: 139, above: 34, radius: .65, perspective: { distance: 1.60, fovY: .31 } },
  { around: -38, above: 7, radius: .55, perspective: { distance: 1.20, fovY: .255 } },
];
const ink = [42, 54, 62, 255];
const label = (pixels: Uint8ClampedArray, span: number, x: number, y: number, text: string) => {
  for (const ch of text) {
    for (let c = 0; c < 5; c++) for (let r = 0; r < 7; r++) {
      if (!glyphPixel(ch.charCodeAt(0), c, r)) continue;
      const offset = ((y + r * 2) * span + x + c * 2) * 4;
      for (const d of [0, 4, span * 4, span * 4 + 4]) pixels.set(ink, offset + d);
    }
    x += 12;
  }
};
const paste = (pixels: Uint8ClampedArray, span: number, x: number, y: number) => {
  for (let r = 0; r < height; r++) pixels.set(view.raster.color.subarray(r * width * 4, (r + 1) * width * 4), ((r + y) * span + x) * 4);
};
const args = process.argv.slice(3);
const stripsOnly = args.includes("--strips-only"), filmsOnly = args.includes("--films-only");
if (stripsOnly && filmsOnly) throw new Error("Choose one output mode.");
const clipNames = args.filter(arg => !arg.startsWith("--"));
for (const name of clipNames) {
  if (!["extremes", "face", "gear", "dyes"].includes(name) && !rig.clips.has(name)) throw new Error("Unknown clip " + name);
}
const selected = (name: string) => !clipNames.length || clipNames.includes(name);
function draw(name: string, frame: number, camera: number, cycle = 0, settled = false, colors = reference, layer = 0) {
  const clip = rig.clips.get(name)!;
  sampleClip(clip, frame, rig.a);
  solve(rig, rig.a, rig.solved);
  if (settled) {
    const anim = new CreatureAnim(rig, 8.3, 1.4), world = flatWorld();
    const ragdoll = layCorpse(anim, false, false, 24, 0, 24, 0, size, rig.solved);
    if (!ragdoll) throw new Error("No ragdoll for " + form);
    const fall = new Fall(ragdoll);
    for (let t = 0; t < SETTLE_TICKS + 60 && !fall.still; t++) fall.tick(world);
    if (!fall.still) throw new Error("Ragdoll did not settle on level ground.");
    ragdoll.pose(rig.solved);
  }
  const phase = Math.min(1, frame / (clip.loop ? clip.frames : clip.frames - 1));
  const yaw = name === "turn" ? 90 * phase * phase * (3 - 2 * phase) : 0;
  const cameraShot = cameras[camera]!;
  let target: readonly [number, number, number] = name === "attack" && camera < 2 ? [0, centre[1], .10] as const : centre;
  let around = cameraShot.around - yaw;
  if (camera >= 4) {
    const face = camera === 4 || camera === 5 || camera === 8;
    const b = rig.names.indexOf(face ? "b_Head" : "b_Withers");
    const at = rig.solved.pos.subarray(b * 3, b * 3 + 3), q = rig.solved.rot;
    const v = new Float64Array(3);
    quatRotate(q, b * 4, 0, face ? 0 : .012, face ? .082 : -.01, v, 0);
    target = [at[0]! + v[0]!, at[1]! + v[1]!, at[2]! + v[2]!];
    quatRotate(q, b * 4, 0, 0, 1, v, 0);
    around += Math.atan2(v[0]!, v[2]!) * degrees;
  }
  view.draw({ mesh, rig, level: 0, colors, layer, textured: true, studio: {}, centre: target, ...cameraShot,
    around });
  if (camera >= 4) return;
  const distance = (rig.strides.get(name) ?? 0) * (cycle + phase) * (name === "backup" ? -1 : 1);
  const sin = Math.sin(yaw / degrees), cos = Math.cos(yaw / degrees);
  function groundLine(ax: number, az: number, bx: number, bz: number) {
    grid.line(cos * ax - sin * az, 0, sin * ax + cos * az,
      cos * bx - sin * bz, 0, sin * bx + cos * bz, [179, 186, 185], false, 1);
  }
  for (let step = -6; step <= 6; step++) {
    const z = step * .25 - distance % .25;
    groundLine(-.80, z, .80, z);
  }
  for (let x = -.75; x <= .75; x += .25) groundLine(x, -1.5, x, 1.5);
}
const extremes: [string, string, number, number, boolean?][] = [
  ["Settled sit", "sit", 16, 1], ["Head on paws", "idle_lie", 68, 0],
  ["Gallop gathered", "run", .96, 0], ["Gallop extended", "run", .36, 0],
  ["Torpor on the flank", "torpor_idle", 32, 1], ["Buckling rear legs", "death", 12, 0],
  ["Left pad at ear", "idle_scratch", 32, 1], ["Bite contact", "attack", 11, 0],
  ["Looking back", "idle_look", 35, 1], ["Jaw at full gape", "idle_yawn", 39, 1],
  ["Ears laid back", "pet", 29, 1], ["Ears pricked", "alert", 18, 1],
  ["Standing front", "idle", 0, 3], ["Seated front", "sit", 16, 3],
  ["Sternal front", "recover", 32, 3], ["Flank front", "torpor_idle", 32, 3],
  ["Death at release", "death", rig.ragdoll!.limp, 1], ["Ragdoll at rest", "death", 0, 1, true],
];
type Study = [string, string, number, number, boolean?, number[]?, number?];
const face: Study[] = [
  ["Left orbit and throat", "idle", 0, 4], ["Right orbit and throat", "idle", 0, 8],
  ["Lids open", "idle", 84, 4], ["Blink", "idle", 89, 4],
  ["Pant open", "idle", 27, 5], ["Pant closed", "idle", 66, 5],
  ["Yawn opens", "idle_yawn", 39, 5], ["Tongue and teeth", "idle_yawn", 39, 4],
  ["Bark one", "call", 7, 5], ["Bark two", "call", 21, 4], ["Bark three", "call", 35, 5],
  ["Lips on lunge", "attack", 9, 4], ["Gape before bite", "attack", 9, 5],
  ["Bite closes", "attack", 11, 5], ["Pet and lids", "pet", 29, 4],
  ["Rest on pads", "idle_lie", 68, 4], ["Scratch front", "idle_scratch", 32, 3],
  ["Scratch from owner", "idle_scratch", 32, 2],
  ["Mouth at gather", "run", .96, 4], ["Mouth at extension", "run", .36, 5],
];
const gear: Study[] = extremes.flatMap(([label, name, time, camera, dead]) => camera === 3 ? [] :
  [[label + " collar", name, time, 6, dead], [label + " pack", name, time, 7, dead]] as Study[]);
const dyes: Study[] = [
  ["Baked coat", "idle", 0, 1, false, [0, 0, 0, 0]], ["Slate blue", "idle", 0, 1],
  ["Baked muzzle", "idle", 0, 4, false, [0, 0, 0, 0]], ["Slate and amber", "idle", 0, 4],
  ...["Fawn", "Red", "Black", "Chocolate", "Brindle brown", "White"].map((label, i): Study => [
    label, "idle", 0, 1, false, [PITBULL_REGIONS[0]!.colors[i + 1]![0], ...reference.slice(1)],
  ]),
  ["Cream socks", "sit", 0, 1, false, [reference[0]!, PITBULL_REGIONS[1]!.colors[1]![0], ...reference.slice(2)]],
  ["Liver nose", "idle", 0, 4, false, [reference[0]!, reference[1]!, PITBULL_REGIONS[2]!.colors[1]![0], reference[3]!]],
  ["Black nose", "idle", 0, 4, false, [reference[0]!, reference[1]!, PITBULL_REGIONS[2]!.colors[2]![0], reference[3]!]],
  ["Dye mask check", "idle", 0, 1, false, [8, 7, 14, 6]],
  ["Brown eyes", "idle", 0, 4, false, [...reference.slice(0, 3), PITBULL_REGIONS[3]!.colors[1]![0]]],
  ["Hazel eyes", "idle", 0, 4, false, [...reference.slice(0, 3), PITBULL_REGIONS[3]!.colors[2]![0]]],
];
if (material.layer !== undefined && material.layer >= 0) {
  dyes.push(["Hurt", "idle", 0, 1, false, reference, LAYER_LEVELS / 2], ["Decay", "death", 38, 1, false, reference, LAYER_LEVELS]);
}
for (const [name, poses] of Object.entries({ extremes, face, gear, dyes })) {
  if (filmsOnly || !selected(name)) continue;
  const span = width * 2, rows = Math.ceil(poses.length / 2), rowHeight = height + labelHeight;
  const page = new Uint8ClampedArray(span * rowHeight * rows * 4).fill(247);
  for (const [i, [title, clip, time, camera, settled, colors, layer]] of (poses as Study[]).entries()) {
    draw(clip, clip === "run" ? time * rig.clips.get(clip)!.frames : time, camera, 0, settled, colors, layer);
    const x = i % 2 * width, y = Math.floor(i / 2) * rowHeight;
    paste(page, span, x, y + labelHeight);
    label(page, span, x + 10, y + 8, title);
  }
  writeFileSync(join(output, (pup ? "pup-" : "") + name + ".png"), encodePng(span, rowHeight * rows, page));
}
const actions = [...rig.clips].filter(([name]) => selected(name));
// An even interval can miss a bark or land on the same scratch stroke eight times.
const beats: Record<string, readonly number[]> = {
  run: [0, .16, .27, .36, .5, .75, .88, .96].map(phase => phase * rig.clips.get("run")!.frames),
  idle: [0, 19, 27, 54, 66, 84, 89, 105],
  attack: [0, 7, 9, 11, 13, 16, 18, 21],
  call: [0, 4, 7, 11, 18, 21, 32, 35],
  idle_shake: [0, 6, 12, 16, 19, 23, 33, 44],
  jump_back: [0, 4, 11, 19, 27, 33, 36, 42],
  idle_scratch: [0, 18, 27, 29, 32, 39, 52, 66],
  idle_stretch: [0, 14, 37, 55, 68, 83, 99, 118],
  death: [0, 4, 8, 12, 17, 22, 27, 38],
  torpor_in: [0, 6, 12, 19, 26, 35, 44, 56],
  torpor_out: [0, 9, 16, 23, 31, 42, 53, 72],
};
function proofSheet(camera: number, title: string) {
  const tileWidth = width / 2, tileHeight = height / 2;
  const rowHeight = tileHeight + labelHeight, span = tileWidth * 8;
  const sheetHeight = labelHeight + rowHeight * actions.length;
  const sheet = new Uint8ClampedArray(span * sheetHeight * 4).fill(255);
  label(sheet, span, 8, 8, (pup ? "PUP" : "ADULT") + "  /  " + title.toUpperCase());
  for (const [row, [name, clip]] of actions.entries()) {
    const stripWidth = width * 8, stripHeight = height + labelHeight;
    const strip = new Uint8ClampedArray(stripWidth * stripHeight * 4).fill(255);
    const top = labelHeight + row * rowHeight;
    for (let i = 0; i < 8; i++) {
      const frame = beats[name]?.[i] ?? (clip.loop ? i * clip.frames / 8 : i * (clip.frames - 1) / 7);
      const tick = "t" + Number(frame.toFixed(1));
      draw(name, frame, camera);
      paste(strip, stripWidth, i * width, labelHeight);
      label(strip, stripWidth, i * width + 8, 8, name + "  " + tick);
      for (let y = 0; y < tileHeight; y++) {
        for (let x = 0; x < tileWidth; x++) {
          const src = (2 * y * width + 2 * x) * 4;
          const dst = ((top + labelHeight + y) * span + i * tileWidth + x) * 4;
          for (let c = 0; c < 3; c++) {
            const pixels = view.raster.color, a = src + c, b = a + width * 4;
            sheet[dst + c] = (pixels[a]! + pixels[a + 4]! + pixels[b]! + pixels[b + 4]!) / 4;
          }
        }
      }
      label(sheet, span, i * tileWidth + 8, top + 8, i ? tick : name);
    }
    const file = name + (camera === 0 ? "" : "-owner") + ".png";
    writeFileSync(join(films, file), encodePng(stripWidth, stripHeight, strip));
  }
  const filename = (pup ? "pup-" : "adult-") + title + (clipNames.length ? "-preview" : "") + ".png";
  writeFileSync(join(output, filename), encodePng(span, sheetHeight, sheet));
}
if (!filmsOnly && actions.length) {
  proofSheet(0, "side");
  proofSheet(2, "owner");
}
if (stripsOnly) process.exit(0);
for (const [name, clip] of actions) {
  const span = width * 3, frameHeight = height + labelHeight;
  const pixels = new Uint8ClampedArray(span * frameHeight * 4);
  const temp = mkdtempSync(join(tmpdir(), "pitbull-film-"));
  function encoder(path: string, fps: number) {
    return Bun.spawn(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "rawvideo", "-pix_fmt", "rgba",
      "-s", span + "x" + frameHeight, "-framerate", String(fps), "-i", "pipe:0", "-threads", "1",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "veryfast", "-r", "30", path],
      { stdin: "pipe", stderr: "inherit" });
  }
  try {
    const native = encoder(join(temp, "native.mp4"), 30);
    const slow = encoder(join(temp, "slow.mp4"), 15);
    const stride = rig.strides.get(name), speed = rig.gaitSpeeds?.[name];
    const ticks = stride && speed ? 30 * stride / speed : clip.frames;
    pixels.fill(247);
    label(pixels, span, width + 8, 8, "Three-quarter");
    label(pixels, span, width * 2 + 8, 8, "Owner");
    const cycles = clip.loop ? Math.max(1, Math.ceil(44 / ticks)) : 1;
    async function writeFrame(file: typeof native, speedLabel: string) {
      for (let row = 0; row < labelHeight; row++) pixels.fill(247, row * span * 4, (row * span + width) * 4);
      label(pixels, span, 8, 8, name + "  " + speedLabel + "  Side");
      file.stdin.write(pixels);
      await file.stdin.flush();
    }
    for (let halfTick = 0; halfTick < 2 * ticks * cycles; halfTick++) {
      const time = halfTick / 2, nativeFrame = halfTick % 2 === 0, slowFrame = time < ticks;
      if (!nativeFrame && !slowFrame) continue;
      const cycle = clip.loop ? Math.floor(time / ticks) : 0;
      const frame = clip.loop ? ((time / ticks) - cycle) * clip.frames : Math.min(time, clip.frames - 1);
      for (let camera = 0; camera < 3; camera++) {
        draw(name, frame, camera, cycle);
        paste(pixels, span, width * camera, labelHeight);
      }
      if (nativeFrame) await writeFrame(native, "1x");
      if (slowFrame) await writeFrame(slow, "1/4x");
    }
    native.stdin.end();
    slow.stdin.end();
    if ((await Promise.all([native.exited, slow.exited])).some(code => code)) throw new Error("Could not encode " + name);
    writeFileSync(join(temp, "clips.txt"), "file 'native.mp4'\nfile 'slow.mp4'\n");
    const mux = Bun.spawnSync(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "concat", "-safe", "0",
      "-i", join(temp, "clips.txt"), "-c", "copy", "-movflags", "+faststart", join(films, name + ".mp4")]);
    if (mux.exitCode) throw new Error(mux.stderr.toString());
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  console.log(form, name);
}
