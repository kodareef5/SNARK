// Rows for the teleporter (planning/workstreams/teleporters.md): what a begin costs, what the go costs for 5 bodies, 40,
// and 64 rexes (more than a pad holds, so most are refused a place: the worst the proof does), and the engine's tick
// with nothing under way. `taskset -c 4 bun tools/bench/teleport.ts`, then again on another core.

import { Teleports } from "../../server/teleport.ts";
import type { TeleportRules } from "../../server/api/teleport.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { PIECE, device, onPad, pad, padCamp, stand } from "../../tests/fixtures/teleport.ts";
import { creature, record } from "../../tests/kit/kit.ts";

/** Ticks a measured trip charges: the far side's 49 chunks wake two a tick before it. */
const CHARGE = 40;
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
if (process.env.PARTS) timed("farFault", faults);
if (process.env.PARTS) timed("aheadOf", aheads);
const parts2 = new Map(["warmOf", "inCylinder", "walledIn", "pad", "unitPids"].map((n) => [n, [] as number[]]));
if (process.env.PARTS) for (const [n, a] of parts2) timed(n, a);
const PARTS = ["gather", "tellNear", "send", "leftBehind", "farBodies", "spot", "move", "brace", "land", "finish", "pad", "onPad", "starterFault", "versionOf", "walledIn", "release", "standing", "regroup", "judge", "fits", "membersOf"];
const parts = new Map(PARTS.map((n) => [n, [] as number[]]));
if (process.env.PARTS) for (const [n, a] of parts) timed(n, a);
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

  begins.length = locks.length = fires.length = faults.length = aheads.length = 0;
  for (const a of parts.values()) a.length = 0;
  let went = 0;
  const pads = [device(h, a).id, device(h, b).id];
  let offered = 0;
  for (let i = 0; i < runs; i++) {
    // To and fro where all fit; else always from the first pad, the starter stood back, what went staying on the far one.
    if (i > 0 && !back) {
      console.log = () => {};
      // A trip the far pad had no room for leaves its notice first: the stand's own line is not checked.
      const p = onPad(h, a);
      h.say(ada, `tp ${p.x.toFixed(3)} ${p.y.toFixed(3)} ${p.z.toFixed(3)}`);
      h.run(300);
      console.log = quiet;
    }
    const [from, to] = back && i % 2 === 1 ? [pads[1]!, pads[0]!] : pads;
    // Long enough for the far side to wake a slice a tick before the go, as a real charge is.
    const id = h.host.teleports.begin({ from: from!, to: to!, by: record(h, ada).pid, chargeTicks: CHARGE, rules: RULES, look: "pad" });
    if (typeof id === "string") throw new Error(`${id} after ${i} trips: ${h.host.teleports.cancelled} called off, ${JSON.stringify(h.host.teleports.last)}`);
    for (let k = 0; k <= CHARGE; k++) h.server.tick();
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
  if (process.env.PARTS) console.error(`  begin parts: far proof ${median(faults).toFixed(1)} µs, chunks ahead ${median(aheads).toFixed(1)} µs`);
  return { loop, begin: median(begins), lock: median(locks), fire: median(fires), went: went / runs, offered: offered / runs };
}

