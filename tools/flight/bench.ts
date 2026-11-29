// What flying costs the server: `n` suited flyers going round slaloms in one lab world, timed tick by tick as the tick's
// `flight` part (the pilots' looks and reflexes) and the creatures' part (their steps, which a player's body costs too).
//
//   taskset -c 2 bun tools/flight/bench.ts [--family slalom|sky|mixed|long|laps] [--flyers 1,8,32] [--seconds 20] [--steps 300] [--every 12] [--base] [--kite]
//
// prints for each count the mean, median, 99th percentile and worst of the flight part a tick, the looks and steps a tick,
// and the cost of one look alone (ticks with exactly one look). `--base` flies the plain seek with no look, for the floor;
// `--kite` gives every flyer a kite.

import { openSync, readSync } from "node:fs";
import { PART } from "../../server/admin/parts.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { PRICES, type Prices } from "../../shared/flight/pilot.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab, type Lab } from "../decide/world.ts";
import { suitUp } from "./lab.ts";
import { scene, type Family } from "./scenes.ts";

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

interface Lap {
  e: number;
  seed: number;
  dx: number;
  dz: number;
}

/** Prices the command line sets (`--prune 0.3`, ...), laid over each flyer's own. */
const OVER: Partial<Prices> = {};
for (const name of Object.keys(PRICES) as (keyof Prices)[]) if (arg(`--${name}`) !== undefined) OVER[name] = Number(arg(`--${name}`));

/** The family each lane flies (`--family slalom|sky|mixed`). */
const FAMILY = (arg("--family") ?? "slalom") as Family;
const KITE = process.argv.includes("--kite");

/** A world of `lanes` courses side by side, `n` flyers spread over them a second apart. */

function setup(n: number): { l: Lab; laps: Lap[] } {
  const l = lab(flatMap(8), 1), w = l.world, reg = w.reg;
  const lanes = Math.min(8, n), laps: Lap[] = [];
  for (let k = 0; k < lanes; k++) {
    const s = scene(FAMILY, 100 + k);
    // Each slalom moved to its own band of the map, all running the same way.
    const dx = 60 + 50 * k - s.start.x, dz = 40 - s.start.z + (s.start.yaw === 0 ? 0 : 0);
    for (const p of s.pieces) {
      const kind = reg.index.get(p.id)!;
      w.structs.add(kind, p.x + dx, p.y, p.z + dz, Math.round((p.yaw / (2 * Math.PI)) * 65536), 0, 10000);
    }
  }
  for (let i = 0; i < n; i++) {
    const k = i % lanes, s = scene(FAMILY, 100 + k);
    const dx = 60 + 50 * k - s.start.x, dz = 40 - s.start.z;
    const e = suitUp(l, s.start.x + dx, 3, s.start.z + dz, true, s.start.yaw, 31, 0, KITE);
    if (e < 0) throw new Error("no room for a flyer");
    laps.push({ e, seed: 100 + k, dx, dz });
  }
  return { l, laps };
}

/** Sends a flyer round its slalom from where it is. */
function send(l: Lab, lap: Lap): void {
  const s = scene(FAMILY, lap.seed), f = l.host.flight.fly(lap.e)!;
  if (process.argv.includes("--base")) f.pilot.only = 1;
  f.pilot.prices = { ...f.pilot.prices, ...OVER };
  f.course.clear();
  for (const g of s.gates) f.course.add(g.kind, g.x + lap.dx, g.y, g.z + lap.dz, 0, 1, g.hw, g.hh, g.radius);
  f.course.faceAlong(s.start.x + lap.dx, s.start.z + lap.dz);
}

export interface BenchResult {
  flyers: number;
  /** Ms of the flight part a tick: mean, median, 99th and 99.9th percentile, worst; and of the creatures' part, median. */
  mean: number;
  median: number;
  p99: number;
  p999: number;
  worst: number;
  /** The flight part with the thread's wait for a core taken out: 99th percentile and worst, ms. */
  ownP99: number;
  ownWorst: number;
  creatures: number;
  /** Looks and look-ahead steps a tick, mean; looks cut by the cap, in all. */
  looks: number;
  steps: number;
  cut: number;
  /** Ms of one look alone, median and 99th percentile, from ticks with one look; µs a step. */
  look: number;
  lookP99: number;
  perStep: number;
}

