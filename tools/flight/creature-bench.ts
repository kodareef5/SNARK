// What flying tame creatures costs the server: `n` tame pteranodons sent back and forth between two points across open
// ground in one lab world, as a course sends them (shared/flight/creature-route.ts flyTo), timed tick by tick as the
// tick's `flight` part (the pilots' looks and reflexes), with the looks, look-ahead steps and cuts the flight row counts.
//
//   taskset -c 2 bun tools/flight/creature-bench.ts [--flyers 1,8,32] [--seconds 20] [--steps 300] [--base]

import { PART } from "../../server/admin/parts.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { CENTRE } from "../../shared/flight/creature.ts";
import { flyTo } from "../../shared/flight/creature-route.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../decide/world.ts";
import { tameFlyer } from "./creature-lab.ts";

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

export function creatureBench(n: number, seconds: number, steps: number): Record<string, number> {
  const l = lab(flatMap(8), 1), host = l.host, w = l.world, ents = w.ents, parts = host.game.parts, flight = host.flight;
  host.rules.assign("FlightStepsPerTick", String(steps), "console");
  const lanes: { e: number; x: number; a: number; b: number; to: number }[] = [];
  for (let i = 0; i < n; i++) {
    const x = 40 + ((i * 12) % 440), a = 60 + 8 * Math.floor((i * 12) / 440), b = a + 160;
    const e = tameFlyer(l, x, 0, a, 0, false);
    if (e < 0) throw new Error("no room for a flyer");
    lanes.push({ e, x, a, b, to: b });
  }
  const p = w.reg.move[ents.kind[lanes[0]!.e]!]!;
  const send = (k: (typeof lanes)[number]): void => {
    const f = flight.fly(k.e, "creature")!;
    if (process.argv.includes("--base")) f.pilot.only = CENTRE;
    flyTo(f.course, w, ents.x[k.e]!, ents.y[k.e]!, ents.z[k.e]!, k.x, k.to, 2, p.radius, p.height);
  };
  for (const k of lanes) send(k);
  const times: number[] = [], one: number[] = [], looks: number[] = [], stepped: number[] = [];
  let lastLooks = 0, lastSteps = 0, cut0 = 0, lane0 = 0;
  for (let t = 0; t < (seconds + 2) * TICK_RATE; t++) {
    const f0 = parts.all[PART.flight]!;
    l.tick();
    for (const k of lanes) {
      const f = flight.get(k.e);
      if (f && f.pilot.done) {
        k.to = k.to === k.b ? k.a : k.b;
        send(k);
      }
    }
    if (t < 2 * TICK_RATE) {
      lastLooks = flight.budget.decisions;
      lastSteps = flight.budget.steps;
      cut0 = flight.budget.cutCap;
      lane0 = flight.budget.cutLane;
      continue;
    }
    const ms = parts.all[PART.flight]! - f0, dl = flight.budget.decisions - lastLooks, ds = flight.budget.steps - lastSteps;
    lastLooks = flight.budget.decisions;
    lastSteps = flight.budget.steps;
    times.push(ms);
    looks.push(dl);
    stepped.push(ds);
    if (dl === 1) one.push(ms);
  }
  const total = stepped.reduce((a, b) => a + b, 0), ms = times.reduce((a, b) => a + b, 0), report = flight.report();
  const out = {
    flyers: n, mean: r3(ms / times.length), median: r3(quantile(times, 0.5)), p99: r3(quantile(times, 0.99)), worst: r3(Math.max(...times)),
    looks: r3(looks.reduce((a, b) => a + b, 0) / looks.length), steps: r3(total / stepped.length), mostSteps: report.mostSteps,
    cutCap: flight.budget.cutCap - cut0, cutLane: flight.budget.cutLane - lane0,
    look: r3(quantile(one, 0.5)), lookP99: r3(quantile(one, 0.99)), perStep: r3((ms * 1000) / Math.max(1, total)),
  };
  host.shutdown();
  return out;
}

if (import.meta.main) {
  const counts = (arg("--flyers") ?? "1,8,32").split(",").map(Number), seconds = Number(arg("--seconds") ?? 20);
  for (const n of counts) console.log(JSON.stringify(creatureBench(n, seconds, Number(arg("--steps") ?? 300))));
}
