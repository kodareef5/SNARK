// Read the local rotations that the native player decodes from the Stego pack.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parsePack } from "../../../../../shared/pack/pack.ts";

const [path, output] = process.argv.slice(2);
if (!path || !output) throw new Error("Supply the native Stego pack and an output JSON path");
const bytes = readFileSync(path);
const pack = parsePack(bytes);
const rig = pack.header.rigs.find(r => r.names?.includes("plate_15"));
if (!rig?.names || !rig.parent) throw new Error("The Stego plate rig is missing");
const clips = ["attack", "attack_right", "walk", "run", "turn", "idle", "idle_look", "idle_graze"].map(name => {
  const clip = pack.clips.clips.find(c => c.id === "core:stego/" + name);
  if (!clip || clip.bones !== rig.names!.length) throw new Error("Missing Stego motion for " + name);
  return { name, frames: clip.frames, loop: clip.loop, rot: Array.from(clip.rot) };
});
writeFileSync(output, JSON.stringify({ pack: createHash("sha256").update(bytes).digest("hex"),
  names: rig.names, parent: rig.parent, rest: rig.rest, clips }));
