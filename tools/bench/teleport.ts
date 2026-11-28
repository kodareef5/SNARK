// Rows for the teleporter (planning/workstreams/teleporters.md): what a begin costs, what the go costs for 5 bodies, 40,
// and 64 rexes (more than a pad holds, so most are refused a place: the worst the proof does), and the engine's tick
// with nothing under way. `taskset -c 4 bun tools/bench/teleport.ts`, then again on another core.

import { Teleports } from "../../server/teleport.ts";
import type { TeleportRules } from "../../server/api/teleport.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { device, onPad, pad, padCamp, stand } from "../../tests/fixtures/teleport.ts";
import { creature, record } from "../../tests/kit/kit.ts";

const RULES: TeleportRules = { friendlyOnly: false, wild: true, vehicles: false, combatTicks: 0, deny: [], most: 255 };
const median = (a: number[]): number => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
const quiet = console.log;

/** Times each call of a private method of Teleports into `into`, in µs. */
function timed(name: string, into: number[]): void {
  const proto = Teleports.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const was = proto[name]!;
  proto[name] = function (this: Teleports, ...a: unknown[]) {
    const t0 = performance.now();
    const out = was.apply(this, a);
    into.push((performance.now() - t0) * 1000);
    return out;
  };
}

const begins: number[] = [];
const fires: number[] = [];
const locks: number[] = [];
timed("begin", begins);
timed("fire", fires);
timed("lock", locks);
const faults: number[] = [];
const aheads: number[] = [];
timed("farFault", faults);
timed("aheadOf", aheads);
const holds: number[] = [];
const PARTS = ["gather", "tellNear", "send", "leftBehind", "farBodies", "spot", "move", "brace", "land", "finish", "pad", "onPad", "starterFault"];
const parts = new Map(PARTS.map((n) => [n, [] as number[]]));
for (const [n, a] of parts) timed(n, a);
const sum = (a: number[]): number => a.reduce((x, y) => x + y, 0);

function trips(species: string, others: number, runs: number, back: boolean): { loop: number; begin: number; lock: number; fire: number; went: number; offered: number } {
  console.log = () => {};
  const { h, ada, at } = padCamp({ place: { map: writeMap(flatMap(8)), at: () => ({ x: 128, z: 128 }) } });
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 200, z: at.z });
  stand(h, ada, a);
  for (let k = 0; k < others; k++) {
    const ring = 3 + (k % 3) * 2.5, ang = (k / others) * Math.PI * 2 * 3.1;
    creature(h, species, onPad(h, a, Math.sin(ang) * ring, Math.cos(ang) * ring));
  }
  h.run(500);
  console.log = quiet;
  const ctx = h.host.teleports.ctx as { hold: (chunk: number, on: boolean) => void };
  const hold = ctx.hold;
  ctx.hold = (chunk, on) => {
    const t0 = performance.now();
    hold(chunk, on);
    if (on) holds.push((performance.now() - t0) * 1000);
  };
  begins.length = locks.length = fires.length = faults.length = aheads.length = holds.length = 0;
  for (const a of parts.values()) a.length = 0;
  let went = 0;
  const pads = [device(h, a).id, device(h, b).id];
  let offered = 0;
  for (let i = 0; i < runs; i++) {
    // To and fro where all fit; else always from the first pad, the starter stood back, what went staying on the far one.
    if (i > 0 && !back) {
      console.log = () => {};
      stand(h, ada, a);
      console.log = quiet;
    }
    const [from, to] = back && i % 2 === 1 ? [pads[1]!, pads[0]!] : pads;
    const id = h.host.teleports.begin({ from: from!, to: to!, by: record(h, ada).pid, chargeTicks: 2, rules: RULES, look: "pad" });
    if (typeof id === "string") throw new Error(`${id} after ${i} trips: ${h.host.teleports.cancelled} called off, ${JSON.stringify(h.host.teleports.last)}`);
    h.server.tick();
    h.server.tick();
    h.server.tick();
    went += h.host.teleports.last.went;
    offered += h.host.teleports.last.went + h.host.teleports.last.stayed.length;
  }
  // Begins and calls off in a loop, no tick between: a begin with its cancel, without a timer round each call.
  let loop = 0;
  if (back) {
    console.log = () => {};
    stand(h, ada, a);
    console.log = quiet;
    const n = 300, by = record(h, ada).pid, api = h.host.teleports.api("bench");
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      const id = h.host.teleports.begin({ from: pads[0]!, to: pads[1]!, by, chargeTicks: 120, rules: RULES, look: "pad" });
      if (typeof id === "string") throw new Error(id);
      api.cancel(id, "");
    }
    loop = ((performance.now() - t0) * 1000) / n;
  }
  h.host.shutdown();
  if (process.env.PARTS) console.error(`  per trip: ${[...parts].map(([n, a]) => `${n} ${(sum(a) / runs).toFixed(1)} (${a.length > 0 ? median(a).toFixed(1) : "-"} a call)`).join(", ")} µs`);
  console.error(`  begin parts: far proof ${median(faults).toFixed(1)} µs, chunks ahead ${median(aheads).toFixed(1)} µs, far chunk held ${median(holds).toFixed(1)} µs`);
  return { loop, begin: median(begins), lock: median(locks), fire: median(fires), went: went / runs, offered: offered / runs };
}

const idle = (): number => {
  console.log = () => {};
  const { h } = padCamp();
  console.log = quiet;
  const t = h.host.teleports;
  const n = 200000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) t.step();
  const us = ((performance.now() - t0) * 1000) / n;
  h.host.shutdown();
  return us;
};

const rows: [string, number, string, number][] = [];
const five = trips("dodo", 4, 41, true);
rows.push(["begin, one call timed", five.begin, "µs", 0], ["begin and cancel, in a loop", five.loop, "µs", 60], ["lock, 5 bodies", five.lock, "µs", 0], ["go, 5 bodies", five.fire, "µs", 80]);
const forty = trips("dodo", 39, 41, true);
rows.push(["lock, 40 bodies", forty.lock, "µs", 0], ["go, 40 bodies", forty.fire, "µs", 500]);
const rexes = trips("rex", 63, 21, false);
rows.push(["lock, 64 rexes offered", rexes.lock, "µs", 0], ["go, 64 rexes offered", rexes.fire, "µs", 1000], ["rexes that fit and went", rexes.went, "bodies", 0]);
rows.push(["step with nothing under way", idle(), "µs", 0]);
console.log("row".padEnd(30), "value".padStart(10), "gate".padStart(8));
for (const [name, v, unit, gate] of rows) console.log(name.padEnd(30), `${v.toFixed(2)} ${unit}`.padStart(12), gate > 0 ? `${gate} ${unit}` : "");
console.log(`bodies offered and moved a go: ${five.offered.toFixed(1)}/${five.went.toFixed(1)}, ${forty.offered.toFixed(1)}/${forty.went.toFixed(1)}, rexes ${rexes.offered.toFixed(1)}/${rexes.went.toFixed(1)}`);
