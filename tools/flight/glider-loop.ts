// What the admin's `glider 60` flies, as numbers and with no browser: a civilian with a frond glider set down folded 60 m
// up, a spot on flat ground about 28 m off, flown by the server's flight row in a lab world. For each seed it prints the
// pulses of pace and the changes of manoeuvre a second, the seconds aloft barely moving with somewhere to go, the
// touchdown and the miss; `--path` writes one seed's path (time, x, y, z, speed, ten times a second) as JSON.
//
//   bun tools/flight/glider-loop.ts [--seeds 1,2,3,4,5,6] [--up 60] [--far 28] [--path <file> --seed 1] [--plain] [--hands]

import { writeFileSync } from "node:fs";
import { TICK_RATE } from "../../shared/coords.ts";
import { GATE_LAND } from "../../shared/flight/course.ts";
import { Rng } from "../../shared/rng.ts";
import { buildGlider, playGliderBuilt } from "./glider-lab.ts";
import type { GliderScene } from "./glider-scenes.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** The cheat's flight from `seed`: facing the spot give or take, as an admin looks at it, the spot `far` off give or take 15 %. */
function cheat(seed: number, up: number, far: number): GliderScene {
  const rng = new Rng(9_100_000 + seed), a = rng.range(0, 2 * Math.PI), d = far * rng.range(0.85, 1.15);
  const x = 256, z = 256, yaw = a + rng.range(-0.3, 0.3);
  return {
    family: "steep", seed, map: { kind: "flat", chunks: 8 }, pieces: [],
    start: { x, y: up, z, yaw }, stamina: 100,
    gates: [{ kind: GATE_LAND, x: x + Math.sin(a) * d, y: 0, z: z + Math.cos(a) * d, hw: 2, hh: 2, radius: 2 }],
    limit: Math.round((up / 1.5 + 20) * TICK_RATE), bound: 0, way: d,
  };
}

const seeds = (arg("--seeds") ?? "1,2,3,4,5,6").split(",").map(Number);
const up = Number(arg("--up") ?? 60), far = Number(arg("--far") ?? 28), mode = process.argv.includes("--plain") ? "base" : "pilot";
const pathSeed = Number(arg("--seed") ?? seeds[0]);
for (const seed of seeds) {
  const b = buildGlider(cheat(seed, up, far), mode);
  const lines: string[] = [];
  const p = playGliderBuilt(b, mode, lines);
  b.lab.host.shutdown();
  const ticks = lines.filter((l) => /^\d/.test(l));
  console.log(`seed ${seed}: landed ${p.arrived} in ${p.seconds.toFixed(1)} s, pulses ${p.pulses}/s, changes of manoeuvre ${p.switches}/s, still ${p.still} s, touchdown ${p.touchdown} m/s down ${p.touchLevel} level, miss ${p.miss} m, contacts ${p.contacts}, turn ${p.turn} deg/s, kept ${p.kept}`);
  if (process.argv.includes("--hands")) {
    // The manoeuvres in hand, in order, with the ticks each was held.
    const runs: string[] = [];
    let last = "", n = 0;
    for (const l of ticks) {
      const h = / hand (.*) keys /.exec(l)?.[1] ?? "";
      if (h === last) n++;
      else {
        if (n) runs.push(`${last} ${n}`);
        last = h;
        n = 1;
      }
    }
    runs.push(`${last} ${n}`);
    console.log(`  ${runs.join(", ")}`);
  }
  if (arg("--path") && seed === pathSeed) {
    const path: number[][] = [];
    for (const l of ticks) {
      const f = l.split(" "), t = Number(f[0]);
      if (t % 3 !== 0) continue;
      const vx = Number(f[8]), vy = Number(f[9]), vz = Number(f[10]);
      path.push([Math.round((t / TICK_RATE) * 100) / 100, Number(f[2]), Number(f[4]), Number(f[6]), Math.round(Math.hypot(vx, vy, vz) * 100) / 100]);
    }
    writeFileSync(arg("--path")!, JSON.stringify({ act: `glider ${up}`, seed, spot: [b.scene.gates[0]!.x, b.scene.gates[0]!.z], path }));
  }
}
