// `bun tools/first-wait.ts [--map var/maps/miami.snmap] [--mbit 5,20] [--latency 100] [--cpu 1] [--title 15] [--runs cold,title] [--nowarm]`:
// every request a player's browser makes before the first world frame, and which of them the page waits for.
// A server of the map runs here behind the map trip's link (tools/map/link.ts), and a headless Chrome, muted, joins from
// an empty cache. The run "cold" opens the game page straight; the run "known" does too, on a device that kept where it
// last saw the survivor (client/shell/main.ts nearGuess); the run "root" starts a cluster of two worlds behind its
// front, opens the host's root title on an empty profile, stays --title seconds, then clicks Play, types a name, clicks
// the first map and place and so enters as a new player does; the run "title" opens the world's title, stays --title
// seconds, and then opens the game page in the same tab, as Enter does. Each run prints its requests until the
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
// after the map is in. The asset worker's own requests are not seen (they are its target's, not the page's). Writes <run>-<mbit>mbit.json and
// first-wait.txt into --out. The client must be built (bun run build), and --dist names another.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startServer } from "../server/main.ts";
import { startFront } from "../server/front.ts";
import { loadConfig } from "../server/settings/config.ts";
import { placeKey } from "../client/core/entry-state.ts";
import { firstFrameParts } from "../client/core/mapload.ts";
import { CHROME_FLAGS, findChrome } from "./chrome.ts";
import { devtools, headOf, browserLink, tripPlaces } from "./map/trip.ts";
import { firstFrame } from "./sizes.ts";

const ROOT = resolve(import.meta.dir, "..");
const value = (flag: string, otherwise: string): string => {
  const at = process.argv.indexOf(flag);
  return at >= 0 ? process.argv[at + 1]! : otherwise;
};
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

interface TitleTiming { scene: string; longestFrame: number; longestBlock: number }
interface Reveal { startTime: number; detail: { bare: number; bytesLeft: number; timedOut: boolean } }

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
  /** The navigation it belongs to: 0 the title, 1 the game page. */
  stage: number;
}

