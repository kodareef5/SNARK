// What one flown helicopter costs a tick: the server's helicopter part (server/flight-heli.ts, the pilot's tick and
// look-ahead) timed over whole scenes, at the cap the command line gives. Prints the median, 90th, 99th and worst
// milliseconds a tick, the mean, steps a tick and microseconds a step, and the dearest ticks. A busy machine's other work
// and the collector land in some ticks: take it pinned on a quiet machine, the second round warm:
//
//   taskset -c 2 bun tools/flight/heli-cost.ts [--heliSteps 120] [--scenes slalom/2,orbit/1,pad/1,street/1] [--rounds 1]
//
// With `--looks 5000` it instead takes one pilot of slalom 2 at its 400th tick and has it look that many times from
// there, whole looks with no cap: microseconds a step all in, milliseconds a look, and what the heap grew by.

import { heliFlight } from "../../server/flight-heli.ts";
import { HeliNear } from "../../shared/flight/heli-near.ts";
import { Budget, Crowd } from "../../shared/flight/pilot.ts";
import { buildHeli } from "./heli-lab.ts";
import { heliScene, type HeliFamily } from "./heli-scenes.ts";
import { LAB_RULES } from "./lab.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (arg("--heliSteps")) LAB_RULES.FlightHeliStepsPerTick = arg("--heliSteps")!;
if (arg("--looks")) {
  const b = buildHeli(heliScene("slalom", 2), "pilot"), w = b.lab.world, n = Number(arg("--looks"));
  for (let t = 0; t < 400; t++) b.lab.tick();
  const p = b.flyer.pilot, budget = new Budget(), crowd = new Crowd();
  const run = (k: number): void => {
    for (let i = 0; i < k; i++) {
      budget.left = budget.full = Infinity;
      // A look now, every time: as a gate passed asks for one.
      (p as unknown as { urgent: boolean }).urgent = true;
      p.tick(w, 1000 + i, crowd, budget);
    }
  };
  run(Math.min(2000, n));
  Bun.gc(true);
  const heap = process.memoryUsage().heapUsed, steps = budget.steps, t0 = performance.now();
  run(n);
  const ms = performance.now() - t0;
  Bun.gc(true);
  console.log(`${n} looks, ${budget.steps - steps} steps: ${((ms * 1000) / (budget.steps - steps)).toFixed(3)} µs a step all in, ${(ms / n).toFixed(3)} ms a look, heap grew ${process.memoryUsage().heapUsed - heap} bytes`);
  b.lab.host.shutdown();
  process.exit(0);
}
const scenes = (arg("--scenes") ?? "slalom/2,orbit/1,pad/1,street/1").split(",").map((s) => s.split("/") as [HeliFamily, string]);
const rounds = Number(arg("--rounds") ?? 1);
const ms: number[] = [], worst: { at: string; ms: number; steps: number; grids: number }[] = [];
let steps = 0, micros = 0;
for (let r = 0; r < rounds; r++) {
  for (const [family, seed] of scenes) {
    const b = buildHeli(heliScene(family, Number(seed)), "pilot"), hf = heliFlight(b.lab.host);
    let last = 0;
    for (let t = 0; t < b.scene.limit && !b.flyer.pilot.done; t++) {
      const grids = HeliNear.builds;
      b.lab.tick();
      const rep = hf.report();
      if (t > 0 && r === rounds - 1) {
        ms.push(rep.lastMicros / 1000);
        worst.push({ at: `${family}/${seed} tick ${t}`, ms: rep.lastMicros / 1000, steps: rep.steps - last, grids: HeliNear.builds - grids });
        if (rep.steps > last) {
          micros += rep.lastMicros;
          steps += rep.steps - last;
        }
      }
      last = rep.steps;
    }
    b.lab.host.shutdown();
  }
}
const all = ms.length, sorted = [...ms].sort((a, b) => a - b);
const q = (p: number): string => sorted[Math.min(all - 1, Math.floor(p * all))]!.toFixed(3);
console.log(`cap ${LAB_RULES.FlightHeliStepsPerTick ?? "default"}: ticks ${all}, median ${q(0.5)} ms, 90th ${q(0.9)}, 99th ${q(0.99)}, worst ${sorted[all - 1]!.toFixed(3)} ms, mean ${(ms.reduce((a, b) => a + b, 0) / all).toFixed(3)} ms, steps a tick ${(steps / all).toFixed(1)}, in ticks that stepped ${(micros / Math.max(1, steps)).toFixed(2)} µs a step`);
console.log(`  grids made ${HeliNear.builds}`);
worst.sort((a, b) => b.ms - a.ms);
console.log(`  dearest ticks: ${worst.slice(0, 6).map((w) => `${w.at} ${w.ms.toFixed(2)} ms, ${w.steps} steps${w.grids ? `, ${w.grids} grid` : ""}`).join("; ")}`);
