// Draws the city routes route-course.ts practises on, once: on each training window and on Las Vegas for development.
//   bun tools/learn/route-pool.ts [--count 160] [--jobs 8]
// Training windows take seeds 10001 on; Las Vegas takes 20001 on, apart from the exam's own 1 to 120.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { drawCity } from "../../server/flight-city.ts";
import { ROUTE_DEV, ROUTE_POOL, routeWorld } from "./route-course.ts";
import { RULES_TRAIN } from "./rules-course.ts";

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1]! : fallback;
};
const one = arg("--slice", "");
if (one) {
  // One window, as a child: its routes to stdout.
  const count = Number(arg("--count", "160")), first = one === ROUTE_DEV ? 20001 : 10001, { world } = routeWorld(one), out = [];
  for (let seed = first; seed < first + count; seed++) {
    const r = drawCity(world, seed);
    if (typeof r !== "string") out.push({ seed, start: r.start, gates: r.gates, half: r.half, delay: r.delay, latest: r.latest, change: r.change });
  }
  process.stdout.write(JSON.stringify(out));
} else {
  const slices = [...RULES_TRAIN, ROUTE_DEV], jobs = Number(arg("--jobs", "8")), all: Record<string, unknown[]> = {};
  const queue = [...slices];
  const run = async (): Promise<void> => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const p = Bun.spawn(["bun", import.meta.path, "--slice", s, "--count", arg("--count", "160")], { stdout: "pipe", stderr: "inherit" });
      const text = await new Response(p.stdout).text();
      if (await p.exited !== 0) throw Error(`route draw failed on ${s}`);
      const list = JSON.parse(text) as unknown[];
      if (list.length) all[s] = list;
      console.log(s, list.length);
    }
  };
  await Promise.all(Array.from({ length: jobs }, run));
  const sorted = Object.fromEntries(Object.keys(all).sort().map(k => [k, all[k]]));
  mkdirSync(dirname(ROUTE_POOL), { recursive: true });
  writeFileSync(ROUTE_POOL, JSON.stringify(sorted));
  console.log(ROUTE_POOL, Object.values(sorted).reduce((n, l) => n + l.length, 0), "routes");
}
