// `bun tools/first-wait.ts [--map var/maps/miami.snmap] [--mbit 5,20] [--latency 100] [--cpu 1] [--title 15] [--runs cold,title] [--nowarm]
//   [--times 5] [--against <client folder>] [--query a=b] [--against-query a=b]`:
// when a joining player sees the world, every request their browser makes before the first world frame, which of them
// the page waits for, and what its workers fetch until the splash lifts.
// A server of the map runs here behind the map trip's link (tools/map/link.ts), and a headless Chrome, muted, joins from
// an empty cache. The run "cold" opens the game page straight; the run "known" does too, on a device that kept where it
// last saw the survivor (client/shell/main.ts nearGuess); the run "root" starts a cluster of two worlds behind its
// front, opens the host's root title on an empty profile, stays --title seconds, then clicks Play, types a name, clicks
// the first map and place and so enters as a new player does; the run "title" opens the world's title, stays --title
// seconds, and then opens the game page in the same tab, as Enter does; the run "again" opens the game page, stays
// --title seconds in the world, leaves and opens it again, as a player who comes back does; the run "deploy" does the
// same on a copy of the client whose files with fixed names get a new modified time between the two visits, as a build
// that wrote the same bytes would leave them. Each run's first line is when the world was shown, the
// `snark-world-shown` mark: the splash lifts and the controls are let go. A lift at the splash's time limit says so, with
// when the world it waited for had come (`snark-world-ready`), and each run says until when the splash waited for each
// thing (client/core/after-draw.ts waitingFor). The time from a key to the first step is --step's. A join is at the place
// the server starts a first arrival. Each run prints its requests until the
// `snark-first-world-frame` mark (client/shell/main.ts), with the bytes each took on the line, whether it came from the
// cache or a 304, and its kind:
//   first frame   what tools/sizes.ts counts before the first frame (the page, its script, the preloads, the worker)
//   curves        the reaction curves, which the join waits for
//   landmarks     the map's landmark manifests and boot files, which the join waits for
//   map waited    map.json, the head and the parts firstFrameParts names at the spawn
//   not waited    the rest: late files fetched early, posters, sounds' rows, map parts past the rule
// The title reports its longest frame and blocking time. The reveal mark reports missing textures and bytes left.
// --profile adds the page's CPU profile from Enter to the frame. Each run also prints the GL renderer, the long
// animation frames between the files in hand and the frame, and the frames and late files in the ten seconds after it.
// --nowarm has the page skip the shader warm-up (client/shell/main.ts), which on a slow card can hold the frame 30 s
// after the map is in. The bytes that came on the line are counted before the first frame, from it to the world shown
// and after, the page's and its workers' apart, when they came and not when they were asked for; a worker's own workers
// are counted too. A title that called the link slow and fetched nothing ahead is said and counted. --shot keeps the page's picture as the splash has faded and five seconds on. --times runs each case that often and prints the medians and how many lifts were the time limit's.
// --against names a second client, or --against-query a second address for the same one: the two are run in turn. --keep-client serves a client built from
// another commit with its own wire version (server/wire.ts). Writes <run>-<mbit>mbit.json and first-wait.txt into
// --out. The client must be built (bun run build), and --dist names another.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startServer } from "../server/main.ts";
import { startFront } from "../server/front.ts";
import { loadConfig } from "../server/settings/config.ts";
import { placeKey } from "../client/core/entry-state.ts";
import { firstFrameParts } from "../client/core/mapload.ts";
import { CHROME_FLAGS, findChrome } from "./chrome.ts";
import { devtools, headOf, browserLink } from "./map/trip.ts";
import { firstFrame } from "./sizes.ts";
import { firstStart } from "../server/start-spots.ts";
import { WAIT_NAMES } from "../client/core/after-draw.ts";

const ROOT = resolve(import.meta.dir, "..");
const value = (flag: string, otherwise: string): string => {
  const at = process.argv.indexOf(flag);
  return at >= 0 ? process.argv[at + 1]! : otherwise;
};
/** Seconds past the splash's lift a run waits for the page to say the world it waited for had come. */
const READY = Number(value("--ready", "30"));
/** Seconds a run waits for the first world frame before it gives up. */
const PATIENCE = 240;
/** Seconds the run keeps recording frames after the first world frame. */
const AFTER = Number(value("--after", "10"));

/** Every page's frame intervals and long animation frames, kept on the page for the run to read after the mark. */
const RECORDER = `(() => {
  const frames = [], long = [], audio = [];
  if (window.AudioContext) window.AudioContext = new Proxy(window.AudioContext, {
    construct(type, args, target) {
      const start = performance.now();
      const value = Reflect.construct(type, args, target);
      audio.push({ start, duration:performance.now()-start });
      return value;
    }
  });
  let last = 0;
  const tick = (t) => { if (last) frames.push([last, t - last]); last = t; if (frames.length < 50000) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) long.push({ start: e.startTime, duration: e.duration, blocking: e.blockingDuration,
      scripts: (e.scripts || []).map((s) => ({ at: (s.sourceURL || "").replace(/^.*\\//, "") + (s.sourceFunctionName ? " " + s.sourceFunctionName : "") + " (" + s.invokerType + ")", duration: s.duration })).sort((a, b) => b.duration - a.duration).slice(0, 2) }); })
      .observe({ type: "long-animation-frame", buffered: true });
  } catch {}
  globalThis.snarkWaitRecord = { frames, long, audio };
})()`;
// The full trip module can itself wait on late imports for seconds on a slow link.
export const STEP_PROBE = `export const TripProbe = {
  watch(app, _counts, global) {
    const drawn = app.drawn;
    app.drawn = function(...args) {
      const result = drawn.apply(this, args);
      app.drawn = drawn;
      global.snarkTrip = { app, marks: [{ at: performance.now() }] };
      return result;
    };
  }
};`;

