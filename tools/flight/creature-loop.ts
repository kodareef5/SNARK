// A tame pteranodon sent to a point as the `flyto` cheat and the go-there whistle send one, for 30 s: when it got there,
// the seconds it stood or hung still with somewhere to go, the changes of manoeuvre a second, and its path.
//
//   bun tools/flight/creature-loop.ts [--seeds 1,2,3,4] [--family open|wood|cliff|ledge] [--path out.json]

import { writeFileSync } from "node:fs";
import { TICK_RATE } from "../../shared/coords.ts";
import { buildCreature } from "./creature-lab.ts";
import { creatureScene, type CreatureFamily } from "./creature-scenes.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const seeds = (arg("--seeds") ?? "1,2,3,4").split(",").map(Number), family = (arg("--family") ?? "open") as CreatureFamily;
const paths: Record<string, number[][]> = {};
for (const seed of seeds) {
  const b = buildCreature(creatureScene(family, seed), "pilot"), ents = b.lab.world.ents, e = b.e, p = b.flyer.pilot;
  const path: number[][] = [];
  let still = 0, arrived = -1;
  for (let t = 0; t < 30 * TICK_RATE; t++) {
    b.lab.tick();
    const speed = Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!);
    if (!p.done && speed < 0.5) still++;
    if (p.done && arrived < 0) arrived = t + 1;
    if (t % 3 === 0) path.push([Math.round((t / TICK_RATE) * 10) / 10, +ents.x[e]!.toFixed(2), +ents.y[e]!.toFixed(2), +ents.z[e]!.toFixed(2), +speed.toFixed(2)]);
  }
  paths[`${family}-${seed}`] = path;
  console.log(`${family} ${seed}: arrived ${arrived < 0 ? "never" : (arrived / TICK_RATE).toFixed(1) + " s"}, still ${(still / TICK_RATE).toFixed(1)} s with somewhere to go, switches ${(p.counts.switches / 30).toFixed(2)}/s, contacts ${p.counts.hits}, rests ${p.counts.rests}`);
  b.lab.host.shutdown();
}
if (arg("--path")) writeFileSync(arg("--path")!, JSON.stringify(paths));
