// Times the shared pose solve for one body a frame: the griffin beside the Rex and the Pteranodon.
//   bun tools/griffin/pose-cost.ts
//
// A frame of a body is a clip sampled between two ticks and the skeleton solved from it. The client solves through
// BoundSkeleton, which has a short path for a rig whose joints only turn; the griffin's wings fold by sliding their
// joints, so it takes the long one.

import { readFileSync } from "node:fs";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { BoundSkeleton, Solved } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";

const ROUNDS = 200_000;
for (const [name, clip] of [["griffin", "walk"], ["griffin", "idle"], ["rex", "walk"], ["pteranodon", "walk"], ["pteranodon", "fly"]] as const) {
  const pack = parsePack(new Uint8Array(readFileSync(`assets/source/core/creatures/${name}/${name}.snpk`)));
  const rig = buildRigs(pack.header.rigs, pack.clips).get(`core:${name}`)!;
  const c = rig.clips.get(clip)!, pose = new Pose(rig.bones), solved = new Solved(rig.bones), bound = new BoundSkeleton(rig);
  const run = (rounds: number): number => {
    const from = performance.now();
    for (let i = 0; i < rounds; i++) {
      sampleClip(c, (i * 0.37) % c.frames, pose);
      bound.solve(pose, solved, rig.rest, null);
    }
    return ((performance.now() - from) * 1000) / rounds;
  };
  run(20_000);
  const times = [run(ROUNDS), run(ROUNDS), run(ROUNDS)].sort((a, b) => a - b);
  console.log(`${name.padEnd(11)} ${clip.padEnd(5)} ${String(rig.bones).padStart(3)} bones, ${c.joints?.length ?? 0} sliding: ${times[0]!.toFixed(2)} microseconds a body a frame (${times[2]!.toFixed(2)} at worst of three)`);
}
