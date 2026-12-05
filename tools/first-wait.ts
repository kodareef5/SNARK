// `bun tools/first-wait.ts [--map var/maps/miami.snmap] [--mbit 5,20] [--latency 100] [--cpu 1] [--title 15] [--runs cold,title] [--nowarm]`:
// every request a player's browser makes before the first world frame, and which of them the page waits for.
// A server of the map runs here behind the map trip's link (tools/map/link.ts), and a headless Chrome, muted, joins from
// an empty cache. The run "cold" opens the game page straight; the run "known" does too, on a device that kept where it
// last saw the survivor (client/shell/main.ts nearGuess); the run "title" opens the world's title, stays --title
// seconds, and then opens the game page in the same tab, as Enter does. Each run prints its requests until the
// `snark-first-world-frame` mark (client/shell/main.ts), with the bytes each took on the line, whether it came from the
// cache or a 304, and its kind:
//   first frame   what tools/sizes.ts counts before the first frame (the page, its script, the preloads, the worker)
//   curves        the reaction curves, which the join waits for
//   landmarks     the map's landmark manifests and boot files, which the join waits for
//   map waited    map.json, the head and the parts firstFrameParts names at the spawn
//   not waited    the rest: late files fetched early, posters, sounds' rows, map parts past the rule
// --profile adds the page's CPU profile from Enter to the frame. Each run also prints the GL renderer, the long
// animation frames between the files in hand and the frame, and the frames and late files in the ten seconds after it.
// --nowarm has the page skip the shader warm-up (client/shell/main.ts), which on a slow card can hold the frame 30 s
// after the map is in. The asset worker's own requests are not seen (they are its target's, not the page's). Writes <run>-<mbit>mbit.json and
// first-wait.txt into --out. The client must be built (bun run build), and --dist names another.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startServer } from "../server/main.ts";
import { placeKey } from "../client/core/entry-state.ts";
import { firstFrameParts } from "../client/core/mapload.ts";
import { CHROME_FLAGS, findChrome } from "./chrome.ts";
import { devtools, headOf, linkApart, tripPlaces } from "./map/trip.ts";
import { firstFrame } from "./sizes.ts";

const ROOT = resolve(import.meta.dir, "..");
const value = (flag: string, otherwise: string): string => {
  const at = process.argv.indexOf(flag);
  return at >= 0 ? process.argv[at + 1]! : otherwise;
};
/** Seconds a run waits for the first world frame before it gives up. */
const PATIENCE = 240;
/** Seconds the run keeps recording frames after the first world frame. */
const AFTER = 10;

/** Every page's frame intervals and long animation frames, kept on the page for the run to read after the mark. */
const RECORDER = `(() => {
  const frames = [], long = [];
  let last = 0;
  const tick = (t) => { if (last) frames.push([last, t - last]); last = t; if (frames.length < 50000) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) long.push({ start: e.startTime, duration: e.duration, blocking: e.blockingDuration,
      scripts: (e.scripts || []).map((s) => ({ at: (s.sourceURL || "").replace(/^.*\\//, "") + (s.sourceFunctionName ? " " + s.sourceFunctionName : "") + " (" + s.invokerType + ")", duration: s.duration })).sort((a, b) => b.duration - a.duration).slice(0, 2) }); })
      .observe({ type: "long-animation-frame", buffered: true });
  } catch {}
  globalThis.snarkWaitRecord = { frames, long };
})()`;
/** The GL renderer the page's own canvas gets, so a run in software is never read as one on a card. */
const RENDERER = `(() => { const g = document.createElement("canvas").getContext("webgl2"); if (!g) return "no WebGL2"; const d = g.getExtension("WEBGL_debug_renderer_info"); return String(d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)); })()`;

interface Recorded { frames: [number, number][]; long: { start: number; duration: number; blocking: number; scripts: { at: string; duration: number }[] }[] }

/** Self time by function in a CPU profile, most first. */
function selfTimes(profile: { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[]; samples: number[]; timeDeltas: number[] }, top: number): [string, number][] {
  const name = new Map(profile.nodes.map((n) => [n.id, `${n.callFrame.functionName || "(anonymous)"} ${n.callFrame.url.replace(/^.*\//, "")}${n.callFrame.url ? `:${n.callFrame.lineNumber + 1}` : ""}`.trim()]));
  const self = new Map<string, number>();
  profile.samples.forEach((id, i) => self.set(name.get(id)!, (self.get(name.get(id)!) ?? 0) + (profile.timeDeltas[i + 1] ?? 0) / 1000));
  return [...self].sort((a, b) => b[1] - a[1]).slice(0, top);
}

