// bun tools/pack/check-pictures.ts [--prepare DIR | --corpus DIR] [--report FILE]
// --prepare writes portable source pixels and AVIFs. --corpus replays them in Chrome without Pillow or local art.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";
import { decodeBc5, decodeBc7 } from "./bc.ts";
import type { Sample } from "./check-picture-corpus.ts";

const { values } = parseArgs({ options: { prepare: { type: "string" }, corpus: { type: "string" },
  assets: { type: "string", default: "client/dist/assets" }, source: { type: "string", default: "assets/source" },
  python: { type: "string", default: existsSync("tools/mapdata/.venv/bin/python") ? "tools/mapdata/.venv/bin/python" : "python3" },
  report: { type: "string" } } });
if (values.prepare && values.corpus) throw new Error("Use --prepare or --corpus");
const scratch = mkdtempSync(join(tmpdir(), "snark-picture-check-"));

interface Timing {
  browser: string; decoder: string; renderer: string; triangles: number; singleMs: number; singleSample: string; singles: { id: string; bytes: number; medianMs: number }[];
  mpxPerSecond: number; baselineP99: number; loadedP99: number; baselineFrames: number; loadedFrames: number; batches: number;
}
interface Errors { squares: number; channels: number; degrees: number; angles: number; }
const empty = (): Errors => ({ squares: 0, channels: 0, degrees: 0, angles: 0 });
const db = (s: Errors): number => s.squares === 0 ? 99 : 10 * Math.log10(255 ** 2 * s.channels / s.squares);

function score(sample: Sample, pixels: Uint8Array, blocks: Uint8Array, histogram: Uint32Array): Errors {
  const { side, role, alpha } = sample;
  if (blocks.length !== side * side || pixels.length !== side * side * 4) throw new Error("Wrong byte count for " + sample.id);
  const rgba = role === "normal" ? decodeBc5(blocks, side, side) : decodeBc7(blocks, side, side);
  const error = empty();
  for (let i = 0; i < rgba.length; i += 4) {
    if (role === "normal") {
      const x = pixels[i]! / 127.5 - 1, y = pixels[i + 1]! / 127.5 - 1;
      const u = rgba[i]! / 127.5 - 1, v = rgba[i + 1]! / 127.5 - 1;
      const z = Math.sqrt(Math.max(0, 1 - x*x - y*y)), w = Math.sqrt(Math.max(0, 1 - u*u - v*v));
      const dot = (x*u + y*v + z*w) / Math.sqrt((x*x + y*y + z*z) * (u*u + v*v + w*w));
      const degrees = Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
      histogram[Math.ceil(degrees * 1000)]!++;
      error.angles++;
      error.degrees += degrees;
    } else {
      const channels = alpha ? 4 : 3;
      error.channels += channels;
      for (let c = 0; c < channels; c++) error.squares += (rgba[i + c]! - pixels[i + c]!) ** 2;
    }
  }
  return error;
}

