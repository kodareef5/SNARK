// What the near store cost a flight's frames, from captures the flight bench saved (flight.ts): the near city's mesh
// making and its longest band each frame (debug ring columns nearMs and nearStepMs), the whole frame, and the slowest
// frames' near store parts. Captures given together are set side by side, for a before and after.
//
//   bun tools/bench/near-frames.ts <capture folder> [<capture folder> ...]
import { readFileSync } from "node:fs";

interface Perf {
  summary: { frames: number; middle: number; p95: number; p99: number; worst: number; over33: number };
  fields: string[];
  frames: number[][];
  spans: { names: string[]; parents: number[]; slowest: { frame: number; ms: number[] }[] };
}

const at = (sorted: number[], share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
for (const dir of process.argv.slice(2)) {
  const p = JSON.parse(readFileSync(`${dir}/perf.json`, "utf8")) as Perf;
  const col = (name: string): number => p.fields.indexOf(name);
  const read = (name: string): number[] => (col(name) < 0 ? [] : p.frames.map((f) => f[col(name)]!).sort((a, b) => a - b));
  const near = read("nearMs"), step = read("nearStepMs"), build = read("build"), lay = read("layMs");
  const store = p.spans.names.indexOf("near store");
  const parts = p.spans.names.flatMap((n, k) => (p.spans.parents[k] === store ? [[n, k] as const] : []));
  const s = p.summary;
  console.log(`${dir.split("/").pop()}: ${s.frames} frames; frame middle ${s.middle} p95 ${s.p95} p99 ${s.p99} worst ${s.worst}; over 33 ms ${(s.over33 * 100).toFixed(1)}%`);
  console.log(`  our build: p99 ${at(build, 0.99).toFixed(1)} worst ${build.at(-1)?.toFixed(1)}; frames over 8 ms ${build.filter((b) => b > 8).length}`);
  if (near.length) console.log(`  making city meshes: p99 ${at(near, 0.99).toFixed(1)} worst ${near.at(-1)!.toFixed(1)}; frames over 4 ms ${near.filter((v) => v > 4).length}; longest band worst ${step.at(-1)!.toFixed(1)}`);
  if (lay.length) console.log(`  laying out new chunks: p99 ${at(lay, 0.99).toFixed(1)} worst ${lay.at(-1)!.toFixed(1)}; frames over 4 ms ${lay.filter((v) => v > 4).length}`);
  console.log(`  slowest frames (frame: ${parts.map(([n]) => n).join(", ")}): ${p.spans.slowest.map((f) => `${f.frame.toFixed(1)}: ${parts.map(([, k]) => f.ms[k]!.toFixed(1)).join("/")}`).join("; ")}`);
}