type Kind = "first frame" | "curves" | "landmarks" | "map waited" | "not waited";
const WAITED: readonly Kind[] = ["first frame", "curves", "landmarks", "map waited"];

/** One request as the page's Network domain told it. */
interface Asked {
  url: string;
  start: number;
  end?: number;
  status?: number;
  /** Bytes on the line, headers and body. */
  wire: number;
  cached: boolean;
  failed?: string;
  /** The navigation it belongs to: 0 the title, 1 the game page. */
  stage: number;
}

/** A request's file: its path under the server, without the query. */
const fileOf = (url: string): string => new URL(url).pathname.replace(/^\//, "") || "index.html";

/** What the page waits for at the spawn, by file, and the kind of every other. */
function kinds(dist: string, map: string, x: number, z: number): (file: string) => Kind {
  const head = headOf(map);
  const counted = firstFrame(dist);
  const first = new Set(["index.html", "play.html", "assets-worker.js", ...[...counted.script, ...counted.fetched].map((n) => n.replace(/\.br$/, ""))]);
  const waited = new Set(["map.json", `map/${head.name}`, ...firstFrameParts(head, x, z).map((p) => `map/${p.name}`)]);
  return (file) => {
    if (first.has(file) || /^assets\/hud[.-]/.test(file)) return "first frame";
    if (/(^|\/)reaction-late\.js$/.test(file)) return "curves";
    if (file.startsWith("assets/landmarks/")) return "landmarks";
    if (waited.has(file)) return "map waited";
    return "not waited";
  };
}

/** One run over a link of `mbit`: every request until the first world frame. */
async function run(opts: { name: "cold" | "known" | "title"; map: string; dist: string; mbit: number; latency: number; cpu: number; title: number; chrome: string; out: string; nowarm: boolean; profile: boolean }): Promise<string[]> {
  const head = headOf(opts.map);
  const { from } = tripPlaces(head);
  const kind = kinds(opts.dist, opts.map, from.x, from.z);
  const server = startServer({ dev: true, port: 0, clientDir: opts.dist, map: opts.map });
  Object.assign(server.host.world, { spawn: { x: from.x, z: from.z, yaw: 0 } });
  const link = await linkApart(server.port, opts.mbit, opts.latency);
  const profile = mkdtempSync(join(tmpdir(), "snark-wait-"));
  const chrome = Bun.spawn([opts.chrome, "--headless=new", ...CHROME_FLAGS, "--mute-audio", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--window-size=1280,720", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });
  const lines: string[] = [];
  const say = (line: string): void => void (lines.push(line), console.log(line));
  let page: Awaited<ReturnType<typeof devtools>> | null = null;
  try {
    page = await devtools(profile);
    const asked = new Map<string, Asked>();
    let stage = 0;
    let zero = 0;
    const game = `http://127.0.0.1:${link.port}/?quick=1&name=wait${opts.nowarm ? "&nowarm" : ""}`;
    page.on("Network.requestWillBeSent", (p) => {
      if (p.type === "Document" && p.request.url === game) zero = p.timestamp;
      // A redirect keeps its id: the first leg is kept under a name of its own.
      const was = asked.get(p.requestId);
      if (was && p.redirectResponse) asked.set(`${p.requestId}:${was.start}`, { ...was, end: p.timestamp, status: p.redirectResponse.status, wire: p.redirectResponse.encodedDataLength ?? 0 });
      asked.set(p.requestId, { url: p.request.url, start: p.timestamp, wire: 0, cached: false, stage });
    });
    page.on("Network.responseReceived", (p) => {
      const a = asked.get(p.requestId);
      if (!a) return;
      a.status = p.response.status;
      a.cached ||= !!(p.response.fromDiskCache || p.response.fromPrefetchCache || p.response.fromServiceWorker || p.response.fromMemoryCache);
    });
    page.on("Network.requestServedFromCache", (p) => void (asked.get(p.requestId) && (asked.get(p.requestId)!.cached = true)));
    page.on("Network.loadingFinished", (p) => {
      const a = asked.get(p.requestId);
      if (a) Object.assign(a, { end: p.timestamp, wire: p.encodedDataLength ?? 0 });
    });
    page.on("Network.loadingFailed", (p) => {
      const a = asked.get(p.requestId);
      if (a) Object.assign(a, { end: p.timestamp, failed: p.canceled ? "cancelled" : p.errorText });
    });
    await page.send("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0 });
    await page.send("Page.enable");
    if (opts.cpu > 1) await page.send("Emulation.setCPUThrottlingRate", { rate: opts.cpu });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: RECORDER });
    if (opts.name === "known") await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem(${JSON.stringify(placeKey("/", "wait"))}, ${JSON.stringify(JSON.stringify({ x: from.x, z: from.z }))})` });
    let titleBytes = 0;
    if (opts.name === "title") {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${link.port}/` });
      await Bun.sleep(opts.title * 1000);
      titleBytes = [...asked.values()].reduce((n, a) => n + a.wire, 0);
    }
    stage = 1;
    await page.send("Page.navigate", { url: game });
    if (opts.profile) {
      await page.send("Profiler.enable");
      await page.send("Profiler.setSamplingInterval", { interval: 500 });
      await page.send("Profiler.start");
    }
    const t0 = performance.now();
    let mark: number | null = null;
    while (mark === null && performance.now() - t0 < PATIENCE * 1000 && chrome.exitCode === null) {
      await Bun.sleep(100);
      mark = await page.value<number | null>(`performance.getEntriesByName("snark-first-world-frame")[0]?.startTime ?? null`).catch(() => null);
    }
    const profiled = opts.profile ? await page.send("Profiler.stop").catch(() => null) : null;
    // The frames after the mark, and requests still on the line finish so their bytes are known.
    await Bun.sleep(AFTER * 1000);
    if (mark === null) {
      say(`${opts.name} over ${opts.mbit} Mbit/s: no first world frame in ${PATIENCE} s`);
      return lines;
    }
    const record = await page.value<Recorded | null>("globalThis.snarkWaitRecord ?? null").catch(() => null);
    const renderer = await page.value<string>(RENDERER).catch(() => "unknown");
    const before = [...asked.values()].filter((a) => a.stage === 1 && zero > 0 && (a.start - zero) * 1000 <= mark!).sort((a, b) => a.start - b.start);
    const rows = before.map((a) => ({ file: fileOf(a.url), kind: kind(fileOf(a.url)), start: (a.start - zero) * 1000, end: a.end === undefined ? null : (a.end - zero) * 1000, wire: a.wire, how: a.failed ?? (a.cached ? "cache" : a.status === 304 ? "304" : String(a.status ?? "?")) }));
    const title = [...asked.values()].filter((a) => a.stage === 0).map((a) => ({ file: fileOf(a.url), wire: a.wire, how: a.failed ?? (a.cached ? "cache" : String(a.status ?? "?")) }));
    const after = [...asked.values()].filter((a) => a.stage === 1 && zero > 0 && (a.start - zero) * 1000 > mark! && (a.start - zero) * 1000 <= mark! + AFTER * 1000).sort((a, b) => a.start - b.start)
      .map((a) => ({ file: fileOf(a.url), start: (a.start - zero) * 1000, end: a.end === undefined ? null : (a.end - zero) * 1000, wire: a.wire }));
    writeFileSync(join(opts.out, `${opts.name}-${opts.mbit}mbit.json`), JSON.stringify({ mark, renderer, titleBytes, title, rows, after, record, profile: profiled?.profile ? selfTimes(profiled.profile, 60) : null }, null, 1));
    const kib = (n: number): string => (n / 1024).toFixed(1).padStart(8);
    const sec = (ms: number | null): string => (ms === null ? "   after" : (ms / 1000).toFixed(2).padStart(8));
    say(`${opts.name === "title" ? `the title for ${opts.title} s, then the game` : opts.name === "known" ? "the game page cold, its place known" : "the game page cold"} over ${opts.mbit} Mbit/s, ${opts.latency} ms there and back${opts.cpu > 1 ? `, CPU / ${opts.cpu}` : ""}, on ${head.id}: first world frame at ${(mark / 1000).toFixed(2)} s`);
    if (opts.name === "title") say(`  the title took ${kib(titleBytes)} KiB on the line before Enter`);
    say(`     start      end      KiB  how     kind         file`);
    for (const r of rows) say(`  ${sec(r.start)} ${sec(r.end)} ${kib(r.wire)}  ${r.how.padEnd(7)} ${r.kind.padEnd(12)} ${r.file}`);
    const sum = (rs: typeof rows): number => rs.reduce((n, r) => n + r.wire, 0);
    for (const k of ["first frame", "curves", "landmarks", "map waited", "not waited"] as const) {
      const of = rows.filter((r) => r.kind === k);
      say(`  ${k.padEnd(12)} ${String(of.length).padStart(4)} files ${kib(sum(of))} KiB on the line, ${of.filter((r) => r.how === "cache" || r.how === "304").length} from the cache or a 304`);
    }
    say(`  waited for   ${kib(sum(rows.filter((r) => WAITED.includes(r.kind))))} KiB on the line; asked for besides ${kib(sum(rows.filter((r) => !WAITED.includes(r.kind))))} KiB`);
    say(`  drawn by     ${renderer}`);
    // Requests with no end (the worker's) are left out: their end is not seen.
    const inHand = Math.max(0, ...rows.filter((r) => WAITED.includes(r.kind) && r.end !== null).map((r) => r.end!));
    say(`  in hand at   ${sec(inHand)} s, the first world frame ${((mark - inHand) / 1000).toFixed(2)} s later`);
    if (record) {
      const busy = record.long.filter((l) => l.start + l.duration > inHand && l.start < mark!);
      say(`  between them ${busy.length} long frames, ${(busy.reduce((n, l) => n + l.duration, 0) / 1000).toFixed(2)} s; the longest:`);
      for (const l of [...busy].sort((a, b) => b.duration - a.duration).slice(0, 8)) say(`    ${sec(l.start)} ${String(Math.round(l.duration)).padStart(6)} ms  ${l.scripts.map((x) => `${x.at} ${Math.round(x.duration)} ms`).join("; ")}`);
      const next = record.frames.filter(([t]) => t >= mark! && t < mark! + AFTER * 1000).map(([, d]) => d);
      const over = next.filter((d) => d > 50);
      say(`  ${AFTER} s after it ${next.length} frames, the longest ${Math.round(Math.max(0, ...next))} ms, ${over.length} over 50 ms (${Math.round(over.reduce((n, d) => n + d, 0))} ms in them)`);
      for (const l of record.long.filter((x) => x.start >= mark! && x.start < mark! + AFTER * 1000).sort((a, b) => b.duration - a.duration).slice(0, 6)) say(`    ${sec(l.start)} ${String(Math.round(l.duration)).padStart(6)} ms  ${l.scripts.map((x) => `${x.at} ${Math.round(x.duration)} ms`).join("; ")}`);
    }
    for (const a of after.filter((x) => /\.js$/.test(x.file))) say(`    ${sec(a.start)} ${sec(a.end)} ${kib(a.wire)}  late  ${a.file}`);
    if (profiled?.profile) {
      say(`  CPU from Enter to the first world frame, self time:`);
      for (const [fn, ms] of selfTimes(profiled.profile, 15)) say(`    ${String(Math.round(ms)).padStart(6)} ms  ${fn}`);
    }
    return lines;
  } finally {
    page?.close();
    chrome.kill();
    await chrome.exited;
    link.stop();
    server.stop();
    rmSync(profile, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const map = resolve(value("--map", join(ROOT, "var/maps/miami.snmap")));
  const dist = resolve(value("--dist", join(ROOT, "client/dist")));
  const out = resolve(value("--out", join(ROOT, "var/first-wait")));
  const chrome = value("--chrome", findChrome() ?? "");
  if (!chrome) throw new Error("no Chrome found: set CHROME or pass --chrome");
  if (!existsSync(map)) throw new Error(`${map} is missing: build it (bun tools/maps/city.ts <city>)`);
  if (!existsSync(join(dist, "index.html"))) throw new Error(`${dist} holds no built client: bun run build`);
  mkdirSync(out, { recursive: true });
  const lines: string[] = [];
  for (const name of value("--runs", "cold,title").split(",") as ("cold" | "known" | "title")[]) {
    for (const mbit of value("--mbit", "5,20").split(",").map(Number)) {
      lines.push(...(await run({ name, map, dist, mbit, latency: Number(value("--latency", "100")), cpu: Number(value("--cpu", "1")), title: Number(value("--title", "15")), chrome, out, nowarm: process.argv.includes("--nowarm"), profile: process.argv.includes("--profile") })), "");
    }
  }
  writeFileSync(join(out, "first-wait.txt"), lines.join("\n"));
  process.exit(0);
}