/** A begin to far pads in cold woods, as nobody near them holds them; and the most the far side's waking costs a tick. */
function cold(): { begin: number; tick: number; chunks: number } {
  console.log = () => {};
  const N = 24;
  const allow = new Uint8Array(Math.ceil((N * N) / 8)).fill(255);
  const far: { x: number; z: number }[] = [];
  for (const cx of [10, 14, 18, 22]) for (const cz of [12, 20]) {
    const c = cz * N + cx;
    allow[c >> 3]! &= ~(1 << (c & 7));
    far.push({ x: cx * 64 + 32, z: cz * 64 + 32 });
  }
  const map = flatMap(N, { nodes: [{ seed: 5, perChunk: 80, kinds: [["core:tree", 3], ["core:rock", 1], ["core:bush", 2]], allowCell: 64, allow }] });
  const { h, ada, at } = padCamp({ place: { map: writeMap(map), at: () => ({ x: 100, z: 100 }) } });
  const a = pad(h, ada, at);
  const kind = h.reg.index.get("core:teleporter_large")!;
  const team = record(h, ada).team;
  const pads = far.map((p) => {
    const ref = h.world.structs.add(kind, p.x, h.world.hf.heightAt(p.x, p.z) + h.world.structs.halfYOf(kind), p.z, 0, team, 15000);
    h.host.fixtures.ensure(ref);
    h.host.devices.placed(record(h, ada).pid, ref);
    return ref;
  });
  stand(h, ada, a);
  h.run(5000);
  console.log = quiet;
  const parts = { retain: [] as number[], watch: [] as number[] };
  const spy = (o: object, n: string, into: number[]): void => {
    const box = o as Record<string, (...a: unknown[]) => void>;
    const was = box[n]!.bind(o);
    box[n] = (...a: unknown[]) => {
      const t0 = performance.now();
      was(...a);
      into.push((performance.now() - t0) * 1000);
    };
  };
  spy(h.host.harvest!, "retain", parts.retain);
  spy(h.host.creatures, "watch", parts.watch);
  const ctx = h.host.teleports.ctx as { warm: (chunk: number, delta: 1 | -1) => void };
  const warm = ctx.warm;
  let spent = 0, chunks = 0;
  const up: number[] = [], down: number[] = [];
  ctx.warm = (chunk, delta) => {
    const t0 = performance.now();
    warm(chunk, delta);
    const dt = performance.now() - t0;
    spent += dt;
    (delta > 0 ? up : down).push(dt * 1000);
    chunks++;
  };
  const costs: number[] = [], ticks: number[] = [];
  faults.length = aheads.length = 0;
  for (const a of parts2.values()) a.length = 0;
  for (let round = 0; round < 3; round++) {
    for (const p of pads) {
      const t0 = performance.now();
      const id = h.host.teleports.begin({ from: device(h, a).id, to: device(h, p).id, by: record(h, ada).pid, chargeTicks: 120, rules: RULES, look: "pad" });
      if (round > 0) costs.push((performance.now() - t0) * 1000);
      if (typeof id === "string") throw new Error(id);
      // The charge runs a second, then is called off: the far side wakes a slice a tick, and is let go.
      for (let k = 0; k < 30; k++) {
        spent = 0;
        h.server.tick();
        if (round > 0) ticks.push(spent * 1000);
      }
      h.host.teleports.api("bench").cancel(id, "");
      for (let k = 0; k < 60; k++) {
        spent = 0;
        h.server.tick();
        if (round > 0) ticks.push(spent * 1000);
      }
    }
  }
  h.host.shutdown();
  const top = (a: number[]): string => a.slice().sort((x, y) => y - x).slice(0, 6).map((v) => v.toFixed(0)).join(" ");
  if (process.env.PARTS) console.error(`  cold begin parts: far proof ${median(faults).toFixed(1)}, ahead ${median(aheads).toFixed(1)}, ${[...parts2].map(([n, a]) => `${n} ${median(a).toFixed(1)}`).join(", ")} µs`);
  console.error(`  retain top ${top(parts.retain)}; watch top ${top(parts.watch)}`);
  console.error(`  a chunk woken: median ${median(up).toFixed(0)} µs, top ${top(up)} of ${up.length}; let go: median ${median(down).toFixed(0)}, top ${top(down)}`);
  const busy = ticks.filter((v) => v > 0).sort((x, y) => x - y);
  console.error(`  ticks that woke or let go: ${busy.length}, median ${median(busy).toFixed(0)} µs, p99 ${busy[Math.floor(busy.length * 0.99)]!.toFixed(0)}, most ${busy.at(-1)!.toFixed(0)} (a stop for the collector)`);
  return { begin: median(costs), tick: busy[Math.floor(busy.length * 0.99)]!, chunks };
}

