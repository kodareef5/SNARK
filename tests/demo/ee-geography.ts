// Check the public resource index without loading any players, saves or private containers.
import { geography } from "../../server/ee/geography.ts";
import { Harness } from "../fixtures/net.ts";

const map = process.argv[2] ?? "miami";
const h = new Harness({}, 1, 30, { map: new Uint8Array(await Bun.file(`var/maps/${map}.snmap`).arrayBuffer()),
  dev: true, wild: false, cast: false });
const index = geography(h.world), times = [];
while (!index.complete) {
  const t = performance.now();
  h.host.ee.work!.production.clams.chart();
  times.push(performance.now() - t);
  h.world.tick++;
  if (times.length > 10000) throw Error("index did not finish");
}
const d = index.clams.map(b => b.depth).sort((a, b) => a - b);
const start = { x: 16177, z: 13193 };
const b = index.nearest(start, () => true)[0];
times.sort((x, y) => x - y);
console.log(JSON.stringify({ map, clams: d.length, wrecks: index.wrecks.length, median: d[d.length >> 1],
  nearest: b && Math.hypot(b.x - start.x, b.z - start.z), slices: times.length,
  p95: times[Math.floor(.95 * times.length)], peak: times.at(-1) }));
h.host.shutdown();
