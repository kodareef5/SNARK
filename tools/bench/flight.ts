// Flies a survivor along a route on a running dev world, in a real Chrome window with the debug bar recording, then
// saves the bar's capture: the same records a debug ZIP holds, with no one at the keys. The same route twice gives two
// captures to compare, so a hitch a player feels while flying can be found and checked again after a fix.
//
//   bun tools/bench/flight.ts <world url> --route x,y,z:x,y,z[:...] --out <folder>
//       [--speed 300] [--settle 15] [--hover 10] [--hour 15] [--tier high] [--canvas 1800x962@2] [--name perfbench]
//       [--profile <client dist folder>] [--trace] [--no-pictures] [--run <expression>] [--headless]
//
// With `--profile` the page's main thread is sampled from the first move to the end, kept as flight.cpuprofile (Chrome's
// DevTools opens it), and the time is printed by the source's own files and lines, read through the build's source maps
// in that folder: over the whole flight, and for each stretch of 30 ms or more with no idle time in it.
//
// With `--trace` Chrome's own trace of its GPU process is kept over the same time as flight-trace.json (chrome://tracing
// and Perfetto open it), and each piece of work there that took 15 ms or more is printed: a shader or pipeline compiled
// at its first draw, a large upload, a wait. That is the time the debug bar calls "outside the page's code".
//
// The survivor is put at the route's first point as a ghost, waits `--settle` seconds, is moved along the route at
// `--speed` metres a second (ten moves a second, looking the way it goes), and stays `--hover` seconds at the end. The
// page is the game's own, not a bench page: the governor runs and frames keep the display's pace. `--run` evaluates an
// expression in the page once it has joined, for a before and after on one build (`snarkTrip.app.scene.layOutMs =
// Infinity`). `--headless` draws with no window, for a run while the screen is locked or asleep, which stops a window's
// frames; its frames are the card's, not the display's. A capture reaches
// back three minutes, so keep the whole flight under that. The world must be a `--dev` one.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { findChrome } from "../chrome.ts";
import { devtools } from "../map/trip.ts";
import { SourceNames, summarize, type CpuProfile } from "./profile-names.ts";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : args.splice(at, 2)[1]!;
};
const route = flag("route", "").split(":").map((p) => p.split(",").map(Number));
const out = flag("out", ""), speed = Number(flag("speed", "300")), settle = Number(flag("settle", "15")), hover = Number(flag("hover", "10"));
const hour = flag("hour", "15"), tier = flag("tier", "high"), name = flag("name", "perfbench"), dist = flag("profile", ""), run = flag("run", "");
const traced = args.includes("--trace");
const headless = args.includes("--headless");
if (headless) args.splice(args.indexOf("--headless"), 1);
if (traced) args.splice(args.indexOf("--trace"), 1);
// The bar's own pictures cost frames. Without them a flight shows what is left.
const pictures = !args.includes("--no-pictures");
if (!pictures) args.splice(args.indexOf("--no-pictures"), 1);
const canvas = /^(\d+)x(\d+)@([\d.]+)$/.exec(flag("canvas", "1800x962@2"));
const [url] = args;
if (!url || !out || !canvas || route.length < 2 || route.some((p) => p.length !== 3 || p.some(Number.isNaN))) {
  console.error("usage: bun tools/bench/flight.ts <world url> --route x,y,z:x,y,z[:...] --out <folder> [--speed m/s] [--settle s] [--hover s] [--hour h] [--tier t] [--canvas WxH@S] [--name n]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const chrome = findChrome();
if (!chrome) throw new Error("Set CHROME to an installed Chrome.");
// The bench survivor's own browser profile, kept: a survivor's name belongs to the browser that made it.
const profile = join(process.env.SNARK_CACHE || join(homedir(), ".cache/snark"), "live-bench-profile");
mkdirSync(profile, { recursive: true });
rmSync(join(profile, "DevToolsActivePort"), { force: true });
const browser = Bun.spawn([chrome, ...(headless ? ["--headless=new", "--use-angle=metal"] : []), "--no-first-run", "--no-default-browser-check", "--mute-audio", "--window-size=1500,900", "--window-position=40,40", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });
try {
  const tab = await devtools(profile);
  await tab.send("Page.enable");
  await tab.send("Runtime.enable");
  // The bench survivor's identity is made from its name, so it is the same from any browser profile: a profile's own
  // key is lost when Chrome is ended before it writes it down, and the world then denies the name.
  const key = new Bun.CryptoHasher("sha256").update(`snark bench survivor ${name}`).digest("hex").slice(0, 32);
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("snark.key", "${key}"); } catch {}` });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: Number(canvas[1]), height: Number(canvas[2]), deviceScaleFactor: Number(canvas[3]), mobile: false });
  const until = async (what: string, read: string, ms: number): Promise<void> => {
    for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(100)) if (await tab.value<boolean>(read).catch(() => false)) return;
    throw new Error(`${what}: timed out after ${ms / 1000} s`);
  };
  const query = new URLSearchParams({ trip: "1", quick: "1", name, tier });
  await tab.send("Page.navigate", { url: `${url.replace(/\/?$/, "/")}?${query}` });
  await tab.send("Page.bringToFront");
  await until("joining", "!!(globalThis.snarkTrip && snarkTrip.app && snarkTrip.app.session && snarkTrip.app.session.state === 'active' && snarkTrip.app.session.ownHandle)", 120_000);
  const say = async (line: string, took: string): Promise<void> => {
    for (let k = 0; k < 8; k++) {
      await tab.value(`snarkTrip.app.session.text(${JSON.stringify(line)})`);
      await Bun.sleep(500);
      if (await tab.value<boolean>(`(() => { const s = snarkTrip.app.session, o = s.own; return ${took}; })()`)) return;
    }
    throw new Error(`"${line}" did not take`);
  };
  await say("enablecheats", "s.admin");
  for (let k = 0; k < 6; k++) {
    const lines = await tab.value<number>("snarkTrip.app.session.log.length");
    await tab.value(`snarkTrip.app.session.text("god")`);
    await Bun.sleep(600);
    const said = await tab.value<string[]>(`snarkTrip.app.session.log.slice(${lines}).map((l) => l.text)`);
    if (said.includes("god on")) break;
    if (k === 5) throw new Error(`"god" did not take: ${said.join(" / ")}`);
  }
  if (run) await tab.value(`(() => { ${run}; return true; })()`);
  await say("ghost", "o.mode === 3");
  await say(`settime ${hour}`, "true");
  const [x0, y0, z0] = route[0]!;
  await say(`tp ${x0} ${y0} ${z0}`, `Math.hypot(o.x - ${x0}, o.z - ${z0}) < 5`);
  const look = async (yaw: number): Promise<void> => void (await tab.value(`(() => { const c = snarkTrip.app.controls; c.yaw = ${yaw}; c.pitch = -0.15; return true; })()`));
  await look(Math.atan2(route[1]![0]! - x0!, route[1]![2]! - z0!));
  // The bar records from when it comes on, and the page hands it its download, which is kept here in its place.
  await tab.value("(() => { snarkTrip.app.ui.settings.debug = true; return true; })()");
  await until("the debug bar", "!!(snarkTrip.app.ui.debug && snarkTrip.app.ui.debug.port)", 30_000);
  await tab.value("(() => { snarkTrip.app.ui.debug.port.download = async (name, fields) => { globalThis.flightCapture = fields; }; return true; })()");
  if (!pictures) await tab.value("(() => { snarkTrip.app.ui.debug.shots.paused = true; return true; })()");
  // Each frame that hands the GPU a quarter megabyte or more: when, mesh bytes and the largest mesh's slot, instance
  // buffer bytes, texture bytes. A slot says whose mesh it is (render/*.ts *_SLOTS).
  await tab.value(`(() => {
    globalThis.flightBig = [];
    const look = () => {
      const p = snarkTrip.app.scene && snarkTrip.app.scene.packet;
      if (p) {
        let mesh = 0, most = 0, slot = 0, buffers = 0, textures = 0;
        for (const u of p.assetUploads) { mesh += u.data.length; if (u.data.length > most) { most = u.data.length; slot = u.slot; } }
        for (const u of p.uploads) buffers += u.bytes === undefined ? u.data.length : u.bytes;
        for (const u of p.texUploads) textures += u.data.length;
        if (mesh + buffers + textures >= 262144) flightBig.push([Math.round(performance.now()), mesh, most, slot, buffers, textures]);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    return true;
  })()`);
  console.log(`settling ${settle} s at ${route[0]!.join(", ")}`);
  await Bun.sleep(settle * 1000);
  // The trace is the browser's, asked for on its own socket: a page's socket has no Tracing.
  interface TraceEvent { name: string; cat: string; ph: string; ts: number; dur?: number; pid: number; tid: number; args?: Record<string, unknown> }
  const trace: TraceEvent[] = [];
  let traceDone: (() => void) | null = null, traceSocket: WebSocket | null = null, traceId = 0;
  if (traced) {
    const port = Number((await Bun.file(join(profile, "DevToolsActivePort")).text()).split("\n")[0]);
    const version = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
    const ws = (traceSocket = new WebSocket(version.webSocketDebuggerUrl));
    await new Promise((go) => (ws.onopen = go));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { method?: string; params?: { value?: TraceEvent[] } };
      if (m.method === "Tracing.dataCollected") for (const event of m.params?.value ?? []) trace.push(event);
      if (m.method === "Tracing.tracingComplete") traceDone?.();
    };
    ws.send(JSON.stringify({ id: ++traceId, method: "Tracing.start", params: { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: ["gpu", "gpu.angle", "viz", "toplevel", "disabled-by-default-gpu.service", "disabled-by-default-gpu.decoder"] } } }));
    await Bun.sleep(500);
  }
  if (dist) {
    await tab.send("Profiler.enable");
    await tab.send("Profiler.setSamplingInterval", { interval: 200 });
    await tab.send("Profiler.start");
  }
  const began = Date.now();
  for (let leg = 1; leg < route.length; leg++) {
    const [ax, ay, az] = route[leg - 1]!, [bx, by, bz] = route[leg]!;
    const metres = Math.hypot(bx! - ax!, by! - ay!, bz! - az!), steps = Math.max(1, Math.round(metres / speed / 0.1));
    await look(Math.atan2(bx! - ax!, bz! - az!));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps, at = Date.now();
      await tab.value(`snarkTrip.app.session.text("tp ${(ax! + (bx! - ax!) * t).toFixed(1)} ${(ay! + (by! - ay!) * t).toFixed(1)} ${(az! + (bz! - az!) * t).toFixed(1)}")`);
      await Bun.sleep(Math.max(0, 100 - (Date.now() - at)));
    }
  }
  console.log(`flew ${((Date.now() - began) / 1000).toFixed(1)} s, hovering ${hover} s at ${route.at(-1)!.join(", ")}`);
  await Bun.sleep(hover * 1000);
  const cpu = dist ? ((await tab.send("Profiler.stop")).profile as CpuProfile) : null;
  if (traceSocket) {
    const done = new Promise<void>((go) => (traceDone = go));
    traceSocket.send(JSON.stringify({ id: ++traceId, method: "Tracing.end" }));
    await Promise.race([done, Bun.sleep(60_000)]);
    traceSocket.close();
  }
  await tab.value(`(() => { snarkTrip.app.ui.debug.save("flight", true); return true; })()`);
  // The save waits for its full picture, which waits for the GPU's queue, and then packs every record.
  await until("the capture", "Array.isArray(globalThis.flightCapture)", 120_000).catch(async (err: unknown) => {
    throw new Error(`${err instanceof Error ? err.message : String(err)}; the bar says: ${await tab.value<string>("String(snarkTrip.app.ui.debug.saved)").catch(() => "")}`);
  });
  const fields = await tab.value<[string, string][]>("globalThis.flightCapture");
  for (const [key, text] of fields) writeFileSync(join(out, `${key}.json`), text);

  // What a reader wants first: the frames, the governor, and the long frames by what took the time.
  const perf = JSON.parse(fields.find(([k]) => k === "perf")![1]) as { summary: Record<string, number> };
  const report = JSON.parse(fields.find(([k]) => k === "report")![1]) as { ms: number; governor?: { level: number; steps: { at: number; level: number; name: string; why: string }[] } };
  const events = (JSON.parse(fields.find(([k]) => k === "events")![1]) as { events: { at: number; end: number; kind: string; size: number; count: number; cause: string; causes?: { slot: string; count: number; ms: number; frame: number }[] }[] }).events;
  const s = perf.summary;
  console.log(`\ncapture of ${(report.ms / 1000).toFixed(0)} s in ${out}`);
  console.log(`frames ${s.frames}: middle ${s.middle} ms, 95th ${s.p95}, 99th ${s.p99}, worst ${s.worst}; over 33 ms ${(s.over33! * 100).toFixed(2)}%, over 50 ms ${(s.over50! * 100).toFixed(2)}%; long tasks ${s.longTasks}`);
  console.log(`governor ends at level ${report.governor?.level ?? "?"}; steps: ${(report.governor?.steps ?? []).map((g) => `${(g.at / 1000).toFixed(0)}s->${g.level}`).join(" ") || "none"}`);
  const byCause = new Map<string, { frames: number; worst: number }>();
  for (const e of events) {
    if (e.kind !== "long frame" && e.kind !== "hitch" && e.kind !== "stall") continue;
    for (const c of e.causes ?? [{ slot: e.cause.replace(/ [\d.]+ ms.*$/, ""), count: e.count, ms: e.size, frame: e.size }]) {
      const row = byCause.get(c.slot) ?? byCause.set(c.slot, { frames: 0, worst: 0 }).get(c.slot)!;
      row.frames += c.count;
      row.worst = Math.max(row.worst, c.frame);
    }
  }
  console.log("late frames by what took the time (frames, worst frame ms):");
  for (const [slot, row] of [...byCause].sort((a, b) => b[1].worst - a[1].worst)) console.log(`  ${slot.padEnd(52)} ${String(row.frames).padStart(5)} ${row.worst.toFixed(1).padStart(7)}`);
  const big = await tab.value<number[][]>("globalThis.flightBig");
  writeFileSync(join(out, "uploads.json"), JSON.stringify(big));
  const owner = (slot: number): string => (slot < 2 ** 30 ? "pack asset" : slot < 2 ** 30 + 2 ** 29 ? "far tile or made mesh" : slot < 2 ** 31 ? "city blocks" : slot < 3 * 2 ** 30 ? "far city" : slot < 3.5 * 2 ** 30 ? "lake" : "near city mesh");
  console.log(`\nframes that handed the GPU 256 KB or more: ${big.length}. The largest (KB of meshes, largest mesh and whose, KB of instance buffers, KB of textures):`);
  for (const [at, mesh, most, slot, buffers, textures] of [...big].sort((a, b) => b[1]! + b[4]! + b[5]! - (a[1]! + a[4]! + a[5]!)).slice(0, 12)) {
    console.log(`  at ${(at! / 1000).toFixed(1)} s: meshes ${Math.round(mesh! / 1024)} (largest ${Math.round(most! / 1024)}, ${owner(slot!)}), buffers ${Math.round(buffers! / 1024)}, textures ${Math.round(textures! / 1024)}`);
  }
  if (traced) {
    writeFileSync(join(out, "flight-trace.json"), JSON.stringify({ traceEvents: trace }));
    // The GPU process is the one whose thread is named for the GPU main thread.
    const names = trace.filter((e) => e.ph === "M" && (e.name === "process_name" || e.name === "thread_name"));
    const gpu = names.find((e) => e.name === "process_name" && String(e.args?.name).toLowerCase().includes("gpu"))?.pid;
    const thread = new Map(names.filter((e) => e.name === "thread_name").map((e) => [`${e.pid}:${e.tid}`, String(e.args?.name)]));
    const long = trace.filter((e) => e.ph === "X" && e.pid === gpu && (e.dur ?? 0) >= 15_000).sort((a, b) => b.dur! - a.dur!);
    console.log(`\nGPU process: ${trace.length} trace events, ${long.length} pieces of work of 15 ms or more. By name (count, total ms, worst ms):`);
    const by = new Map<string, { n: number; ms: number; worst: number }>();
    for (const e of long) {
      const key = `${e.name} [${thread.get(`${e.pid}:${e.tid}`) ?? e.tid}]`, row = by.get(key) ?? by.set(key, { n: 0, ms: 0, worst: 0 }).get(key)!;
      row.n++;
      row.ms += e.dur! / 1000;
      row.worst = Math.max(row.worst, e.dur! / 1000);
    }
    for (const [key, row] of [...by].sort((a, b) => b[1].ms - a[1].ms).slice(0, 25)) console.log(`  ${String(row.n).padStart(4)} ${row.ms.toFixed(0).padStart(7)} ${row.worst.toFixed(0).padStart(6)}  ${key}`);
  }
  if (cpu) {
    writeFileSync(join(out, "flight.cpuprofile"), JSON.stringify(cpu));
    const sum = summarize(cpu, new SourceNames(dist));
    console.log(`\nmain thread: ${(sum.busy / 1000).toFixed(1)} s busy of ${(sum.total / 1000).toFixed(1)} s. Self time by function, ms:`);
    for (const [where, ms] of sum.whole.slice(0, 30)) console.log(`  ${ms.toFixed(0).padStart(6)}  ${where}`);
    console.log(`\nstretches of 30 ms or more without idle time: ${sum.stretches.length}. The longest:`);
    for (const st of [...sum.stretches].sort((a, b) => b.ms - a.ms).slice(0, 14)) {
      console.log(`  at ${(st.at / 1000).toFixed(1)} s, ${st.ms.toFixed(0)} ms:`);
      for (const [where, ms] of st.top) console.log(`    ${ms.toFixed(0).padStart(5)}  ${where}`);
    }
  }
  tab.close();
} finally {
  browser.kill();
  await browser.exited;
}
