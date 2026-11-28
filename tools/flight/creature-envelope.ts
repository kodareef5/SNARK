// Prints the measured envelope of every flying species (shared/flight/creature-measure.ts): wild, tamed and ridden, and
// tamed with nobody on it (flight free, as server/creatures.ts flies it), and what a step costs.
//
//   bun tools/flight/creature-envelope.ts [--cost]

import { creatureEnvelope } from "../../shared/flight/creature-measure.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { BTN_JUMP, BTN_SPRINT, Body, MODE_FLYER, stepBody, type MoveParams } from "../../shared/sim/character.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../decide/world.ts";

const reg = coreRegistry();
for (let k = 0; k < reg.move.length; k++) {
  const p = reg.move[k];
  if (!p?.flies) continue;
  const tamed = reg.tamedMove[k]!;
  const kinds: [string, MoveParams][] = [["wild", p], ["tamed, ridden", tamed], ["tamed, nobody on it", { ...tamed, staminaFly: 0, staminaFlySprint: 0 }]];
  for (const [name, q] of kinds) {
    const t0 = performance.now();
    const env = creatureEnvelope(q);
    const ms = performance.now() - t0;
    console.log(`${reg.ids[k]} ${name} (measured in ${ms.toFixed(1)} ms):`);
    console.log(Object.entries(env).map(([key, v]) => `  ${key} ${Math.round((v as number) * 1000) / 1000}`).join("\n"));
  }
}

if (process.argv.includes("--cost")) {
  const l = lab(flatMap(4), 1);
  const kind = reg.index.get("core:pteranodon")!, p = reg.tamedMove[kind]!;
  const b = new Body();
  const times: number[] = [];
  for (let rep = 0; rep < 20; rep++) {
    b.x = b.z = 64;
    b.y = 40;
    b.vx = b.vy = b.vz = 0;
    b.mode = MODE_FLYER;
    const t0 = performance.now();
    for (let t = 0; t < 1000; t++) stepBody(l.world, b, 0, 127, (t * 37) & 0xffff, 0, BTN_JUMP | BTN_SPRINT, p, TICK_DT);
    times.push(((performance.now() - t0) / 1000) * 1000);
  }
  times.sort((a, c) => a - c);
  console.log(`a flying step: ${times[10]!.toFixed(2)} µs median of 20 runs of 1000, ${times[19]!.toFixed(2)} worst`);
  l.host.shutdown();
}