/** The GL renderer the page's own canvas gets, so a run in software is never read as one on a card. */
const RENDERER = `(() => { const g = document.createElement("canvas").getContext("webgl2"); if (!g) return "no WebGL2"; const d = g.getExtension("WEBGL_debug_renderer_info"); return String(d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)); })()`;

// Chrome omits a mark's detail from toJSON().
export const READ_REVEAL = `(() => {
  const mark = performance.getEntriesByName("snark-world-shown")[0];
  return mark ? { startTime: mark.startTime, detail: mark.detail } : null;
})()`;

// The page's own word for when what the splash waited for had come, which is later than the lift at a time limit.
export const READ_READY = `(() => {
  const mark = performance.getEntriesByName("snark-world-ready")[0];
  return mark ? { startTime: mark.startTime, waits: mark.detail?.waits ?? [] } : null;
})()`;

/**
 * Until when the splash waited for each thing, from the page's notes of a time and the bits missing then
 * (client/core/after-draw.ts WAIT_*): the last time each was missing ended, latest last; Infinity if it never came.
 */
export function waitedUntil(waits: readonly number[], names: readonly string[] = WAIT_NAMES): { what: string; until: number }[] {
  const out: { what: string; until: number }[] = [];
  names.forEach((what, bit) => {
    let until = -1;
    for (let k = 0; k < waits.length; k += 2) if (waits[k + 1]! & (1 << bit)) until = waits[k + 2] ?? Infinity;
    if (until >= 0) out.push({ what, until });
  });
  return out.sort((a, b) => a.until - b.until);
}

/** The middle of `values`, or NaN for none. */
export const median = (values: readonly number[]): number => {
  const v = [...values].sort((a, b) => a - b);
  return v.length === 0 ? NaN : v.length % 2 ? v[(v.length - 1) / 2]! : (v[v.length / 2 - 1]! + v[v.length / 2]!) / 2;
};

interface TitleTiming { scene: string; longestFrame: number; longestBlock: number; link: string }
interface Reveal { startTime: number; detail: { bare: number; bytesLeft: number; timedOut: boolean; waits?: number[] } }

/** What a run measured: milliseconds to the first world frame, to the splash's lift and to the world it waited for, and whether the lift was the time limit's. */
export interface WaitStats { frame: number; shown: number; ready: number; timedOut: boolean; still: boolean }

interface Recorded { audio: { start: number; duration: number }[]; frames: [number, number][]; long: { start: number; duration: number; blocking: number; scripts: { at: string; duration: number }[] }[] }

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Where a built file's line and column (both from 0) came from, by its source map beside it; null without one. */
function sourceOf(dist: string): (file: string, line: number, column: number) => string | null {
  const maps = new Map<string, { sources: string[]; lines: number[][][] } | null>();
  const read = (file: string) => {
    if (maps.has(file)) return maps.get(file)!;
    const path = join(dist, file + ".map");
    let map: { sources: string[]; lines: number[][][] } | null = null;
    if (existsSync(path)) {
      const raw = JSON.parse(readFileSync(path, "utf8")) as { sources: string[]; mappings: string };
      const state = [0, 0, 0, 0];
      map = { sources: raw.sources, lines: raw.mappings.split(";").map((line) => {
        state[0] = 0;
        return line.split(",").filter(Boolean).map((segment) => {
          const out: number[] = [];
          for (let i = 0, value = 0, shift = 0; i < segment.length; i++) {
            const digit = B64.indexOf(segment[i]!);
            value += (digit & 31) << shift;
            if (digit & 32) shift += 5;
            else {
              out.push(value & 1 ? -(value >> 1) : value >> 1);
              value = shift = 0;
            }
          }
          for (let k = 0; k < Math.min(4, out.length); k++) out[k] = state[k] = state[k]! + out[k]!;
          return out;
        });
      }) };
    }
    maps.set(file, map);
    return map;
  };
  return (file, line, column) => {
    const map = read(file);
    const segments = map?.lines[line];
    if (!map || !segments) return null;
    let found: number[] | undefined;
    for (const s of segments) if (s[0]! <= column && s.length >= 4) found = s;
    return found ? `${map.sources[found[1]!]!.replace(/^(\.\.\/)+/, "")}:${found[2]! + 1}` : null;
  };
}