/** A go of three dozen dodos onto a far pad crowded with 14 parked cars, after a bare trip there and back: its median. */
function crowded(): number {
  const out: number[] = [];
  for (let camp = 0; camp < 3; camp++) {
    console.log = () => {};
    const { h, ada, at } = padCamp({ items: { [PIECE]: 2 } });
    const a = pad(h, ada, at);
    const b = pad(h, ada, { x: at.x + 80, z: at.z });
    const ids = [device(h, a).id, device(h, b).id];
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      if ((i === 0 && j === 0) || Math.hypot(i, j) * 2.6 > 9) continue;
      creature(h, "dodo", onPad(h, a, i * 2.6, j * 2.6));
    }
    const trip = (from: number, to: number, pad: number): number => {
      stand(h, ada, pad);
      fires.length = 0;
      const id = h.host.teleports.begin({ from, to, by: record(h, ada).pid, chargeTicks: CHARGE, rules: RULES, look: "pad" });
      if (typeof id === "string") throw new Error(id);
      for (let k = 0; k <= CHARGE; k++) h.server.tick();
      return fires[0]!;
    };
    trip(ids[0]!, ids[1]!, a);
    trip(ids[1]!, ids[0]!, b);
    const team = record(h, ada).team;
    for (let i = -2; i <= 2; i++) for (let j = -1; j <= 1; j++) if (i !== 0 || j !== 0) {
      const p = onPad(h, b, i * 4.2, j * 6.5);
      h.host.spawnVehicle("core:compact", p.x, p.z, team, 0, { y: p.y });
    }
    h.run(2000);
    for (const a2 of parts.values()) a2.length = 0;
    out.push(trip(ids[0]!, ids[1]!, a));
    console.log = quiet;
    if (process.env.PARTS) console.error(`  crowded go: ${[...parts].filter(([, a2]) => a2.length > 0).map(([n, a2]) => `${n} ${sum(a2).toFixed(0)}/${a2.length}`).join(", ")} µs`);
    h.host.shutdown();
  }
  return median(out);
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
const only = process.argv.includes("--cold") || process.argv.includes("--crowded");
const five = only ? { loop: 0, begin: 0, lock: 0, fire: 0, went: 0, offered: 0 } : trips("dodo", 4, 41, true);
rows.push(["begin, one call timed", five.begin, "µs", 0], ["begin and cancel, in a loop", five.loop, "µs", 60], ["lock, 5 bodies", five.lock, "µs", 0], ["go, 5 bodies", five.fire, "µs", 150]);
const forty = only ? five : trips("dodo", 39, 41, true);
rows.push(["lock, 40 bodies", forty.lock, "µs", 0], ["go, 40 bodies", forty.fire, "µs", 500]);
const rexes = only ? five : trips("rex", 63, 21, false);
rows.push(["lock, 64 rexes offered", rexes.lock, "µs", 0], ["go, 64 rexes offered", rexes.fire, "µs", 1000], ["rexes that fit and went", rexes.went, "bodies", 0]);
rows.push(["step with nothing under way", idle(), "µs", 0]);
rows.push(["go, 36 dodos among 14 parked cars", crowded(), "µs", 1000]);
const woods = process.argv.includes("--crowded") ? { begin: 0, tick: 0, chunks: 0 } : cold();
rows.push(["begin, far pad in cold woods", woods.begin, "µs", 60], ["far side waking, p99 tick", woods.tick, "µs", 500]);
console.log("row".padEnd(30), "value".padStart(10), "gate".padStart(8));
for (const [name, v, unit, gate] of rows) console.log(name.padEnd(30), `${v.toFixed(2)} ${unit}`.padStart(12), gate > 0 ? `${gate} ${unit}` : "");
console.log(`bodies offered and moved a go: ${five.offered.toFixed(1)}/${five.went.toFixed(1)}, ${forty.offered.toFixed(1)}/${forty.went.toFixed(1)}, rexes ${rexes.offered.toFixed(1)}/${rexes.went.toFixed(1)}`);
