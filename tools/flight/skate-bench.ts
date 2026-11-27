// What riding a board by the pilot costs on the lab's world: microseconds a tick of the riding row (server/flight-skate.ts)
// and a look-ahead step, and steps a decision, over a few scenes of each family. Indicative only: the machine is shared.
//
//   bun tools/flight/skate-bench.ts [--scenes 3]

import { TICK_RATE } from "../../shared/coords.ts";
import { buildSkate } from "./skate-lab.ts";
import { SKATE_FAMILIES, skateScene } from "./skate-scenes.ts";

const i = process.argv.indexOf("--scenes"), n = i > 0 ? Number(process.argv[i + 1]) : 3;
const r1 = (v: number): number => Math.round(v * 10) / 10;
let ticks = 0, micros = 0, steps = 0, brake = 0, decisions = 0, most = 0;
for (const family of SKATE_FAMILIES) {
  let fTicks = 0, fMicros = 0, fSteps = 0, fDecisions = 0;
  for (let seed = 1; seed <= n; seed++) {
    let b;
    try {
      b = buildSkate(skateScene(family, seed), "pilot");
    } catch {
      continue;
    }
    const sk = b.lab.host.skating, before = sk.report();
    let t = 0;
    for (; t < b.scene.limit && !b.skater.pilot.done; t++) {
      b.lab.tick();
      most = Math.max(most, sk.report().lastMicros);
    }
    const after = sk.report();
    fTicks += t;
    fMicros += after.micros - before.micros;
    fSteps += after.steps - before.steps;
    brake += after.brakeSteps - before.brakeSteps;
    fDecisions += after.decisions - before.decisions;
    b.lab.host.shutdown();
  }
  console.log(`${family.padEnd(8)} ${r1(fMicros / Math.max(1, fTicks))} µs a tick, ${r1(fMicros / Math.max(1, fSteps))} µs a step, ${Math.round(fSteps / Math.max(1, fDecisions))} steps a decision, ${r1((fDecisions / Math.max(1, fTicks)) * TICK_RATE)} decisions a second`);
  ticks += fTicks;
  micros += fMicros;
  steps += fSteps;
  decisions += fDecisions;
}
console.log(`all      ${r1(micros / ticks)} µs a tick (worst ${Math.round(most)}), ${r1(micros / steps)} µs a step, ${Math.round(steps / decisions)} steps a decision, braking checks ${Math.round((100 * brake) / steps)}% more steps`);
