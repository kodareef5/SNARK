// The fitter reads the same quantized bind surface that the player wears.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parsePack } from "../../../../../shared/pack/pack.ts";
import { unpackMeshes } from "../../../../../tools/pack/write.ts";

const [family, out] = process.argv.slice(2);
if (!family || !out) throw new Error("Supply a family name and scratch directory");
const file = new URL(`../${family}/${family}.snpk`, import.meta.url);
const pack = parsePack(readFileSync(file));
const meshes = unpackMeshes(pack);
const body = meshes.find(m => m.id === "core:" + family)!.lods[0]!;
const rig = pack.header.rigs[0]!;
writeFileSync(join(out, "rig.json"), JSON.stringify({ names: rig.names, rest: rig.rest, parent: rig.parent }));
for (const key of ["positions", "indices", "joints", "weights", "bones", "normals"] as const) {
  const data = body[key];
  if (data) writeFileSync(join(out, key + ".bin"), new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
}
const saddle = meshes.find(m => m.id.endsWith("/worn"));
if (saddle) writeFileSync(join(out, "saddle.bin"), new Uint8Array(saddle.lods[0]!.positions.buffer));
if (process.argv.includes("--motion")) {
  const clips = pack.clips.clips.filter(clip => clip.id.startsWith(rig.id + "/")).map(clip => {
    const name = clip.id.slice(rig.id.length + 1);
    writeFileSync(join(out, name + ".rot.f32"), Buffer.from(clip.rot.buffer, clip.rot.byteOffset, clip.rot.byteLength));
    writeFileSync(join(out, name + ".root.f32"), Buffer.from(clip.root.buffer, clip.root.byteOffset, clip.root.byteLength));
    return { name, frames: clip.frames, loop: clip.loop };
  });
  writeFileSync(join(out, "clips.json"), JSON.stringify({ clips, footfalls: rig.footfalls, strides: rig.strides }));
}