export function bench(n: number, seconds: number, steps: number): BenchResult {
  const { l, laps } = setup(n);
  const host = l.host, parts = host.game.parts, flight = host.flight;
  // The lab's rules are the defaults; the bench sets the cap it is asked for.
  host.rules.assign("FlightStepsPerTick", String(steps), "console");
  for (const lap of laps) send(l, lap);
  const ticks = seconds * TICK_RATE;
  const times: number[] = [], own: number[] = [], creature: number[] = [], one: number[] = [], looks: number[] = [], stepped: number[] = [];
  // The flight step's wait on the run queue, by the kernel's count: a desktop's other threads take a core for 3 ms at a time.
  const sched = schedWait(), inner = flight.step.bind(flight);
  let waited = 0;
  flight.step = (tick: number): void => {
    const q0 = sched();
    inner(tick);
    waited += sched() - q0;
  };
  let lastLooks = 0, lastSteps = 0, cut0 = flight.budget.cutCap;
  // Each flyer starts a second after the one before, so their looks do not fall on the same ticks.
  for (let t = 0; t < ticks + 2 * TICK_RATE; t++) {
    const f0 = parts.all[PART.flight]!, c0 = parts.all[PART.creatures]!;
    waited = 0;
    l.tick();
    for (const lap of laps) {
      const f = flight.get(lap.e);
      if (f && f.pilot.done) {
        host.world.ents.jetSpent[lap.e] = 0;
        send(l, lap);
      }
    }
    if (t < 2 * TICK_RATE) {
      lastLooks = flight.budget.decisions;
      lastSteps = flight.budget.steps;
      cut0 = flight.budget.cutCap;
      continue;
    }
    const ms = parts.all[PART.flight]! - f0;
    const dl = flight.budget.decisions - lastLooks, ds = flight.budget.steps - lastSteps;
    lastLooks = flight.budget.decisions;
    lastSteps = flight.budget.steps;
    times.push(ms);
    own.push(Math.max(0, ms - waited / 1000));
    creature.push(parts.all[PART.creatures]! - c0);
    looks.push(dl);
    stepped.push(ds);
    if (dl === 1) one.push(ms);
  }
  const totalSteps = stepped.reduce((a, b) => a + b, 0), totalMs = times.reduce((a, b) => a + b, 0);
  const out: BenchResult = {
    flyers: n,
    mean: r3(totalMs / times.length), median: r3(quantile(times, 0.5)), p99: r3(quantile(times, 0.99)), p999: r3(quantile(times, 0.999)), worst: r3(Math.max(...times)),
    ownP99: r3(quantile(own, 0.99)), ownWorst: r3(Math.max(...own)),
    creatures: r3(quantile(creature, 0.5)),
    looks: r3(looks.reduce((a, b) => a + b, 0) / looks.length), steps: r3(totalSteps / stepped.length), cut: flight.budget.cutCap - cut0,
    look: r3(quantile(one, 0.5)), lookP99: r3(quantile(one, 0.99)), perStep: r3((totalMs * 1000) / Math.max(1, totalSteps)),
  };
  host.shutdown();
  if (process.argv.includes("--top")) {
    const top = times.map((ms, i) => ({ ms: r3(ms), steps: stepped[i]!, looks: looks[i]! })).sort((a, b) => b.ms - a.ms).slice(0, 8);
    console.log(`slowest ticks: ${JSON.stringify(top)}`);
  }
  return out;
}

/** The main thread's time waiting for a core so far, µs, from the kernel's scheduler counts; 0 where there are none. */
function schedWait(): () => number {
  let fd = -1;
  try {
    fd = openSync(`/proc/self/task/${process.pid}/schedstat`, "r");
  } catch {
    return () => 0;
  }
  const buf = Buffer.alloc(96);
  return () => {
    const n = readSync(fd, buf, 0, 96, 0), text = buf.toString("utf8", 0, n), a = text.indexOf(" "), b = text.indexOf(" ", a + 1);
    return Number(text.slice(a + 1, b)) / 1000;
  };
}

if (import.meta.main) {
  const counts = (arg("--flyers") ?? "1,8,32").split(",").map(Number), seconds = Number(arg("--seconds") ?? 20);
  const steps = Number(arg("--steps") ?? 300);
  for (const n of counts) console.log(JSON.stringify(bench(n, seconds, steps)));
}
