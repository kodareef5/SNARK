// The helislalom cheat's own course flown in a lab world for 30 s, as the trip films it, without a browser: the trip's
// world (flat, 8 chunks, the suit slalom's pylons round its middle) and the cheat itself (server/commands/flight-heli.ts
// slalomFlight) from where an admin stands and looks. Seed 1 is the trip's own stand (the middle, looking north); the
// others stand and look where their seed says. For each it prints gates passed, seconds under the course's height band,
// seconds hovering with somewhere to go, strikes and the rotor's state; `--path` writes the paths (time, x, y, z, speed,
// ten times a second) as JSON.
//
//   bun tools/flight/heli-loop.ts [--cheat "4 40"] [--seeds 1,2,3,4,5,6] [--seconds 30] [--path <file>]

import { writeFileSync } from "node:fs";
import { slalomFlight } from "../../server/commands/flight-heli.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { Rng } from "../../shared/rng.ts";
import { wallX, wallZ } from "../../tests/fixtures/decide-scenes.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../decide/world.ts";
import { HeliWatch } from "./heli-lab.ts";

function arg(name: string, or: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1]! : or;
}

const [n, spacing] = arg("--cheat", "4 40").split(/\s+/).map(Number) as [number, number];
const seeds = arg("--seeds", "1,2,3,4,5,6").split(",").map(Number), seconds = Number(arg("--seconds", "30")), out = arg("--path", "");
/** The suit slalom's oval as the trip lays it: its middle and half its length and width. */
const OVAL = { x: 256, z: 256 + 8 + 6 * 4 + 6, along: 8 + 6 * 4, across: 4 + 2.5 * 4 };
const paths: Record<string, number[][]> = {};
for (const seed of seeds) {
  const l = lab(flatMap(8), seed), w = l.world, ents = w.ents;
  for (let i = 0; i < 8; i++) {
    const t = Math.PI + ((i + 0.5) / 8) * 2 * Math.PI, u = Math.cos(t) * OVAL.along * 0.85, v = Math.sin(t) * OVAL.across * 0.85;
    const x = OVAL.x + v, z = OVAL.z + u;
    if (Math.abs(Math.sin(t)) * OVAL.along > Math.abs(Math.cos(t)) * OVAL.across) wallX(l, x - 1.5, x + 1.5, z);
    else wallZ(l, x, z - 1.5, z + 1.5);
  }
  const rng = new Rng(seed);
  const x = seed === 1 ? 256 : rng.range(120, 392), z = seed === 1 ? 256 : rng.range(120, 392), yaw = seed === 1 ? 0 : rng.range(-Math.PI, Math.PI);
  const { flown: f, said } = slalomFlight(l.host, x, z, yaw, 0, n, spacing);
  if (!f) {
    console.log(`seed ${seed}: ${said}`);
    l.host.shutdown();
    continue;
  }
  const e = f.e, path: number[][] = [];
  const watch = new HeliWatch(ents.y[e]!);
  let arrived = -1;
  for (let t = 0; t < seconds * TICK_RATE; t++) {
    l.tick();
    watch.tick(ents, e, f);
    if (f.pilot.done && arrived < 0) arrived = (t + 1) / TICK_RATE;
    if (t % 3 === 0) path.push([Math.round((t / TICK_RATE) * 100) / 100, Math.round(ents.x[e]! * 100) / 100, Math.round(ents.y[e]! * 100) / 100, Math.round(ents.z[e]! * 100) / 100, Math.round(Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) * 100) / 100]);
  }
  paths[seed] = path;
  const v = ents.vrow[e]!, c = f.pilot.counts;
  console.log(`seed ${seed} (${x.toFixed(0)}, ${z.toFixed(0)} looking ${((yaw * 180) / Math.PI).toFixed(0)}°): gates ${c.gates}/${f.course.n}${arrived >= 0 ? ` by ${arrived.toFixed(1)} s` : ""}, low ${watch.lowSeconds()} s, hover ${watch.hoverSeconds()} s, strikes ${c.hits} (worst ${c.worst.toFixed(1)} m/s), rotor ${ents.vehicleRotorCondition[v]!.toFixed(2)}; ${said.split(",")[0]}`);
  l.host.shutdown();
}
if (out) writeFileSync(out, JSON.stringify(paths));
