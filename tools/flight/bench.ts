// What flying costs the server: `n` suited flyers in one lab world, timed tick by tick as the tick's
// `flight` part (the pilots' looks and reflexes) and the creatures' part (their steps, which a player's body costs too).
//
//   taskset -c 2 bun tools/flight/bench.ts [--family slalom|sky|mixed|long|laps] [--flyers 1,8,32] [--seconds 20] [--steps 300] [--every 12] [--base] [--kite]
//     [--policy off|city-player [--city-weights <actor.json[.gz]>]]
//
// prints for each count the mean, median, 99th percentile and worst of the flight part a tick, the looks and steps a tick,
// and the cost of one look alone (ticks with exactly one look). `--base` flies the plain seek with no look, for the floor;
// `--kite` gives every flyer a kite.

import { dlopen, FFIType, ptr } from "bun:ffi";
import { PART } from "../../server/admin/parts.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { PRICES, type Prices } from "../../shared/flight/pilot.ts";
import { suitEnvelope } from "../../shared/flight/suit-envelope.ts";
import { Body, JET_CAPACITY } from "../../shared/sim/character.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab, type Lab } from "../decide/world.ts";
import { cityWeights, suitUp } from "./lab.ts";
import { movement, MOVEMENTS } from "./movement.ts";
import { scene, type Family, type Scene } from "./scenes.ts";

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
  scene: Scene;
  start?: Body;
  since: number;
  dx: number;
  dz: number;
}

/** Prices the command line sets (`--prune 0.3`, ...), laid over each flyer's own. */
const OVER: Partial<Prices> = {};
for (const name of Object.keys(PRICES) as (keyof Prices)[]) if (arg(`--${name}`) !== undefined) OVER[name] = Number(arg(`--${name}`));

/** The family each lane flies (`--family slalom|sky|mixed`). */
const FAMILY = (arg("--family") ?? "slalom") as Family | "movement";
const KITE = process.argv.includes("--kite");

/** Movement suits fly separate courses. Every retry starts with the same speed and reserve. */
function setup(n: number): { l: Lab; laps: Lap[] } {
  const moving = FAMILY === "movement", lanes = moving ? n : Math.min(8, n);
  const side = Math.ceil(Math.sqrt(lanes)), cell = 144;
  const l = lab(flatMap(moving ? Math.ceil(side * cell / CHUNK_SIZE) : 8), 1), w = l.world, reg = w.reg;
  const courses = Array.from({ length: lanes }, (_, k) => {
    const s = FAMILY === "movement" ? movement(MOVEMENTS[k % MOVEMENTS.length]!, 101 + k) : scene(FAMILY, 100 + k);
    const x = moving ? ((k % side) + .5) * cell : 60 + 50 * k;
    const z = moving ? (Math.floor(k / side) + .5) * cell : 40;
    const dx = x - s.start.x, dz = z - s.start.z;
    for (const p of s.pieces) {
      const kind = reg.index.get(p.id)!;
      const id = w.structs.add(kind, p.x + dx, p.y, p.z + dz, Math.round((p.yaw / (2 * Math.PI)) * 65536), 0, 10000);
      if (moving && id < 0) throw new Error("bench course exceeds the map");
    }
    return { s, x, z, dx, dz };
  });
  const laps: Lap[] = [];
  for (let i = 0; i < n; i++) {
    const { s, x, z, dx, dz } = courses[i % lanes]!;
    const e = suitUp(l, x, moving ? s.start.y : 3, z, true, s.start.yaw, moving ? s.gear : 31, 0, KITE);
    if (e < 0) throw new Error("no room for a flyer");
    let start;
    if (moving) {
      const pm = reg.move[w.ents.kind[e]!]!;
      start = new Body();
      w.ents.loadBody(e, start);
      start.jetSpent = Math.max(0, JET_CAPACITY - Math.round(s.left! * TICK_RATE * suitEnvelope(pm).hoverCost));
      start.vx = Math.sin(s.start.yaw) * s.start.speed!;
      start.vz = Math.cos(s.start.yaw) * s.start.speed!;
    }
    laps.push({ e, scene: s, dx, dz, start, since: 0 });
  }
  return { l, laps };
}

function send(l: Lab, lap: Lap): void {
  const s = lap.scene, f = l.host.flight.fly(lap.e)!;
  if (lap.start) l.world.ents.storeBody(lap.e, lap.start);
  if (process.argv.includes("--base")) f.pilot.only = 1;
  f.pilot.prices = { ...f.pilot.prices, ...OVER };
  f.course.clear();
  for (const g of s.gates) f.course.add(g.kind, g.x + lap.dx, g.y, g.z + lap.dz, 0, 1, g.hw, g.hh, g.radius);
  f.course.faceAlong(s.start.x + lap.dx, s.start.z + lap.dz);
  lap.since = l.world.tick;
}

