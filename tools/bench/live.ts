// Times frames on a world that is already running, in a real Chrome window on this machine's display.
//
//   bun tools/bench/live.ts <world url> --at x,y,z --look yaw,pitch [--hour 15] [--canvas 1800x962@2] [--tier high]
//       [--runs 1] [--out file.json] [--shots folder] [--calls] [--eval file.js] [--no-sync] [--headless] <row> [<row> ...]
//
// A row is `name` or `name:key=value&key=value`: the page parameters added for that run (`off=clouds`, `level=20`).
// The parameters come after the row's last colon, so a name may hold colons.
// Each run opens the world's bench page (`?bench=1&sync=1&still=1`), puts the survivor at `--at` as a ghost looking
// `--look`, waits for the bench to settle and measure, and prints the frame time on the page's clock. `sync=1` makes
// each frame wait for the GPU, so the time is the frame's whole cost, not the display's pace.
//
// With `--calls`, each row also prints what a frame asks of the GPU: its WebGL calls by name, counted over 30 frames,
// and the bytes of buffers it hands over. The GPU process works through every one of them.
// With `--eval`, the file's text is run on the page after each row is measured, as the body of an async function, and
// what it returns is printed: a way to try one thing on a loaded world with the GPU as busy as the row leaves it.
//
// The world must be a `--dev` one (cheats without a password, and it takes the bench's result). The survivor is
// `--name` (perfbench). Chrome's profile is kept under the machine's cache, so the same survivor is used every time:
// a survivor's name belongs to the browser that made it.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PASS_FAR } from "../../client/core/passes.ts";
import { findChrome } from "../chrome.ts";
import { devtools } from "../map/trip.ts";

interface Result {
  frames: number;
  settledMs: number;
  waited: { gaveUp: boolean };
  frameMs: { median: number; p95: number; p99: number; worst: number };
  buildAndSubmitMs: { median: number };
  /** With `sync=1`: the frame from its first GL call until the GPU has finished it, on the page's clock. */
  gpuMs: { frame?: { median: number; p95: number } } | null;
  turn: { triangles: number; draws: number; castTriangles: number; castDraws: number };
  canvas: [number, number];
  renderer: string;
  tier: string;
  share: number;
}

const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : args.splice(at, 2)[1]!;
};
const at = flag("at", "").split(",").map(Number), look = flag("look", "0,0").split(",").map(Number);
const hour = flag("hour", "15"), tier = flag("tier", "high"), runs = Number(flag("runs", "1")), out = flag("out", ""), name = flag("name", "perfbench"), shots = flag("shots", "");
if (shots) mkdirSync(shots, { recursive: true });
const canvas = /^(\d+)x(\d+)@([\d.]+)$/.exec(flag("canvas", "1800x962@2"));
const evalFile = flag("eval", "");
// Without `sync=1` frames queue on the GPU as they do in play, and "frame" is not measured.
const paced = args.includes("--no-sync");
if (paced) args.splice(args.indexOf("--no-sync"), 1);
const calls = args.includes("--calls");
if (calls) args.splice(args.indexOf("--calls"), 1);
const headless = args.includes("--headless");
if (headless) args.splice(args.indexOf("--headless"), 1);
const [url, ...rows] = args;
if (!url || at.length !== 3 || at.some(Number.isNaN) || !canvas || rows.length === 0) {
  console.error("usage: bun tools/bench/live.ts <world url> --at x,y,z --look yaw,pitch [--hour h] [--canvas WxH@S] [--tier t] [--runs n] [--out file] <row>...");
  process.exit(2);
}