/** Self time by function in a CPU profile, most first, named by source where the build left a map. */
function selfTimes(profile: { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number } }[]; samples: number[]; timeDeltas: number[] }, top: number, dist: string): [string, number][] {
  const source = sourceOf(dist);
  const name = new Map(profile.nodes.map((n) => {
    const file = n.callFrame.url.replace(/^.*\//, "");
    const at = file ? source(file, n.callFrame.lineNumber, n.callFrame.columnNumber) ?? `${file}:${n.callFrame.lineNumber + 1}` : "";
    return [n.id, `${n.callFrame.functionName || "(anonymous)"} ${at}`.trim()];
  }));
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
  protocol?: string;
  /** Bytes on the line, headers and body. */
  wire: number;
  cached: boolean;
  failed?: string;
  /** The navigation it belongs to: 0 the title or an earlier visit, 1 the game page. */
  stage: number;
  /** The worker that asked, by its script, and the range it asked for; neither for the page's own. */
  by?: string;
  range?: string;
  /** Bytes on the line as they came: a time and a count, in turn. */
  got: number[];
}

/** Bytes of request `a` that came on the line from `from` to `to`, in the page's seconds: what its end adds to the pieces counted goes at its end. */
export function cameIn(a: { wire: number; end?: number; got: readonly number[] }, from: number, to: number): number {
  let bytes = 0, seen = 0;
  for (let k = 0; k < a.got.length; k += 2) {
    seen += a.got[k + 1]!;
    if (a.got[k]! > from && a.got[k]! <= to) bytes += a.got[k + 1]!;
  }
  if (a.end !== undefined && a.wire > seen && a.end > from && a.end <= to) bytes += a.wire - seen;
  return bytes;
}

/** The old page and its workers may still receive bytes after the new navigation starts. */
export function acrossEnter(a: Pick<Asked, "wire" | "got" | "end">, zero: number) {
  return { wire: cameIn(a, -Infinity, zero), afterEnter: cameIn(a, zero, Infinity) };
}

type RunName = "cold" | "known" | "title" | "root" | "again" | "deploy";

/** A copy of the built client a run may write to. On a Mac's disk the files are clones and take no room. */
function copyOf(dist: string, out: string): string {
  const to = mkdtempSync(join(out, "client-"));
  const done = Bun.spawnSync(["cp", process.platform === "darwin" ? "-Rc" : "-R", `${dist}/`, to]);
  if (done.exitCode !== 0) throw new Error(`could not copy ${dist}: ${done.stderr.toString()}`);
  return to;
}

/** Gives every file of `dir` not named after its hash a new modified time, as a build that wrote it again does; their count. */
export function writtenAgain(dir: string, at = new Date()): number {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) n += writtenAgain(path, at);
    else if (e.isFile() && !/\.[0-9a-f]{16}\./.test(e.name)) {
      utimesSync(path, at, at);
      n++;
    }
  }
  return n;
}

/** Requests in groups by file, largest first: the count, the bytes on the line and how many came from a cache. */
export function byFile(rows: readonly { file: string; wire: number; how: string }[]): { file: string; requests: number; wire: number; cached: number }[] {
  const out = new Map<string, { file: string; requests: number; wire: number; cached: number }>();
  for (const r of rows) {
    const f = out.get(r.file) ?? out.set(r.file, { file: r.file, requests: 0, wire: 0, cached: 0 }).get(r.file)!;
    f.requests++;
    f.wire += r.wire;
    if (r.how === "cache" || r.how === "304") f.cached++;
  }
  return [...out.values()].sort((a, b) => b.wire - a.wire);
}