export interface BenchResult {
  flyers: number;
  /** Ms of the flight part a tick: mean, median, 99th and 99.9th percentile, worst; and of the creatures' part, median. */
  mean: number;
  median: number;
  p95: number;
  p99: number;
  p999: number;
  worst: number;
  clock: string;
  /** Main-thread CPU for the flight step, 99th percentile and worst, ms. */
  ownP99: number;
  ownWorst: number;
  cold: { ticks: number; firstCpu: number; cpuP99: number; cpuWorst: number; wallP99: number; wallWorst: number };
  warmTicks: number;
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

/** Linux and Darwin expose a nanosecond thread clock. getrusage can round a short flight tick to zero. */
function cpuClock(): { name: string; read(): number } {
  if (process.platform === "linux" || process.platform === "darwin") {
    const darwin = process.platform === "darwin", clock = darwin ? 16 : 3;
    const lib = dlopen(darwin ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", { clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 } });
    const t = new BigInt64Array(2), loc = ptr(t);
    return { name: "CLOCK_THREAD_CPUTIME_ID", read() {
      if (lib.symbols.clock_gettime(clock, loc)) throw new Error("thread CPU clock unavailable");
      return Number(t[0]!) * 1000 + Number(t[1]!) / 1e6;
    } };
  }
  return { name: "threadCpuUsage", read() {
    const used = process.threadCpuUsage();
    return (used.user + used.system) / 1000;
  } };
}

export function bench(n: number, seconds: number, steps: number): BenchResult {
  const { l, laps } = setup(n);
  const host = l.host, parts = host.game.parts, flight = host.flight;
  // The lab's rules are the defaults; the bench sets the cap it is asked for.
  host.rules.assign("FlightStepsPerTick", String(steps), "console");
  // Who flies: any FlightSuitPolicy by name (off, city-player); the setting's default without it.
  if (arg("--policy")) host.rules.assign("FlightSuitPolicy", arg("--policy")!, "console");
  // Review: the city player's weights from another file, loaded as the game loads its own.
  if (arg("--city-weights")) cityWeights(flight, arg("--city-weights")!);
  for (const lap of laps) send(l, lap);
  const ticks = Math.round(seconds * TICK_RATE), coldTicks = (FAMILY === "movement" ? 5 : 2) * TICK_RATE;
  const times: number[] = [], own: number[] = [], creature: number[] = [], one: number[] = [], looks: number[] = [], stepped: number[] = [];
  const coldWall: number[] = [], coldCpu: number[] = [];
  const inner = flight.step.bind(flight), clock = cpuClock();
  let cpu = 0;
  flight.step = (tick: number): void => {
    const begin = clock.read();
    inner(tick);
    cpu = clock.read() - begin;
  };
  let lastLooks = 0, lastSteps = 0, cut0 = flight.budget.cutCap;
  for (let t = 0; t < ticks + coldTicks; t++) {
    const f0 = parts.all[PART.flight]!, c0 = parts.all[PART.creatures]!;
    cpu = 0;
    l.tick();
    for (const lap of laps) {
      const f = flight.get(lap.e);
      if (f && (f.pilot.done || (lap.start && l.world.tick - lap.since >= lap.scene.limit))) {
        host.world.ents.jetSpent[lap.e] = 0;
        send(l, lap);
      }
    }
    const ms = parts.all[PART.flight]! - f0;
    if (t < coldTicks) {
      coldWall.push(ms);
      coldCpu.push(cpu);
      lastLooks = flight.budget.decisions;
      lastSteps = flight.budget.steps;
      cut0 = flight.budget.cutCap;
      continue;
    }
    const dl = flight.budget.decisions - lastLooks, ds = flight.budget.steps - lastSteps;
    lastLooks = flight.budget.decisions;
    lastSteps = flight.budget.steps;
    times.push(ms);
    own.push(cpu);
    creature.push(parts.all[PART.creatures]! - c0);
    looks.push(dl);
    stepped.push(ds);
    if (dl === 1) one.push(ms);
  }
  const totalSteps = stepped.reduce((a, b) => a + b, 0), totalMs = times.reduce((a, b) => a + b, 0);
  const out: BenchResult = {
    flyers: n, warmTicks: ticks, clock: clock.name,
    cold: { ticks: coldTicks, firstCpu: r3(coldCpu[0]!), cpuP99: r3(quantile(coldCpu, .99)), cpuWorst: r3(Math.max(...coldCpu)),
      wallP99: r3(quantile(coldWall, .99)), wallWorst: r3(Math.max(...coldWall)) },
    mean: r3(totalMs / times.length), median: r3(quantile(times, 0.5)), p95: r3(quantile(times, 0.95)), p99: r3(quantile(times, 0.99)), p999: r3(quantile(times, 0.999)), worst: r3(Math.max(...times)),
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

if (import.meta.main) {
  const counts = (arg("--flyers") ?? "1,8,32").split(",").map(Number), seconds = Number(arg("--seconds") ?? 20);
  const steps = Number(arg("--steps") ?? 300);
  if (counts.some((n) => !Number.isInteger(n) || n < 1) || !(seconds >= 1 && isFinite(seconds))) throw new Error("invalid benchmark duration or count");
  for (const n of counts) console.log(JSON.stringify(bench(n, seconds, steps)));
}
