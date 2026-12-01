// Run from the repository root with Bun. The arguments are the output film and optional asset source tree.
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PARASAUR_DYES } from "../../../../../../content/creatures/parasaur.ts";
import { sampleClip } from "../../../../../../shared/anim/clip.ts";
import { Fall, layCorpse } from "../../../../../../shared/anim/corpse.ts";
import { CreatureAnim } from "../../../../../../shared/anim/creature.ts";
import { buildRig } from "../../../../../../shared/anim/rigs.ts";
import { solve } from "../../../../../../shared/anim/skeleton.ts";
import { parsePack } from "../../../../../../shared/pack/pack.ts";
import { flatWorld } from "../../../../../../tests/fixtures/world.ts";
import { findAssets } from "../../../../../../tools/art/assets.ts";
import { materialsOf } from "../../../../../../tools/art/materials.ts";
import { Overlay } from "../../../../../../tools/art/sheet.ts";
import { ModelView } from "../../../../../../tools/snap.ts";
import { rgbaOf } from "../../../../../../tools/snap/files.ts";

const output = resolve(process.argv[2] ?? "var/parasaur/death.mp4");
const source = resolve(process.argv[3] ?? "assets/source");
const asset = (await findAssets(source)).find(a => a.id === "core:parasaur")!;
const pack = parsePack(readFileSync(asset.file));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const anim = new CreatureAnim(rig, 1, 1);
const view = new ModelView(pack, 768, 432, [.79, .81, .79]);
const floor = new Overlay(view);
const materials = materialsOf(asset);
for (const [i, tex] of (pack.header.textures ?? []).entries()) {
  const material = materials.find(m => tex.id === m.id + "/" + tex.role)!;
  view.texture(i, tex.role, rgbaOf(material, tex.role, tex.top).pictures);
}

mkdirSync(dirname(output), { recursive: true });
const partial = output + ".partial.mp4";
const encoder = Bun.spawn(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", "768x432",
  "-framerate", "30", "-i", "pipe:0", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", partial],
{ stdin: "pipe", stderr: "inherit" });
const world = flatWorld();
const handoff = rig.ragdoll!.limp;
for (const around of [68, -109]) {
  let fall: Fall | null = null;
  let held = 0;
  for (let frame = 0; held < 18; frame++) {
    if (frame < handoff) {
      sampleClip(anim.death!, frame, rig.a);
      solve(rig, rig.a, rig.solved);
    } else {
      if (fall === null) fall = new Fall(layCorpse(anim, false, false, 64, 0, 64, 0, 1, rig.solved)!);
      else fall.tick(world);
      fall.ragdoll.pose(rig.solved);
      if (fall.still) held++;
    }
    view.draw({ mesh: pack.meshIndex.get(asset.id)!, level: 0, rig, colors: PARASAUR_DYES,
      around, above: 15, centre: [0, 1.5, -.45], radius: 2.55, textured: true, floor: 0, studio: {} });
    floor.ground([0, 0, -.45], 4, 1, 0);
    encoder.stdin.write(view.raster.color);
    await encoder.stdin.flush();
  }
}
encoder.stdin.end();
if (await encoder.exited !== 0) throw new Error("The parasaur film encoder failed");
renameSync(partial, output);