const chrome = findChrome();
if (!chrome) throw new Error("Set CHROME to an installed Chrome.");
const profile = join(process.env.SNARK_CACHE || join(homedir(), ".cache/snark"), "live-bench-profile");
mkdirSync(profile, { recursive: true });
// A kept profile still holds the last run's port file, which would be read before Chrome writes this run's.
rmSync(join(profile, "DevToolsActivePort"), { force: true });
// A real window unless `--headless`, which keeps it off the screen of whoever uses the machine. The window only has to
// stay in front; the page's size is set below. Frames are not held to the display's rate, or every time would be a whole
// number of its intervals.
const browser = Bun.spawn([chrome, ...(headless ? ["--headless=new", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])] : []), "--no-first-run", "--no-default-browser-check", "--mute-audio", "--disable-gpu-vsync", "--disable-frame-rate-limit", "--window-size=1500,900", "--window-position=40,40", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });
const done: { row: string; run: number; result: Result }[] = [];
try {
  const tab = await devtools(profile);
  await tab.send("Page.enable");
  await tab.send("Runtime.enable");
  // The bench survivor's identity is made from its name, so it is the same from any browser profile: a profile's own
  // key is lost when Chrome is ended before it writes it down, and the world then denies the name.
  const key = new Bun.CryptoHasher("sha256").update(`snark bench survivor ${name}`).digest("hex").slice(0, 32);
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("snark.key", "${key}"); } catch {}` });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: Number(canvas[1]), height: Number(canvas[2]), deviceScaleFactor: Number(canvas[3]), mobile: false });
  // The bench posts its result to the server. Keep a copy on the page to read from here.
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "{ const f = fetch; globalThis.liveBench = ''; globalThis.fetch = (u, o) => { if (String(u).includes('__bench') && o && typeof o.body === 'string') globalThis.liveBench = o.body; return f(u, o); }; }" });
  const until = async (what: string, read: string, ms: number): Promise<void> => {
    for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(100)) if (await tab.value<boolean>(read).catch(() => false)) return;
    throw new Error(`${what}: timed out after ${ms / 1000} s`);
  };
  // "frame" is the whole frame's cost with the GPU waited for. "shown" is the time between frames on the display, which
  // only moves in steps of the display's interval.
  console.log(`row${" ".repeat(28)}frame    p95  shown   ours  draws  triangles  share  canvas`);
  for (const row of rows) {
    const cut = row.lastIndexOf(":"), named = cut >= 0 && row.slice(cut + 1).includes("=");
    const label = named ? row.slice(0, cut) : row, extra = named ? row.slice(cut + 1) : "";
    for (let run = 0; run < runs; run++) try {
      const query = new URLSearchParams(extra);
      for (const [k, v] of [["bench", "1"], ["sync", "1"], ["still", "1"], ["trip", "1"], ["quick", "1"], ["name", name], ["tier", tier]] as const) if (!query.has(k) && !(paced && k === "sync")) query.set(k, v);
      await tab.send("Page.navigate", { url: `${url.replace(/\/?$/, "/")}?${query}` });
      await tab.send("Page.bringToFront");
      await until("joining", "!!(globalThis.snarkTrip && snarkTrip.app && snarkTrip.app.session && snarkTrip.app.session.state === 'active' && snarkTrip.app.session.ownHandle)", 120_000);
      // Cheats, then the place and the view: one console line at a time, each waited for. Several in one tick do not all take.
      const say = async (line: string, took: string): Promise<void> => {
        for (let k = 0; k < 8; k++) {
          await tab.value(`snarkTrip.app.session.text(${JSON.stringify(line)})`);
          await Bun.sleep(500);
          if (await tab.value<boolean>(`(() => { const s = snarkTrip.app.session, o = s.own; return ${took}; })()`)) return;
        }
        throw new Error(`"${line}" did not take`);
      };
      await say("enablecheats", "s.admin");
      // No harm, or a bench survivor dies of thirst in a long run. The line turns it on or off, so it is said until it is on.
      for (let k = 0; k < 6; k++) {
        const lines = await tab.value<number>("snarkTrip.app.session.log.length");
        await tab.value(`snarkTrip.app.session.text("god")`);
        await Bun.sleep(600);
        const said = await tab.value<string[]>(`snarkTrip.app.session.log.slice(${lines}).map((l) => l.text)`);
        if (said.includes("god on")) break;
        if (k === 5) throw new Error(`"god" did not take: ${said.join(" / ")}`);
      }
      await say("ghost", "o.mode === 3");
      await say(`settime ${hour}`, "true");
      await say(`tp ${at[0]} ${at[1]} ${at[2]}`, `Math.hypot(o.x - ${at[0]}, o.z - ${at[2]}) < 5`);
      await tab.value(`(() => { const c = snarkTrip.app.controls; c.yaw = ${look[0]}; c.pitch = ${look[1]}; return true; })()`);
      await until("measuring", "typeof liveBench === 'string' && liveBench.length > 0", 400_000);
      const result = JSON.parse(await tab.value<string>("liveBench")) as Result;
      const where = await tab.value<number[]>("(() => { const o = snarkTrip.app.session.own, c = snarkTrip.app.controls; return [o.x, o.y, o.z, c.yaw, c.pitch]; })()");
      const off = Math.hypot(where[0]! - at[0]!, where[2]! - at[2]!);
      if (shots && run === 0) await tab.shot(join(shots, `${label.replace(/[^a-z0-9]+/gi, "-")}.png`));
      done.push({ row: label, run, result });
      const f = result.frameMs, t = result.turn, g = result.gpuMs?.frame ?? { median: NaN, p95: NaN };
      console.log(`${label.padEnd(28)} ${g.median.toFixed(2).padStart(7)} ${g.p95.toFixed(2).padStart(6)} ${f.median.toFixed(2).padStart(6)} ${result.buildAndSubmitMs.median.toFixed(2).padStart(6)} ${String(Math.round(t.draws)).padStart(6)} ${String(Math.round(t.triangles)).padStart(10)} ${result.share.toFixed(3).padStart(6)}  ${result.canvas.join("x")}${result.waited.gaveUp ? "  (never settled)" : ""}${off > 5 ? `  (NOT at the place: ${off.toFixed(0)} m off)` : ""}`);
      if (evalFile && run === 0) {
        // What the browser writes to the page's console while the script runs (a WebGL warning is written there), heard
        // on a second socket to the page.
        const said: string[] = [];
        const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
        const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
        const ear = new WebSocket(pages.find((t) => t.type === "page")!.webSocketDebuggerUrl);
        await new Promise((go) => (ear.onopen = go));
        ear.onmessage = (e) => {
          const m = JSON.parse(String(e.data)) as { method?: string; params?: { entry?: { text: string }; args?: { value?: unknown }[] } };
          if (m.method === "Log.entryAdded") said.push(m.params!.entry!.text);
          if (m.method === "Runtime.consoleAPICalled") said.push(m.params!.args!.map((a) => String(a.value)).join(" "));
        };
        ear.send(JSON.stringify({ id: 1, method: "Log.enable" }));
        ear.send(JSON.stringify({ id: 2, method: "Runtime.enable" }));
        await tab.value(`(() => { globalThis.liveEval = null; (async () => { ${readFileSync(evalFile, "utf8")} })().then((v) => (globalThis.liveEval = { v }), (e) => (globalThis.liveEval = { e: String(e && e.stack || e) })); return true; })()`);
        await until("the --eval script", "!!globalThis.liveEval", 120_000);
        console.log(`    --eval: ${JSON.stringify(await tab.value<unknown>("liveEval"), null, 1)}`);
        ear.close();
        // What the script left on the screen.
        if (shots) await tab.shot(join(shots, `${label.replace(/[^a-z0-9]+/gi, "-")}-after-eval.png`));
        for (const line of [...new Set(said)].slice(0, 12)) console.log(`    console: ${line.slice(0, 300)}`);
      }
      if (calls && run === 0) {
        // Every WebGL call counted by name for 30 frames, then the context is as it was.
        await tab.value(`(() => {
          globalThis.liveCalls = null;
          const done = (v) => (globalThis.liveCalls = v);
          const proto = WebGL2RenderingContext.prototype, kept = new Map(), counts = new Map();
          let bufferBytes = 0, frames = 0;
          for (const name of Object.getOwnPropertyNames(proto)) {
            const d = Object.getOwnPropertyDescriptor(proto, name);
            if (!d || typeof d.value !== "function") continue;
            kept.set(name, d.value);
            const real = d.value, sized = name === "bufferSubData" || name === "bufferData";
            proto[name] = function (...a) {
              counts.set(name, (counts.get(name) ?? 0) + 1);
              if (sized) { const v = a[sized && name === "bufferSubData" ? 2 : 1]; if (v && v.byteLength) bufferBytes += a.length > 4 && a[4] ? a[4] * (v.BYTES_PER_ELEMENT ?? 1) : v.byteLength; }
              return real.apply(this, a);
            };
          }
          const tick = () => {
            if (++frames < 30) return requestAnimationFrame(tick);
            for (const [name, real] of kept) proto[name] = real;
            done({ frames, calls: [...counts].sort((x, y) => y[1] - x[1]), bufferBytes });
          };
          requestAnimationFrame(tick);
          return true;
        })()`);
        await until("counting WebGL calls", "!!globalThis.liveCalls", 60_000);
        const counted = await tab.value<{ frames: number; calls: [string, number][]; bufferBytes: number }>("liveCalls");
        const all = counted.calls.reduce((n, c) => n + c[1], 0) / counted.frames;
        console.log(`    a frame: ${all.toFixed(0)} WebGL calls, ${(counted.bufferBytes / counted.frames / 1024).toFixed(0)} KB of buffers. By name:`);
        for (const [what, n] of counted.calls.slice(0, 22)) console.log(`      ${(n / counted.frames).toFixed(1).padStart(8)}  ${what}`);
        // The frame's draws by whose mesh they are (the slot's range says), then its casters: how many, how many start a
        // run of their own (the rest ride in the call before them), their instances and their triangles.
        const tally = await tab.value<Record<string, number[]>>(`(() => {
          const p = snarkTrip.app.scene.packet, out = {};
          const owner = (slot) => (slot < 2 ** 30 ? "pack asset" : slot < 2 ** 30 + 2 ** 29 ? "far tile or made mesh" : slot < 2 ** 31 ? "city blocks" : slot < 3 * 2 ** 30 ? "far city" : slot < 3.5 * 2 ** 30 ? "lake" : "near city mesh");
          const add = (key, joined, instances, indices) => {
            const row = (out[key] ??= [0, 0, 0, 0]);
            row[0]++;
            if (!joined) row[1]++;
            row[2] += instances;
            row[3] += (indices / 3) * instances;
          };
          for (let d = 0; d < p.drawCount; d++) add((p.drawPass[d] === ${"${PASS_FAR}"} ? "far  " : "near ") + owner(p.drawSlot[d]), p.drawJoined[d], p.drawInstances[d], p.drawIndexCount[d]);
          for (let c = 0; c < p.casterCount; c++) add("cast " + owner(p.casterSlot[c]), p.casterJoined[c], p.casterInstances[c], p.casterIndexCount[c]);
          return out;
        })()`.replace("${PASS_FAR}", String(PASS_FAR)));
        console.log("    draws by whose mesh (draws, calls, instances, triangles):");
        for (const [key, row] of Object.entries(tally).sort((x, y) => y[1][1]! - x[1][1]!)) console.log(`      ${key.padEnd(30)} ${String(row[0]).padStart(6)} ${String(row[1]).padStart(6)} ${String(row[2]).padStart(8)} ${String(Math.round(row[3]!)).padStart(10)}`);
      }
    } catch (error) {
      // A row whose page breaks (a bench switch that does not compile) is said and passed over.
      const page = await tab.value<string>("document.body.innerText.slice(-200)").catch(() => "");
      console.log(`${label.padEnd(28)} failed: ${error instanceof Error ? error.message : String(error)}${page ? ` | the page says: ${page.replace(/\s+/g, " ")}` : ""}`);
    }
  }
  if (done[0]) console.log(`\n${done[0].result.renderer}`);
  if (out) writeFileSync(out, JSON.stringify(done, null, 1));
  tab.close();
} finally {
  browser.kill();
  await browser.exited;
}
