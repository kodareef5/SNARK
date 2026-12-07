// Read the local rotations that the native player decodes from the Stego pack.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parsePack } from "../../../../../shared/pack/pack.ts";
import { TEK_STEGO } from "../../../../../content/creatures/tek_stego.ts";

const [path, output] = process.argv.slice(2);
if (!path || !output) throw new Error("Supply the Stego pack and an output JSON path");
const bytes = readFileSync(path);
const pack = parsePack(bytes);
const rig = pack.header.rigs.find(r => r.names?.includes("plate_15"));
if (!rig?.names || !rig.parent) throw new Error("The Stego plate rig is missing");
const all = process.argv.includes("--all");
const prefix = rig.id + "/";
const motions = pack.clips.clips.filter(c => c.id.startsWith(prefix));
const accepted = ["attack", "attack_right", "walk", "run", "turn", "idle", "idle_look", "idle_graze"];
const clips = (all ? motions.map(c => c.id.slice(prefix.length)) : accepted).map(name => {
  const clip = motions.find(c => c.id === prefix + name);
  if (!clip || clip.bones !== rig.names!.length) throw new Error("Missing Stego motion for " + name);
  return { name, frames: clip.frames, loop: clip.loop, rot: Array.from(clip.rot) };
});
const combat = TEK_STEGO.find(d => d.type === "species")!.combat!;
const modes = combat.modes!.map(m => m.clip);
writeFileSync(output, JSON.stringify({ pack: createHash("sha256").update(bytes).digest("hex"),
  names: rig.names, parent: rig.parent, rest: rig.rest, clips,
  ...(all ? { modes, switchTicks: combat.switchTicks ?? 30 } : {}) }));
