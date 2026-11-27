// What one flown helicopter costs a tick: the server's helicopter part (server/flight-heli.ts, the pilot's tick and
// look-ahead) timed over whole scenes, at the cap the command line gives. Prints the median, 90th, 99th and worst
// milliseconds a tick, the mean, steps a tick and microseconds a step, by the wall clock and by the process's own CPU
// time (which a busy machine's other work does not add to). Take it pinned on a quiet machine:
//
//   taskset -c 2 bun tools/flight/heli-cost.ts [--heliSteps 120] [--scenes slalom/2,orbit/1,pad/1,street/1] [--rounds 1]

import { heliFlight } from "../../server/flight-heli.ts";
import { HeliNear } from "../../shared/flight/heli-near.ts";
import { buildHeli } from "./heli-lab.ts";
import { heliScene, type HeliFamily } from "./heli-scenes.ts";
import { LAB_RULES } from "./lab.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (arg("--heliSteps")) LAB_RULES.FlightHeliStepsPerTick = arg("--heliSteps")!;
const scenes = (arg("--scenes") ?? "slalom/2,orbit/1,pad/1,street/1").split(",").map((s) => s.split("/") as [HeliFamily, string]);
const rounds = Number(arg("--rounds") ?? 1);
const ms: number[] = [], cpu: number[] = [];
let steps = 0, micros = 0, looked = 0, cpuSteps = 0, cpuAll = 0;
for (let r = 0; r < rounds; r++) {
  for (const [family, seed] of scenes) {
    const b = buildHeli(heliScene(family, Number(seed)), "pilot"), hf = heliFlight(b.lab.host), urban = b.lab.host.urban;
    const flies = urban.autopilot!;
    let tickCpu = 0;
    urban.autopilot = (e, body) => {
      const u = process.cpuUsage();
      const k = flies(e, body);
      const d = process.cpuUsage(u);
      tickCpu += d.user + d.system;
      return k;
    };
    let last = 0;
    for (let t = 0; t < b.scene.limit && !b.flyer.pilot.done; t++) {
      tickCpu = 0;
      b.lab.tick();
      const rep = hf.report();
      if (t > 0 && r === rounds - 1) {
        ms.push(rep.lastMicros / 1000);
        cpu.push(tickCpu / 1000);
        cpuAll += tickCpu;
        cpuSteps += rep.steps - last;
        if (rep.steps > last) {
          looked++;
          micros += rep.lastMicros;
          steps += rep.steps - last;
        }
      }
      last = rep.steps;
    }
    b.lab.host.shutdown();
  }
}
const all = ms.length, sorted = [...ms].sort((a, b) => a - b), cpuSorted = [...cpu].sort((a, b) => a - b);
const q = (p: number): string => sorted[Math.min(all - 1, Math.floor(p * all))]!.toFixed(3);
const qc = (p: number): string => cpuSorted[Math.min(all - 1, Math.floor(p * all))]!.toFixed(3);
console.log(`cap ${LAB_RULES.FlightHeliStepsPerTick ?? "default"}: ticks ${all}, median ${q(0.5)} ms, 90th ${q(0.9)}, 99th ${q(0.99)}, worst ${sorted[all - 1]!.toFixed(3)} ms, mean ${(ms.reduce((a, b) => a + b, 0) / all).toFixed(3)} ms, steps a tick ${(steps / all).toFixed(1)}, in ticks that stepped ${(micros / Math.max(1, steps)).toFixed(2)} µs a step`);
console.log(`  grids made ${HeliNear.builds}; cpu time: median ${qc(0.5)} ms, 90th ${qc(0.9)}, 99th ${qc(0.99)}, worst ${cpuSorted[all - 1]!.toFixed(3)} ms, mean ${(cpu.reduce((a, b) => a + b, 0) / all).toFixed(3)} ms, ${(cpuAll / Math.max(1, cpuSteps)).toFixed(2)} µs a step all in`);