/** A request's file: its path under the server, without the query. */
const fileOf = (url: string, base = "/"): string => {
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
function cluster(map: string, dist: string, out: string) {
  const run = mkdtempSync(join(out, "cluster-"));
  const folder = join(run, "clusters");
  const worlds = ["miami", "second"].map((slug) => {
    const { rules } = loadConfig({}, ["-clusterid=wait", `-ClusterDirOverride=${folder}`, `?SessionName=${slug}`]);
    return startServer({ dev: true, hostname: "127.0.0.1", port: 0, config: rules, publicUrl: "/" + slug, dbPath: join(run, slug + ".db"), map, clientDir: dist, noBackups: true });
  });
  const front = startFront(join(folder, "wait"), 0, "127.0.0.1");
  return { world: worlds[0]!, port: front.port, stop: () => { front.stop(); for (const w of worlds) w.stop(); rmSync(run, { recursive: true, force: true }); } };
}

/** One run over a link of `mbit`: every request until the first world frame. */
async function run(opts: { name: "cold" | "known" | "title" | "root"; map: string; dist: string; mbit: number; latency: number; cpu: number; title: number; chrome: string; out: string; nowarm: boolean; profile: boolean }): Promise<string[]> {
  const head = headOf(opts.map);
  const { from } = tripPlaces(head);
  const root = opts.name === "root" ? cluster(opts.map, opts.dist, opts.out) : null;
  const server = root?.world ?? startServer({ dev: true, port: 0, clientDir: opts.dist, map: opts.map });
  // The root run creates a survivor at the world's first place, as a new player who takes the first one does.
  const at = root ? server.host.world.spawns[0]! : from;
  if (!root) Object.assign(server.host.world, { spawn: { x: from.x, z: from.z, yaw: 0 } });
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
    const game = `${link.base}/?quick=1&name=wait${unmute ? "&trip&muted=1" : step ? "&trip" : ""}${opts.nowarm ? "&nowarm" : ""}`;
    page.on("Network.requestWillBeSent", (p) => {
      if (p.type === "Document" && (p.request.url === game || (root && new URL(p.request.url).pathname.endsWith("/play.html")))) zero = p.timestamp;
      // A redirect keeps its id: the first leg is kept under a name of its own.
      const was = asked.get(p.requestId);
      if (was && p.redirectResponse) asked.set(`${p.requestId}:${was.start}`, { ...was, end: p.timestamp, status: p.redirectResponse.status, wire: p.redirectResponse.encodedDataLength ?? 0 });
      asked.set(p.requestId, { url: p.request.url, start: p.timestamp, wire: 0, cached: false, stage });
    });
    page.on("Network.responseReceived", (p) => {
      const a = asked.get(p.requestId);
      if (!a) return;
      a.status = p.response.status;
      a.protocol = p.response.protocol;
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
    let titleBytes = 0, titleTiming: TitleTiming | null = null;
    if (opts.name === "title" || root) {
      await page.send("Page.navigate", { url: `${link.base}/` });
      await Bun.sleep(opts.title * 1000);
      titleTiming = await page.value<TitleTiming>(`(() => {
        const { frames, long } = globalThis.snarkWaitRecord;
        return { scene: document.body?.dataset.titleScene ?? "still",
          longestFrame: Math.max(0, ...frames.map(([, duration]) => duration)),
          longestBlock: Math.max(0, ...long.map(frame => frame.blocking ?? 0)) };
      })()`);
      titleBytes = [...asked.values()].reduce((n, a) => n + a.wire, 0);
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
      titleBytes = [...asked.values()].reduce((n, a) => n + a.wire, 0);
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
    const protocol = await page.value<string>("performance.getEntriesByType('navigation')[0].nextHopProtocol");
    if (protocol !== (h2 ? "h2" : "http/1.1")) throw new Error("Unexpected transport " + protocol);
    const record = await page.value<Recorded | null>("globalThis.snarkWaitRecord ?? null").catch(() => null);
    const renderer = await page.value<string>(RENDERER).catch(() => "unknown");
    const before = [...asked.values()].filter((a) => a.stage === 1 && zero > 0 && a.start >= zero && (a.start - zero) * 1000 <= mark!).sort((a, b) => a.start - b.start);
    const rows = before.map((a) => ({ file: fileIn(a.url), protocol: a.protocol, kind: kind(fileIn(a.url)), start: (a.start - zero) * 1000, end: a.end === undefined ? null : (a.end - zero) * 1000, wire: a.wire, how: a.failed ?? (a.cached ? "cache" : a.status === 304 ? "304" : String(a.status ?? "?")) }));
    const title = [...asked.values()].filter((a) => a.stage === 0 || a.start < zero).map((a) => ({ file: fileIn(a.url), protocol: a.protocol, wire: a.wire, how: a.failed ?? (a.cached ? "cache" : String(a.status ?? "?")) }));
    const after = [...asked.values()].filter((a) => a.stage === 1 && zero > 0 && (a.start - zero) * 1000 > mark! && (a.start - zero) * 1000 <= mark! + AFTER * 1000).sort((a, b) => a.start - b.start)
      .map((a) => ({ file: fileIn(a.url), protocol: a.protocol, start: (a.start - zero) * 1000, end: a.end === undefined ? null : (a.end - zero) * 1000, wire: a.wire }));
    writeFileSync(join(opts.out, `${opts.name}-${opts.mbit}mbit.json`), JSON.stringify({ mark, shown, titleTiming, movement, protocol, renderer, titleBytes, title, rows, after, record, profile: profiled?.profile ? selfTimes(profiled.profile, 60, opts.dist) : null }, null, 1));
    const kib = (n: number): string => (n / 1024).toFixed(1).padStart(8);
    const sec = (ms: number | null): string => (ms === null ? "   after" : (ms / 1000).toFixed(2).padStart(8));
    say(`${opts.name === "root" ? `a first visit to the cluster's title for ${opts.title} s, then Play, a name and the first place` : opts.name === "title" ? `the title for ${opts.title} s, then the game` : opts.name === "known" ? "the game page cold, its place known" : "the game page cold"} over ${opts.mbit} Mbit/s, ${opts.latency} ms there and back${opts.cpu > 1 ? `, CPU / ${opts.cpu}` : ""}, on ${head.id}: first world frame at ${(mark / 1000).toFixed(2)} s`);
    say("  transport " + protocol);
    if (titleTiming) {
      say(`  title ${titleTiming.scene}, longest frame ${Math.round(titleTiming.longestFrame)} ms, longest block ${Math.round(titleTiming.longestBlock)} ms`);
    }
    if (shown) {
      const { bare, bytesLeft, timedOut } = shown.detail;
      say(`  world shown at ${(shown.startTime / 1000).toFixed(2)} s, ${((shown.startTime - mark) / 1000).toFixed(2)} s after the first frame (${timedOut ? "time limit" : "ready"}), ${bare} textures without a first step, ${bytesLeft} bytes pending`);
    } else if (!step) say("  no snark-world-shown mark recorded");
    if (movement) {
      say("  W pressed at " + sec(movement.pressed) + " s, first step at " + sec(movement.moved) + " s");
      if (movement.playable) say("  first decoded cue on device " + sec(movement.playable - movement.pressed) + " s after unmute");
    }
    if (opts.name === "title" || root) say(`  the title took ${kib(titleBytes)} KiB on the line before Enter`);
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
      for (const [fn, ms] of selfTimes(profiled.profile, 15, opts.dist)) say(`    ${String(Math.round(ms)).padStart(6)} ms  ${fn}`);
    }
    return lines;
  } finally {
    page?.close();
    chrome.kill();
    await chrome.exited;
    link.stop();
    if (root) root.stop();
    else server.stop();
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
  for (const name of value("--runs", "cold,title").split(",") as ("cold" | "known" | "title" | "root")[]) {
    for (const mbit of value("--mbit", "5,20").split(",").map(Number)) {
      lines.push(...(await run({ name, map, dist, mbit, latency: Number(value("--latency", "100")), cpu: Number(value("--cpu", "1")), title: Number(value("--title", "15")), chrome, out, nowarm: process.argv.includes("--nowarm"), profile: process.argv.includes("--profile") })), "");
    }
  }
  writeFileSync(join(out, "first-wait.txt"), lines.join("\n"));
  process.exit(0);
}
