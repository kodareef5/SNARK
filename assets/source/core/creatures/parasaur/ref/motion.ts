// Run with Bun from the repository root. The first argument names the review MP4.
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PARASAUR_DYES } from "../../../../../../content/creatures/parasaur.ts";
import { sampleClip } from "../../../../../../shared/anim/clip.ts";
import { CreatureAnim, creaturePose } from "../../../../../../shared/anim/creature.ts";
import { AnimState, CUE_LAND } from "../../../../../../shared/anim/pose.ts";
import { buildRig } from "../../../../../../shared/anim/rigs.ts";
import { solve } from "../../../../../../shared/anim/skeleton.ts";
import { parsePack } from "../../../../../../shared/pack/pack.ts";
import { coreRegistry } from "../../../../../../tests/fixtures/world.ts";
import { findAssets } from "../../../../../../tools/art/assets.ts";
import { materialsOf } from "../../../../../../tools/art/materials.ts";
import { Overlay } from "../../../../../../tools/art/sheet.ts";
import { ModelView } from "../../../../../../tools/snap.ts";
import { rgbaOf } from "../../../../../../tools/snap/files.ts";

const output = resolve(process.argv[2] ?? "var/parasaur/motion.mp4");
const asset = (await findAssets()).find(a => a.id === "core:parasaur")!;
const pack = parsePack(readFileSync(asset.file));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const registry = coreRegistry(), kind = registry.index.get(asset.id)!;
const move = registry.move[kind]!;
const anim = new CreatureAnim(rig, registry.runAt[kind]!, move.swimSpeed);
const fps = 30;
const width = 960, height = 540;
const view = new ModelView(pack, width, height, [.84, .85, .83]);
const grid = new Overlay(view);
const materials = materialsOf(asset);
for (const [i, tex] of (pack.header.textures ?? []).entries()) {
  const material = materials.find(m => tex.id === m.id + "/" + tex.role)!;
  view.texture(i, tex.role, rgbaOf(material, tex.role, tex.top).pictures);
}
const landingHeight = 2.5;
const landingTick = Math.ceil(Math.sqrt(2 * landingHeight / move.gravity) * fps);
const shots = [
  { name: "walk", label: `Walk   ·   ${move.walkSpeed.toFixed(2)} m/s`, frames: anim.walk!.frames * 3, view: 82 },
  { name: "run", label: `Run   ·   ${(move.walkSpeed * move.sprintMul).toFixed(2)} m/s`, frames: anim.run!.frames * 4, view: 73 },
  { name: "idle_graze", label: "Graze", frames: rig.clips.get("idle_graze")!.frames, view: 68 },
  { name: "idle_browse", label: "Browse", frames: rig.clips.get("idle_browse")!.frames, view: 77 },
  { name: "fall", label: "Fall and landing   ·   half speed", frames: (landingTick + anim.land!.frames + 4) * 2, view: 68 },
  { name: "swim", label: "Swim", frames: anim.swim!.frames * 2, view: 66 },
  { name: "call", label: "Call", frames: anim.call!.frames, view: 60 },
];
let end = 0;
const labels = shots.map(shot => {
  const start = end;
  end += shot.frames;
  return `drawtext=font='Sans':text='${shot.label}':fontsize=23:fontcolor=0x25332e:x=30:y=24:enable='between(n,${start},${end - 1})'`;
});
mkdirSync(dirname(output), { recursive: true });
const partial = output + ".partial.mp4";
const encoder = Bun.spawn(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba",
  "-s", `${width}x${height}`, "-framerate", String(fps), "-i", "pipe:0", "-vf", labels.join(","),
  "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", partial],
{ stdin: "pipe", stderr: "inherit" });

for (const shot of shots) {
  const clip = rig.clips.get(shot.name)!;
  for (let frame = 0; frame < shot.frames; frame++) {
    let altitude = 0;
    if (shot.name === "fall") {
      const tick = frame / 2, state = new AnimState();
      altitude = Math.max(0, landingHeight - .5 * move.gravity * (tick / fps) ** 2);
      state.grounded = tick >= landingTick;
      if (state.grounded) { state.cue = CUE_LAND; state.cueStart = landingTick; }
      creaturePose(anim, state, tick, rig.a);
    } else {
      sampleClip(clip, frame, rig.a);
    }
    solve(rig, rig.a, rig.solved);
    if (altitude) for (let i = 1; i < rig.solved.pos.length; i += 3) rig.solved.pos[i]! += altitude;
    const close = shot.name === "call", water = shot.name === "swim";
    const head = rig.sections.head * 3;
    const centre: [number, number, number] = close
      ? [0, rig.solved.pos[head + 1]! + .36, rig.solved.pos[head + 2]! - .08]
      : [0, 2.03 + .70 * altitude, -.70];
    view.draw({ mesh: pack.meshIndex.get(asset.id)!, level: 0, rig, colors: PARASAUR_DYES,
      around: shot.view, above: 7, centre, radius: close ? 1.5 : 2.86, textured: true, studio: {} });
    if (!close) {
      const stride = rig.strides.get(shot.name) ?? 0;
      const offset = stride * frame / clip.frames % 1;
      const h = water ? rig.mid : 0;
      for (let z = -6; z <= 5; z++) grid.line(-1.8, h, z - offset, 1.8, h, z - offset, water ? [175, 199, 200] : [186, 193, 187], false, 1);
      for (const x of [-1.8, 1.8]) grid.line(x, h, -6, x, h, 5, [181, 190, 184], false, 1);
    }
    encoder.stdin.write(view.raster.color);
    await encoder.stdin.flush();
  }
}
encoder.stdin.end();
if (await encoder.exited !== 0) throw new Error("The parasaur film encoder failed");
renameSync(partial, output);