async function run(dir: string) {
  const samples: Sample[] = JSON.parse(readFileSync(join(dir, "samples.json"), "utf8"));
  if (samples.length !== 40 || new Set(samples.map(s => s.id)).size !== 40) throw new Error("The gate needs 40 unique textures");
  for (const side of [256, 512, 1024, 2048]) {
    for (const [role, n] of [["base", 4], ["normal", 3], ["mro", 2], ["layer", 1]] as const) {
      if (samples.filter(s => s.side === side && s.role === role).length !== n) throw new Error(`Expected ${n} ${side}px ${role} steps`);
    }
  }
  const chrome = findChrome();
  if (!chrome) throw new Error("Set CHROME to the path of a Chromium browser");
  const scripts = await Bun.build({ entrypoints: [join(import.meta.dir, "../../client/assets/pictures-worker.ts"), join(import.meta.dir, "check-picture-page.js")], target: "browser" });
  if (!scripts.success) throw new Error(scripts.logs.join("\n"));
  const worker = await scripts.outputs.find(o => o.path.endsWith("/pictures-worker.js"))!.text();
  const page = await scripts.outputs.find(o => o.path.endsWith("/check-picture-page.js"))!.text();
  const bytes = samples.map((s, i) => statSync(join(dir, i + ".avif")).size + (s.alpha ? statSync(join(dir, i + ".alpha.avif")).size : 0));
  const histogram = new Uint32Array(180001);
  const scores = new Map<number, Errors>();
  let finish!: (timing: Timing) => void, fail!: (error: Error) => void;
  const done = new Promise<Timing>((resolve, reject) => { finish = resolve; fail = reject; });
  const entry = '<!doctype html><canvas width="800" height="600"></canvas><script type="module" src="/page.js"></script>';
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 60, async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/") return new Response(entry, { headers: { "Content-Type": "text/html" } });
    if (path === "/worker.js" || path === "/page.js") return new Response(path === "/worker.js" ? worker : page, { headers: { "Content-Type": "text/javascript" } });
    if (/^\/(positions\.bin|indices\.bin|samples\.json|\d+(\.alpha)?\.avif)$/.test(path)) return new Response(Bun.file(join(dir, path.slice(1))));
    if (req.method === "POST" && path === "/done") {
      const { result, error } = await req.json() as { result: Timing; error?: string };
      if (error) fail(new Error(error)); else finish(result);
      return new Response();
    }
    const match = /^\/blocks\/(\d+)$/.exec(path);
    if (req.method === "POST" && match) {
      const i = Number(match[1]);
      const sample = samples[i];
      if (!sample || scores.has(i)) return new Response("Unknown or duplicate step", { status: 400 });
      const blocks = new Uint8Array(await req.arrayBuffer());
      scores.set(i, score(sample, readFileSync(join(dir, i + ".rgba")), blocks, histogram));
      return new Response();
    }
    return new Response(null, { status: 404 });
  } });
  const browser = Bun.spawn([chrome, "--headless=new", ...CHROME_FLAGS, "--mute-audio", "--no-first-run", "--enable-gpu",
    "--ignore-gpu-blocklist", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
    "--user-data-dir=" + join(scratch, "profile"), `http://127.0.0.1:${server.port}/`], { stdout: "ignore", stderr: "ignore" });
  const timeout = setTimeout(() => fail(new Error("Chrome did not finish in five minutes")), 300_000);
  try {
    const timing = await Promise.race([done, browser.exited.then(code => { throw new Error("Chrome exited " + code); })]);
    if (scores.size !== samples.length) throw new Error("Chrome returned an incomplete set of blocks");
    const totals = { base: empty(), normal: empty(), layer: empty(), mro: empty() };
    const details = samples.map((sample, i) => {
      const result = scores.get(i)!, total = totals[sample.role];
      total.squares += result.squares; total.channels += result.channels;
      total.degrees += result.degrees; total.angles += result.angles;
      return { ...sample, avif: bytes[i]!, ...(result.angles ? { meanDegrees: result.degrees / result.angles } : { psnr: db(result) }) };
    });
    let at = 0, p99 = 0;
    while ((at += histogram[p99]!) < 0.99 * totals.normal.angles) p99++;
    const mean = totals.normal.degrees / totals.normal.angles;
    const delta = timing.loadedP99 - timing.baselineP99;
    const grade = (value: number, pass: number, stop: number, lower: boolean) => {
      if (!Number.isFinite(value)) throw new Error("A measurement is missing");
      return (lower ? value <= pass : value >= pass) ? "pass" : (lower ? value > stop : value < stop) ? "stop" : "tune";
    };
    const row = (name: string, value: number, pass: number, stop: number, lower: boolean) => ({ name, value, pass, stop, grade: grade(value, pass, stop, lower) });
    const measures = [
      row("decode + encode Mpx/s", timing.mpxPerSecond, 60, 25, false),
      row("one 2048 step ms", timing.singleMs, 200, 500, true),
      row("p99 frame increase ms", delta, 1, 4, true),
      row("colour PSNR dB", db(totals.base), 40, 37, false),
      row("normal mean degrees", mean, 1.5, 2.5, true),
      row("normal p99 degrees", p99 / 1000, 5, 10, true),
    ];
    const verdict = measures.some(m => m.grade === "stop") ? "stop" : measures.some(m => m.grade === "tune") ? "tune" : "pass";
    const report = { verdict, measures, timing, packedDb: db(totals.mro), layerDb: db(totals.layer),
      avifBytes: bytes.reduce((a, b) => a + b), builtWireBytes: samples.reduce((a, s) => a + s.wire, 0), steps: details };
    console.log(JSON.stringify(report, (k, v) => k === "steps" ? undefined : v, 2));
    if (values.report) writeFileSync(values.report, JSON.stringify(report, null, 2) + "\n");
    process.exitCode = verdict === "stop" ? 2 : verdict === "tune" ? 1 : 0;
  } finally {
    clearTimeout(timeout);
    browser.kill();
    await browser.exited;
    server.stop(true);
  }
}

try {
  const dir = resolve(values.prepare ?? values.corpus ?? join(scratch, "corpus"));
  if (!values.corpus) {
    const { makeCorpus } = await import("./check-picture-corpus.ts");
    await makeCorpus(dir, resolve(values.source!), resolve(values.assets!), values.python!);
  }
  if (!values.prepare) await run(dir);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
