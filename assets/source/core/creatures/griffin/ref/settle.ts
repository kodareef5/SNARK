// How a fallen griffin settles: drops it from the death clip's limp frame onto a slope, as tests/creatures/ragdoll.test.ts
// does, and prints for each of that test's six headings how long it takes to fall asleep and the joint that ends
// farthest past its limit. Given a heading, it prints instead how far each body moved in each quarter second, to find
// what keeps moving. After changing the ragdoll in rig-spec.ts, `bun run art -- core:griffin --repack` and run this.
//   bun assets/source/core/creatures/griffin/ref/settle.ts [slope, 0.35] [heading in radians]
import { readFileSync } from "node:fs";
import { sampleClip } from "../../../../../../shared/anim/clip.ts";
import { Ragdoll } from "../../../../../../shared/anim/ragdoll.ts";
import { buildRig } from "../../../../../../shared/anim/rigs.ts";
import { Solved, solve } from "../../../../../../shared/anim/skeleton.ts";
import { parsePack } from "../../../../../../shared/pack/pack.ts";
import { TERRAIN_CELL } from "../../../../../../shared/world/heightfield.ts";
import { flatWorld } from "../../../../../../tests/fixtures/world.ts";

const slope = Number(process.argv[2] ?? 0.35);
const pack = parsePack(readFileSync(new URL("../griffin.snpk", import.meta.url)));
const rig = buildRig(pack.header.rigs.find((r) => r.id === "core:griffin")!, pack.clips)!;
const pose = (frame: number): Solved => {
  const out = new Solved(rig.bones);
  sampleClip(rig.clips.get("death")!, frame, rig.a);
  solve(rig, rig.a, out);
  return out;
};
const w = flatWorld();
for (let j = 0; j < w.hf.nz; j++) for (let i = 0; i < w.hf.nx; i++) w.hf.setSample(i, j, (i * TERRAIN_CELL - 64) * slope);
const names = Array.from({ length: rig.ragdoll!.bone.length }, (_, i) => rig.names[rig.ragdoll!.bone[i]!] ?? `body ${i}`);
const DEG = 180 / Math.PI;

function settle(yaw: number, tell: boolean): string {
  const doll = new Ragdoll(rig, rig.ragdoll!);
  doll.start(pose(rig.ragdoll!.limp), pose(rig.ragdoll!.limp - 1), 60, w.hf.heightAt(60, 64), 64, yaw, 1);
  let last = Float64Array.from(doll.x), asleep = Infinity;
  for (let step = 1; step <= 600 && asleep === Infinity; step++) {
    const moving = doll.step(w, 1 / 60);
    if (tell && (step % 15 === 0 || !moving)) {
      const moved = names.map((n, i) => `${n} ${(100 * Math.hypot(doll.x[i * 3]! - last[i * 3]!, doll.x[i * 3 + 1]! - last[i * 3 + 1]!, doll.x[i * 3 + 2]! - last[i * 3 + 2]!)).toFixed(1)}`);
      console.log(`${(step / 60).toFixed(2)} s: ${moved.join(", ")} cm`);
      last = Float64Array.from(doll.x);
    }
    if (!moving) asleep = step / 60;
  }
  // The joint farthest past its limit, and how far under the ground its lowest capsule is.
  let worst = "none", most = 0;
  for (let i = 1; i < doll.n; i++) {
    const [swing, twist] = doll.bend(i);
    const over = Math.max(swing - doll.def.swing[i]!, twist - doll.def.twist[i]!);
    if (over > most) [most, worst] = [over, `${names[i]} swing ${(swing * DEG).toFixed(0)} of ${(doll.def.swing[i]! * DEG).toFixed(0)}, twist ${(twist * DEG).toFixed(0)} of ${(doll.def.twist[i]! * DEG).toFixed(0)}`];
  }
  return `asleep at ${asleep.toFixed(2)} s; past its limit: ${worst}; deepest ${(doll.deepest(w) * 100).toFixed(1)} cm`;
}

if (process.argv[3] !== undefined) console.log(settle(Number(process.argv[3]), true));
else for (let k = 0; k < 6; k++) console.log(`heading ${(k * 1.05).toFixed(2)}: ${settle(k * 1.05, false)}`);
