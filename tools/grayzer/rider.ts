// Fit the game's survivor exactly once in the local frame of the driver seat.
// All six of the IK targets follow that frame, so this remains valid across clips.
import { readFileSync, writeFileSync } from "node:fs";
import { writeBones } from "../../client/core/render/characters.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { defaultLook, lookColors, lookScales } from "../../shared/anim/look.ts";
import { createMountMotion, mountPose } from "../../shared/anim/mount.ts";
import { RIDER_TARGET_FLOATS, fitRiderControls } from "../../shared/anim/rider-controls.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { SEAT_DROP, riderTargets } from "../../shared/anim/seat.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { unpackMeshes } from "../pack/write.ts";
import { GRAYZER } from "../../content/creatures/grayzer.ts";
const human = parsePack(readFileSync("assets/source/core/humans/human-bodies/human-bodies.snpk"));
const grayzer = parsePack(readFileSync("assets/source/core/creatures/grayzer/grayzer.snpk"));
const rig = buildRig(grayzer.header.rigs[0]!, grayzer.clips)!;
sampleClip(rig.clips.get("idle")!, 0, rig.a);
solve(rig, rig.a, rig.solved);
const targets = new Float64Array(RIDER_TARGET_FLOATS);
if (!riderTargets(rig, rig.solved, ((GRAYZER[0] as import("../../shared/content/defs.ts").SpeciesDef).seats!)[0]!, targets)) throw Error("No driver targets");
const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES), scales = new Float32Array(HUMAN_BONES * 3), look = defaultLook();
const rest = Float32Array.from(human.header.rigs.find(r => r.id === "human_m")!.rest);
mountPose(createMountMotion(), { role: "ride", tick: 0, startTick: 0, durationTicks: 1 }, pose);
lookScales(look, scales);
solve(HUMAN, pose, solved, rest, scales);
const residuals = new Float64Array(4);
const residual = fitRiderControls(pose, solved, rest, scales, targets, true, residuals);
console.log("Rider IK residual metres", residual, ...residuals);
if (residual > .02) throw Error("Driver contact misses by more than 2 cm");
const mat = new Float32Array(HUMAN_BONES * 12), bodyColors = new Uint8Array(6);
lookColors(look, bodyColors);
writeBones(mat, 0, solved, rest, scales, 0, 0, 0, 0);
const parts = unpackMeshes(human).filter(m => /^core:human_m\/armor\/meridian\/(head|torso|hands|legs|feet)$/.test(m.id)).map(mesh => {
  const a = mesh.lods[0]!, p = new Float32Array(a.positions.length);
  for (let v = 0; v < p.length / 3; v++) for (let axis = 0; axis < 3; axis++) {
    let sum = axis === 1 ? -SEAT_DROP : 0;
    for (let k = 0; k < (a.weights ? 4 : 1); k++) {
      const w = a.weights?.[v * 4 + k] ?? 1, b = a.joints?.[v * 4 + k] ?? a.bones![v]!, i = b * 12 + axis * 4;
      sum += w * (mat[i]! * a.positions[v * 3]! + mat[i + 1]! * a.positions[v * 3 + 1]! + mat[i + 2]! * a.positions[v * 3 + 2]! + mat[i + 3]!);
    }
    p[3*v+axis] = sum;
  }
  return { p: Array.from(p,n=>+n.toFixed(5)), c: Array.from(a.colors,n=>n>=REGION_BASE ? bodyColors[n-REGION_BASE]! : n), f: Array.from(a.indices) };
});
if (parts.length !== 5) throw Error("Incomplete rider");
writeFileSync(process.argv[2]!,JSON.stringify(parts));
