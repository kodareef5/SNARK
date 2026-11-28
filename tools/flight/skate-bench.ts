// What riding boards by the pilot costs on the lab's world: the riding row (server/flight-skate.ts) timed tick by tick
// while one board rides each scene, or while seven more ride laps of their own on the same map sharing its cap
// (`--boards 8`). Prints, by count, the mean, median, 99th percentile and worst milliseconds a tick, the look-ahead
// steps a tick (mean and most), the steps taken from an earlier manoeuvre's run instead of stepping, and microseconds a
// stepped step. Pin it to a core (`taskset -c 2`) and read the load first: the machine is shared.
//
//   taskset -c 2 bun tools/flight/skate-bench.ts [--boards 1,8] [--scenes 3] [--first 1] [--families line,park] [--steps 600] [--noshare] [--top]

import { buildSkate, LAB_BOARDS } from "./skate-lab.ts";
import { SKATE_FAMILIES, skateScene, type SkateFamily } from "./skate-scenes.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const quantile = (v: number[], q: number): number => {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export interface SkateBench {
  boards: number;
  ticks: number;
  /** Ms of the riding row a tick: mean, median, 99th percentile, worst; and the steps of the worst tick. */
  mean: number;
  median: number;
  p99: number;
  worst: number;
  worstSteps: number;
  /** Look-ahead steps a tick, mean and most; the share of them taken from an earlier run; looks cut by the cap. */
  steps: number;
  mostSteps: number;
  shared: number;
  cut: number;
  /** Microseconds the riding row spent for each step it stepped (looks, reflexes and all); and, over ticks of 200 steps
   * or more, the least and the median microseconds a look-ahead step: the least is what a quiet core gives. */
  perStep: number;
  fullLeast: number;
  fullMedian: number;
}

export function benchSkate(boards: number, families: readonly string[], first: number, scenes: number, steps: string): SkateBench {
  LAB_BOARDS.n = boards;
  LAB_BOARDS.steps = steps;
  const times: number[] = [], stepped: number[] = [], top: { ms: number; steps: number }[] = [];
  let shared = 0, all = 0, cut = 0;
  for (const family of families) {
    for (let seed = first; seed < first + scenes; seed++) {
      let b;
      try {
        b = buildSkate(skateScene(family as SkateFamily, seed), "pilot");
      } catch {
        continue;
      }
      if (process.argv.includes("--noshare")) for (const s of [b.skater, ...b.laps.map((l) => l.skater)]) s.craft.share = false;
      const sk = b.lab.host.skating, start = sk.report();
      let last = start;
      for (let t = 0; t < b.scene.limit && !b.skater.pilot.done; t++) {
        b.lab.tick();
        const now = sk.report();
        times.push(now.lastMicros / 1000);
        stepped.push(now.lastSteps);
        top.push({ ms: now.lastMicros / 1000, steps: now.lastSteps });
        last = now;
      }
      shared += last.sharedSteps - start.sharedSteps;
      all += last.steps - start.steps;
      cut += last.cutCap - start.cutCap;
      b.lab.host.shutdown();
    }
  }
  const total = times.reduce((a, v) => a + v, 0), totalSteps = stepped.reduce((a, v) => a + v, 0);
  const full = top.filter((v) => v.steps >= 200).map((v) => (v.ms * 1000) / v.steps);
  const worst = top.reduce((a, v) => (v.ms > a.ms ? v : a), { ms: 0, steps: 0 });
  if (process.argv.includes("--top")) console.log(`slowest ticks: ${JSON.stringify(top.sort((a, b) => b.ms - a.ms).slice(0, 10).map((v) => ({ ms: r3(v.ms), steps: v.steps })))}`);
  return {
    boards, ticks: times.length,
    mean: r3(total / Math.max(1, times.length)), median: r3(quantile(times, 0.5)), p99: r3(quantile(times, 0.99)), worst: r3(worst.ms), worstSteps: worst.steps,
    steps: r3(totalSteps / Math.max(1, stepped.length)), mostSteps: Math.max(0, ...stepped), shared: r3(shared / Math.max(1, all)), cut,
    perStep: r3((total * 1000) / Math.max(1, all - shared)),
    fullLeast: r3(full.length ? Math.min(...full) : NaN), fullMedian: r3(quantile(full, 0.5)),
  };
}

if (import.meta.main) {
  const counts = (arg("--boards") ?? "1,8").split(",").map(Number);
  const families = arg("--families")?.split(",") ?? [...SKATE_FAMILIES];
  const first = Number(arg("--first") ?? 1), scenes = Number(arg("--scenes") ?? 3), steps = arg("--steps") ?? "";
  for (const n of counts) console.log(JSON.stringify(benchSkate(n, families, first, scenes, steps)));
}