/** A request's file: its path under the server, without the query. */
const fileOf = (url: string, base = "/"): string => {
  if (url.startsWith("blob:")) return "(made in the page)";
  const path = new URL(url).pathname;
  return (path.startsWith(base) ? path.slice(base.length) : path.replace(/^\//, "")) || "index.html";
};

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

type Page = Awaited<ReturnType<typeof devtools>>;

/** Waits up to `seconds` for `selector` on the page; false if it never shows. */
async function shows(page: Page, selector: string, seconds = 30): Promise<boolean> {
  for (const end = performance.now() + seconds * 1000; performance.now() < end; await Bun.sleep(100)) {
    if (await page.value<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`).catch(() => false)) return true;
  }
  return false;
}

/** A left click at the middle of `selector`, as a player's mouse makes it. */
async function click(page: Page, selector: string): Promise<void> {
  if (!(await shows(page, selector))) throw new Error(`the title never showed ${selector}`);
  const at = await page.value<{ x: number; y: number }>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
}

/**
 * A cluster of two worlds of `map` behind one front, as a host runs it: the root title lists both, and Play opens the
 * first. Their saves and the cluster's folder go under `out`.
 */
function cluster(map: string, dist: string, out: string, keepClient: boolean) {
  const run = mkdtempSync(join(out, "cluster-"));
  const folder = join(run, "clusters");
  const worlds = ["miami", "second"].map((slug) => {
    const { rules } = loadConfig({}, ["-clusterid=wait", `-ClusterDirOverride=${folder}`, `?SessionName=${slug}`]);
    return startServer({ dev: true, hostname: "127.0.0.1", port: 0, config: rules, publicUrl: "/" + slug, dbPath: join(run, slug + ".db"), map, clientDir: dist, noBackups: true, keepClient });
  });
  const front = startFront(join(folder, "wait"), 0, "127.0.0.1");
  return { world: worlds[0]!, port: front.port, stop: () => { front.stop(); for (const w of worlds) w.stop(); rmSync(run, { recursive: true, force: true }); } };
}

/** One run over a link of `mbit`: every request until the first world frame, and what came until the world was shown. */
async function run(opts: { name: RunName; keep: boolean; map: string; dist: string; query: string; file: string; mbit: number; latency: number; cpu: number; title: number; chrome: string; out: string; nowarm: boolean; profile: boolean }): Promise<{ lines: string[]; stats: WaitStats }> {
  const head = headOf(opts.map);
  const root = opts.name === "root" ? cluster(opts.map, opts.dist, opts.out, opts.keep) : null;
  const twice = opts.name === "again" || opts.name === "deploy";
  const copy = opts.name === "deploy" ? copyOf(opts.dist, opts.out) : null;
  const server = root?.world ?? startServer({ dev: true, port: 0, clientDir: copy ?? opts.dist, map: opts.map, keepClient: opts.keep });
  // The root run creates a survivor at the world's first place, as a new player who takes the first one does. Any other
  // joins where the server starts a first arrival, which is the place its map.json tells the page to ask ground for.
  const at = root ? server.host.world.spawns[0]! : firstStart(server.host.world);
  const kind = kinds(opts.dist, opts.map, at.x, at.z);
  // The root run's world is served under its path; its files are named as the world's own page names them.
  const fileIn = (url: string): string => fileOf(url, root ? "/miami/" : "/");
  const h2 = process.argv.includes("--h2");
  const link = await browserLink(root?.port ?? server.port, opts.mbit, opts.latency, h2);
  const profile = mkdtempSync(join(tmpdir(), "snark-wait-"));
  const chrome = Bun.spawn([opts.chrome, "--headless=new", ...CHROME_FLAGS, ...link.flags, "--mute-audio", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--window-size=1280,720", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });
  const lines: string[] = [];
  const say = (line: string): void => void (lines.push(line), console.log(line));
  let page: Page | null = null;
  try {
    page = await devtools(profile);
    const asked = new Map<string, Asked>();
    let stage = 0;
    let zero = 0;
    const unmute = process.argv.includes("--unmute");
    const step = unmute || process.argv.includes("--step");
    if (step && opts.name === "root") throw new Error("Use a direct join for input timing");
    if (step) {
      const tab = page;
      tab.on("Fetch.requestPaused", ({ requestId }) => {
        void tab.send("Fetch.fulfillRequest", {
          requestId, responseCode: 200,
          responseHeaders: [{ name: "Content-Type", value: "text/javascript" }],
          body: Buffer.from(STEP_PROBE).toString("base64"),
        }).catch(() => {});
      });
      await tab.send("Fetch.enable", { patterns: [{ urlPattern: `${link.base}/trip.js`, requestStage: "Request" }] });
    }
    const game = `${link.base}/?quick=1&name=wait${unmute ? "&trip&muted=1" : step ? "&trip" : ""}${opts.nowarm ? "&nowarm" : ""}${opts.query ? `&${opts.query}` : ""}`;
    // A worker is a target of its own: each is attached as it starts, and held until its requests are being told.
    const workers = new Map<string, string>();
    const tab = page;
    page.on("Target.attachedToTarget", (p) => {
      if (p.targetInfo.type === "worker") {
        workers.set(p.sessionId, fileIn(p.targetInfo.url));
        void tab.send("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }, p.sessionId).catch(() => {});
        // A worker's own workers attach to it, not to the page: the title's scene starts its asset worker so.
        void tab.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, p.sessionId).catch(() => {});
      }
      void tab.send("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => {});
    });
    await page.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    const idOf = (p: { requestId: string }, session?: string): string => `${session ?? ""}:${p.requestId}`;
    page.on("Network.requestWillBeSent", (p, session) => {
      if (!session && p.type === "Document" && (p.request.url === game || (root && new URL(p.request.url).pathname.endsWith("/play.html")))) zero = p.timestamp;
      // A redirect keeps its id: the first leg is kept under a name of its own.
      const id = idOf(p, session), was = asked.get(id);
      if (was && p.redirectResponse) asked.set(`${id}:${was.start}`, { ...was, end: p.timestamp, status: p.redirectResponse.status, wire: p.redirectResponse.encodedDataLength ?? 0 });
      const range = p.request.headers?.Range ?? p.request.headers?.range;
      asked.set(id, { url: p.request.url, start: p.timestamp, wire: 0, cached: false, stage, got: [], ...(session ? { by: workers.get(session) ?? "a worker" } : {}), ...(range ? { range } : {}) });
    });
    page.on("Network.dataReceived", (p, session) => {
      const a = asked.get(idOf(p, session));
      if (a && p.encodedDataLength > 0) a.got.push(p.timestamp, p.encodedDataLength);
    });
    page.on("Network.responseReceived", (p, session) => {
      const a = asked.get(idOf(p, session));
      if (!a) return;
      a.status = p.response.status;
      a.protocol = p.response.protocol;
      a.cached ||= !!(p.response.fromDiskCache || p.response.fromPrefetchCache || p.response.fromServiceWorker || p.response.fromMemoryCache);
    });
    page.on("Network.requestServedFromCache", (p, session) => void (asked.get(idOf(p, session)) && (asked.get(idOf(p, session))!.cached = true)));
    page.on("Network.loadingFinished", (p, session) => {
      const a = asked.get(idOf(p, session));
      if (a) Object.assign(a, { end: p.timestamp, wire: p.encodedDataLength ?? 0 });
    });
    page.on("Network.loadingFailed", (p, session) => {
      const a = asked.get(idOf(p, session));
      if (a) Object.assign(a, { end: p.timestamp, failed: p.canceled ? "cancelled" : p.errorText });
    });
    await page.send("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0 });
    await page.send("Page.enable");
    if (opts.cpu > 1) await page.send("Emulation.setCPUThrottlingRate", { rate: opts.cpu });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: RECORDER });
    if (opts.name === "known") await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem(${JSON.stringify(placeKey("/", "wait"))}, ${JSON.stringify(JSON.stringify({ x: at.x, z: at.z }))})` });
    let titleTiming: TitleTiming | null = null;
    if (opts.name === "title" || root) {
      await page.send("Page.navigate", { url: `${link.base}/` });
      await Bun.sleep(opts.title * 1000);
      titleTiming = await page.value<TitleTiming>(`(() => {
        const { frames, long } = globalThis.snarkWaitRecord;
        const c = navigator.connection;
        return { scene: document.body?.dataset.titleScene ?? "still", link: c ? c.effectiveType + ", " + c.rtt + " ms, " + c.downlink + " Mbit/s" : "",
          longestFrame: Math.max(0, ...frames.map(([, duration]) => duration)),
          longestBlock: Math.max(0, ...long.map(frame => frame.blocking ?? 0)) };
      })()`);
    }
    let rewritten = 0;
    if (twice) {
      await page.send("Page.navigate", { url: game });
      for (const end = performance.now() + PATIENCE * 1000; !(await page.value<Reveal | null>(READ_REVEAL).catch(() => null)); await Bun.sleep(200)) {
        if (performance.now() > end) throw new Error(`${opts.name} over ${opts.mbit} Mbit/s: the first visit showed no world in ${PATIENCE} s`);
      }
      await Bun.sleep(opts.title * 1000);
      await page.send("Page.navigate", { url: "about:blank" });
      await Bun.sleep(1000);
      if (copy) rewritten = writtenAgain(copy);
    }
    if (root) {
      // The cluster serves both maps, but the bytes below are counted for /miami/.
      await click(page, '[data-action="begin"]');
      await click(page, "#name");
      await page.send("Input.insertText", { text: "wait" });
      await click(page, '[data-action="spawn"]:enabled');
      await click(page, '[data-action="start-map"][data-world$="/miami/"]:enabled');
      const place = '[data-action="place"]:enabled';
      if (!(await shows(page, place))) throw new Error("Miami showed no spawn point");
      stage = 1;
      await click(page, place);
    } else {
      stage = 1;
      await page.send("Page.navigate", { url: game });
    }
    if (opts.profile) {
      await page.send("Profiler.enable");
      await page.send("Profiler.setSamplingInterval", { interval: 500 });
      await page.send("Profiler.start");
    }
    const t0 = performance.now();
    let mark: number | null = null;
    while (mark === null && performance.now() - t0 < PATIENCE * 1000 && chrome.exitCode === null) {
      await Bun.sleep(100);
      mark = await page.value<number | null>(step ? "globalThis.snarkTrip?.marks[0]?.at ?? null" : `performance.getEntriesByName("snark-first-world-frame")[0]?.startTime ?? null`).catch(() => null);
    }
    const profiled = opts.profile ? await page.send("Profiler.stop").catch(() => null) : null;
    let movement: { pressed: number; moved: number; playable?: number } | null = null;
    if (step && mark !== null) {
      const key = { code: "KeyW", key: "w", windowsVirtualKeyCode: 87 };
      const until = performance.now() + 10000;
      while (!await page.value("!!globalThis.snarkTrip?.app?.session.own")) {
        if (performance.now() > until) throw new Error("Missing trip probe");
        await Bun.sleep(16);
      }
      await page.value(`(() => {
        const a = snarkTrip.app, { x, z } = a.session.own;
        window.motion = { pressed:performance.now(), moved:0 };
        if (${unmute}) {
          if (!a.ui.settings.muted) throw new Error("Expected a muted start");
          a.ui.settings.muted = false;
          const ready = () => {
            if (a.sounds?.library.playable.some(n => n > 0)) motion.playable = performance.now();
            else requestAnimationFrame(ready);
          };
          requestAnimationFrame(ready);
        }
        const look = () => {
          if (Math.hypot(a.session.own.x-x, a.session.own.z-z) >= 0.1) motion.moved = performance.now();
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      })()`);
      await page.send("Input.dispatchKeyEvent", { ...key, type:"keyDown" });
      while (!await page.value("window.motion.moved")) {
        if (performance.now() > until) throw new Error("No step after W");
        await Bun.sleep(16);
      }
      await page.send("Input.dispatchKeyEvent", { ...key, type:"keyUp" });
      if (unmute) {
        while (!await page.value("window.motion.playable")) {
          if (performance.now() > until + 20000) throw new Error("No playable cue after unmute");
          await Bun.sleep(100);
        }
      }
      movement = await page.value("window.motion");
    }
    // --shot: the picture a player has as the splash has faded, and five seconds on.
    if (process.argv.includes("--shot") && mark !== null && !step) {
      for (const end = performance.now() + 12500; performance.now() < end && !(await page.value<Reveal | null>(READ_REVEAL).catch(() => null)); ) await Bun.sleep(50);
      await Bun.sleep(700);
      await page.shot(join(opts.out, `${opts.file}-shown.png`));
      await Bun.sleep(4300);
      await page.shot(join(opts.out, `${opts.file}-5s-on.png`));
    }
    // The frames after the mark, and requests still on the line finish so their bytes are known.
    await Bun.sleep(AFTER * 1000);
    if (mark === null) {
      throw new Error(`${opts.name} over ${opts.mbit} Mbit/s: no first world frame in ${PATIENCE} s`);
    }
    // A short --after run can end before the loader has lifted.
    let shown: Reveal | null = null;
    if (!step) {
      const deadline = performance.now() + Math.max(0, 12000 - AFTER * 1000);
      do {
        shown = await page.value<Reveal | null>(READ_REVEAL);
        if (shown || performance.now() >= deadline) break;
        await Bun.sleep(100);
      } while (true);
    }
    // A client that notes what its splash waits for says when that had come, which a lift at the time limit does not.
    type Ready = { startTime: number; waits: number[] } | null;
    const tab1 = page, readReady = (): Promise<Ready> => tab1.value<Ready>(READ_READY).catch(() => null);
    let ready: Ready = null;
    if (shown?.detail.waits) {
      for (const end = performance.now() + READY * 1000; performance.now() < end; await Bun.sleep(200)) if ((ready = await readReady())) break;
    }
    const stats: WaitStats = { frame: mark, shown: shown?.startTime ?? NaN, ready: ready?.startTime ?? (shown && !shown.detail.timedOut ? shown.startTime : NaN), timedOut: shown?.detail.timedOut ?? false, still: titleTiming?.scene === "still" };
    const protocol = await page.value<string>("performance.getEntriesByType('navigation')[0].nextHopProtocol");
    // A page answered from the browser's cache on a second visit names no transport.
    if (protocol !== (h2 ? "h2" : "http/1.1") && !(twice && protocol === "")) throw new Error("Unexpected transport " + protocol);
    const record = await page.value<Recorded | null>("globalThis.snarkWaitRecord ?? null").catch(() => null);
    const renderer = await page.value<string>(RENDERER).catch(() => "unknown");
    const own = [...asked.values()].filter((a) => !a.by);
    const before = own.filter((a) => a.stage === 1 && zero > 0 && a.start >= zero && (a.start - zero) * 1000 <= mark!).sort((a, b) => a.start - b.start);
    const rows = before.map((a) => ({ file: fileIn(a.url), protocol: a.protocol, kind: kind(fileIn(a.url)), start: (a.start - zero) * 1000, end: a.end === undefined ? null : (a.end - zero) * 1000, wire: a.wire, how: a.failed ?? (a.cached ? "cache" : a.status === 304 ? "304" : String(a.status ?? "?")) }));
    const title = [...asked.values()].filter((a) => a.stage === 0 || a.start < zero).map((a) => ({ file: fileIn(a.url), protocol: a.protocol, ...acrossEnter(a, zero), how: a.failed ?? (a.cached ? "cache" : String(a.status ?? "?")), ...(a.by ? { by: a.by } : {}) }));
    const titleBytes = title.reduce((n, a) => n + a.wire, 0);
    const titleAfterEnter = title.reduce((n, a) => n + a.afterEnter, 0);
    // What the workers asked on the game page, to the end of the watch: the art's ranges are the asset worker's.
    const art = [...asked.values()].filter((a) => a.by && a.stage === 1 && zero > 0 && a.start >= zero).sort((a, b) => a.start - b.start)
      .map((a) => ({ by: a.by!, file: fileIn(a.url), range: a.range ?? "", start: (a.start - zero) * 1000, end: a.end === undefined ? null : (a.end - zero) * 1000, wire: a.wire, how: a.failed ?? (a.cached ? "cache" : a.status === 304 ? "304" : String(a.status ?? "?")) }));
    const after = own.filter((a) => a.stage === 1 && zero > 0 && (a.start - zero) * 1000 > mark! && (a.start - zero) * 1000 <= mark! + AFTER * 1000).sort((a, b) => a.start - b.start)
      .map((a) => ({ file: fileIn(a.url), protocol: a.protocol, start: (a.start - zero) * 1000, end: a.end === undefined ? null : (a.end - zero) * 1000, wire: a.wire }));
    writeFileSync(join(opts.out, `${opts.file}.json`), JSON.stringify({ stats, mark, shown, ready, titleTiming, movement, protocol, renderer, titleBytes, titleAfterEnter, rewritten, title, rows, after, art, record, profile: profiled?.profile ? selfTimes(profiled.profile, 60, opts.dist) : null }, null, 1));
    const kib = (n: number): string => (n / 1024).toFixed(1).padStart(8);
    const sec = (ms: number | null): string => (ms === null ? "   after" : (ms / 1000).toFixed(2).padStart(8));
    const what = opts.name === "root" ? `a first visit to the cluster's title for ${opts.title} s, then Play, a name and the first place` : opts.name === "title" ? `the title for ${opts.title} s, then the game`
      : opts.name === "again" ? `a second visit, after ${opts.title} s in the world on the first` : opts.name === "deploy" ? `a visit after a build wrote the same ${rewritten} files again, ${opts.title} s in the world before it`
      : opts.name === "known" ? "the game page cold, its place known" : "the game page cold";
    say(`${what} over ${opts.mbit} Mbit/s, ${opts.latency} ms there and back${opts.cpu > 1 ? `, CPU / ${opts.cpu}` : ""}, on ${head.id}${opts.query ? `, ?${opts.query}` : ""}: ${shown ? `world shown at ${(shown.startTime / 1000).toFixed(2)} s${shown.detail.timedOut ? ` (the time limit${ready ? `, ready at ${(ready.startTime / 1000).toFixed(2)} s` : shown.detail.waits ? `, not ready ${READY} s on` : ""})` : ""}, ` : ""}first world frame at ${(mark / 1000).toFixed(2)} s`);
    say("  transport " + (protocol || "none: the page came from the cache"));
    if (titleTiming) {
      say(`  title ${titleTiming.scene}, longest frame ${Math.round(titleTiming.longestFrame)} ms, longest block ${Math.round(titleTiming.longestBlock)} ms`);
    }
    if (shown) {
      const { bare, bytesLeft, timedOut } = shown.detail;
      say(`  world shown at ${(shown.startTime / 1000).toFixed(2)} s, ${((shown.startTime - mark) / 1000).toFixed(2)} s after the first frame (${timedOut ? "time limit" : "ready"}), ${bare} textures without a first step, ${bytesLeft} bytes pending`);
      const waits = ready?.waits ?? shown.detail.waits;
      if (waits) say(`  the splash waited for ${waitedUntil(waits).map((w) => `${w.what} until ${w.until === Infinity ? "past the watch" : `${(w.until / 1000).toFixed(2)} s`}`).join(", ") || "nothing"}`);
    } else if (!step) say("  no snark-world-shown mark recorded");
    if (movement) {
      say("  W pressed at " + sec(movement.pressed) + " s, first step at " + sec(movement.moved) + " s");
      if (movement.playable) say("  first decoded cue on device " + sec(movement.playable - movement.pressed) + " s after unmute");
    }
    const sumOf = (rs: readonly { wire: number }[]): number => rs.reduce((n, r) => n + r.wire, 0);
    if (opts.name === "title" || root) say(`  the title took ${kib(titleBytes)} KiB on the line before Enter, ${kib(sumOf(title.filter((t) => "by" in t)))} of them its workers'. Another ${kib(titleAfterEnter)} KiB arrived after Enter.`);
    // A title that takes the link for slow shows a still and fetches nothing ahead (client/core/startup-budget.ts).
    if (stats.still) say(`  the title showed its still and fetched nothing ahead: the browser called the link ${titleTiming?.link || "unknown"}`);
    if (twice) say(`  the first visit took ${kib(titleBytes)} KiB on the line`);
    say(`     start      end      KiB  how     kind         file`);
    for (const r of rows) say(`  ${sec(r.start)} ${sec(r.end)} ${kib(r.wire)}  ${r.how.padEnd(7)} ${r.kind.padEnd(12)} ${r.file}`);
    const sum = (rs: typeof rows): number => rs.reduce((n, r) => n + r.wire, 0);
    for (const k of ["first frame", "curves", "landmarks", "map waited", "not waited"] as const) {
      const of = rows.filter((r) => r.kind === k);
      say(`  ${k.padEnd(12)} ${String(of.length).padStart(4)} files ${kib(sum(of))} KiB on the line, ${of.filter((r) => r.how === "cache" || r.how === "304").length} from the cache or a 304`);
    }
    say(`  waited for   ${kib(sum(rows.filter((r) => WAITED.includes(r.kind))))} KiB on the line; asked for besides ${kib(sum(rows.filter((r) => !WAITED.includes(r.kind))))} KiB`);
    // Bytes are counted when they came, not when they were asked for, so a request still open counts what it has brought.
    const lift = shown?.startTime ?? mark + AFTER * 1000;
    const game1 = [...asked.values()].filter((a) => a.stage === 1 && zero > 0 && a.start >= zero);
    const came = (of: (file: string, a: Asked) => boolean, from: number, to: number): number => game1.reduce((n, a) => n + (of(fileIn(a.url), a) ? cameIn(a, zero + from / 1000, zero + to / 1000) : 0), 0);
    const spans: [string, number, number][] = [["before the first frame", -Infinity, mark], ["from it to the world shown", mark, lift], ["after, to the end of the watch", lift, Infinity]];
    for (const [name, from, to] of spans) {
      const part = (pattern: RegExp, worker: boolean): string => kib(came((f, a) => !!a.by === worker && pattern.test(f), from, to)).trim();
      say(`  on the line ${name}: the page ${kib(came((_, a) => !a.by, from, to)).trim()} KiB (scripts ${part(/\.js$/, false)}, map ${part(/(^|\/)map\//, false)}, pictures ${part(/\.(webp|avif|png|svg)$/, false)}), the workers ${kib(came((_, a) => !!a.by, from, to)).trim()} KiB (textures ${part(/\.sntx$/, true)}, meshes and pages ${part(/\.(snpt|snpk)$/, true)})`);
    }
    const artTo = game1.filter((a) => a.by && (a.start - zero) * 1000 <= lift);
    say(`  the workers' ${artTo.length} requests to the world shown, ${artTo.filter((a) => a.end === undefined || (a.end - zero) * 1000 > lift).length} of them still open then, by file:`);
    for (const f of byFile(artTo.map((a) => ({ file: fileIn(a.url), wire: cameIn(a, -Infinity, zero + lift / 1000), how: a.cached ? "cache" : String(a.status ?? "?") }))).slice(0, 12)) say(`    ${String(f.requests).padStart(4)} requests ${kib(f.wire)} KiB  ${f.file}`);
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
      for (const [fn, ms] of selfTimes(profiled.profile, 15, opts.dist)) say(`    ${String(Math.round(ms)).padStart(6)} ms  ${fn}`);
    }
    return { lines, stats };
  } finally {
    page?.close();
    chrome.kill();
    await chrome.exited;
    link.stop();
    if (root) root.stop();
    else server.stop();
    rmSync(profile, { recursive: true, force: true });
    if (copy) rmSync(copy, { recursive: true, force: true });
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
  // Two clients, or one with two addresses, are run in turn, the order turned each time, so the machine's load falls on both.
  const against = process.argv.includes("--against") ? resolve(value("--against", "")) : null, two = against !== null || process.argv.includes("--against-query");
  if (against && !existsSync(join(against, "index.html"))) throw new Error(`${against} holds no built client`);
  const variants = [{ label: two ? "a" : "", dist, query: value("--query", "") }, ...(two ? [{ label: "b", dist: against ?? dist, query: value("--against-query", "") }] : [])];
  const times = Math.max(1, Number(value("--times", "1")));
  const all = new Map<string, WaitStats[]>();
  for (const name of value("--runs", "cold,title").split(",") as RunName[]) {
    for (const mbit of value("--mbit", "5,20").split(",").map(Number)) {
      for (let k = 0; k < times; k++) {
        for (const v of k % 2 ? [...variants].reverse() : variants) {
          const file = `${name}-${mbit}mbit${v.label ? `-${v.label}` : ""}${times > 1 ? `-${k + 1}` : ""}`, key = `${name.padEnd(6)} ${String(mbit).padStart(4)} Mbit/s ${v.label}`;
          try {
            const r = await run({ name, keep: process.argv.includes("--keep-client"), map, dist: v.dist, query: v.query, file, mbit, latency: Number(value("--latency", "100")), cpu: Number(value("--cpu", "1")), title: Number(value("--title", "15")), chrome, out, nowarm: process.argv.includes("--nowarm"), profile: process.argv.includes("--profile") });
            lines.push(...r.lines, "");
            (all.get(key) ?? all.set(key, []).get(key)!).push(r.stats);
          } catch (e) {
            if (times === 1 && !two) throw e;
            lines.push(`${file}: ${e instanceof Error ? e.message : String(e)}`, "");
            console.log(lines.at(-2));
          }
        }
      }
    }
  }
  if (times > 1 || two) {
    const s2 = (ms: number): string => (Number.isNaN(ms) ? "-" : (ms / 1000).toFixed(2)).padStart(7);
    const summary = [`medians, seconds:                 runs   frame   shown   ready  lifts at the time limit, titles that fetched nothing ahead`, ...variants.filter((v) => v.label).map((v) => `  ${v.label} is ${v.dist}${v.query ? ` with ?${v.query}` : ""}`)];
    for (const [key, of] of all) summary.push(`  ${key.padEnd(30)} ${String(of.length).padStart(4)} ${s2(median(of.map((x) => x.frame)))} ${s2(median(of.map((x) => x.shown)))} ${s2(median(of.map((x) => x.ready).filter((x) => !Number.isNaN(x))))}  ${of.filter((x) => x.timedOut).length}, ${of.filter((x) => x.still).length}`);
    for (const line of summary) console.log(line);
    lines.push(...summary);
    writeFileSync(join(out, "summary.txt"), summary.join("\n") + "\n");
  }
  writeFileSync(join(out, "first-wait.txt"), lines.join("\n"));
  process.exit(0);
}
