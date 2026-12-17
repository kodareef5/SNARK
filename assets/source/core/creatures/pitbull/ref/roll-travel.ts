// Run with Bun after packing both forms. Positive travel follows the dog's right.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { sampleClip } from "../../../../../../shared/anim/clip.ts";
import { buildRig } from "../../../../../../shared/anim/rigs.ts";
import { TICK_RATE } from "../../../../../../shared/coords.ts";
import { parsePack } from "../../../../../../shared/pack/pack.ts";
import { unpackMeshes } from "../../../../../../tools/pack/write.ts";
import { bounds, coatPatches } from "../../../../../../tools/pitbull/coat.ts";

async function roll(form: string) {
  const file = new URL(`../../${form}/${form}.snpk`, import.meta.url);
  const pack = parsePack(await Bun.file(file).bytes());
  const header = pack.header.meshes.find(m => m.id === "core:" + form)!;
  const rig = buildRig(pack.header.rigs[header.rig!]!, pack.clips)!;
  const mesh = unpackMeshes(pack).find(m => m.id === header.id)!;
  const lod = mesh.lods[0]!;
  const { vertices, joint, ribs } = coatPatches(lod, rig);
  const width = bounds(lod.positions, ribs, 0).width, depth = bounds(lod.positions, ribs, 1).width;
  const fullWidth = bounds(lod.positions, vertices, 0).width;
  if (joint("UpperArm_r", 0) >= joint("UpperArm_l", 0) || joint("Thigh_r", 0) >= joint("Thigh_l", 0)) {
    throw new Error(form + " right-side limbs must lie toward model −X");
  }
  const clip = rig.clips.get("trick_roll_over")!;
  sampleClip(clip, 0, rig.a);
  const start = rig.a.root[0]!;
  const travel = Array.from({ length: clip.frames }, (_, tick) => {
    sampleClip(clip, tick, rig.a);
    return start - rig.a.root[0]!;
  });
  console.log(`${form} at scale 1, rib width ${width.toFixed(4)} m, rib depth ${depth.toFixed(4)} m, ` +
    `whole width ${fullWidth.toFixed(4)} m, tick ${clip.frames - 1} right travel ${travel.at(-1)!.toFixed(4)} m`);
  return travel;
}

const adult = await roll("pitbull"), pup = await roll("pitbull_pup");
if (adult.length !== pup.length) throw new Error("The two forms have different roll timings");
const rows = [[`tick_${TICK_RATE}hz`, "adult_right_m_scale1", "adult_step_right_m_scale1",
  "pup_right_m_scale1", "pup_step_right_m_scale1"].join(",")];
for (let tick = 0; tick < adult.length; tick++) {
  const fields = [tick.toString()];
  for (const travel of [adult, pup]) {
    const here = travel[tick]!, last = travel[Math.max(0, tick - 1)]!;
    fields.push(String(here), String(here - last));
  }
  rows.push(fields.join(","));
}
const output = resolve(process.argv[2] ?? "var/pitbull/roll-travel.csv");
mkdirSync(dirname(output), { recursive: true });
await Bun.write(output, rows.join("\n") + "\n");
