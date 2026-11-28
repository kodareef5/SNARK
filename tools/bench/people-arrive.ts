// A first meeting on the game's page: eight survivors in long hair or a ponytail, each with a face of its own, come to 2.5
// to 6 m from the viewer 1.5 s into a bench run (people-crowd.ts Arrival), so their faces, hair and beards are read and
// made for the first time among the measured frames; then the same crowd there from the start, made before the run.
// Each run's worst frame of our own work and of the page's frame interval, and the worst in the two seconds after the
// arrival, against the crowd that was there all along.
//
//   bun tools/bench/people-arrive.ts [--client dir] [--runs 3] [--tier medium] [--looks unique] [--profile] [--nowarm] [--firsts]
//
// --looks dresses the crowd as the people bench does (people-crowd.ts CROWD_LOOKS): gear for clothes and armour, printed
// for garments with a print each.
//
// --profile prints each stretch the page's main thread worked 30 ms or more without a break, and what took it.
// --nowarm runs the page without its warm draws (client/shell/gl.ts warmStep); --firsts lists each program's first
// draw under a state that took the card's process 2 ms or more. Each run says when its first frame began and how long it took.
//
// The card is the one tools/chrome.ts picks: SNARK_GPU=mesa or nvidia. The page is a client built for it into
// var/people-arrive/client, or the one --client names, which must be built from this source.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CROWD_LOOKS, CROWD_VIEWER, crowdView } from "../../client/core/people-crowd.ts";
import { SETTLE_MS } from "../../client/core/bench-run.ts";
import { startServer } from "../../server/main.ts";
import { buildClientApart } from "../build-client.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";
import { devtools, holdAt, holdHour } from "./gpu.ts";

const ROOT = resolve(import.meta.dir, "../..");
const WINDOW = [1920, 1167] as const;
/** When the crowd comes, ms into the run, and the frames after it looked at. */
const ARRIVE = 1500;
const AFTER = 120;

const argv = process.argv.slice(2);
const arg = (name: string, or: string): string => (argv.includes(name) ? argv[argv.indexOf(name) + 1]! : or);
const runs = Number(arg("--runs", "3"));
const tier = arg("--tier", "medium");
const looks = arg("--looks", "unique");
if (!(CROWD_LOOKS as readonly string[]).includes(looks)) throw new Error(`--looks is one of ${CROWD_LOOKS.join(", ")}`);
const profiled = argv.includes("--profile");
const query = (argv.includes("--nowarm") ? "&nowarm" : "") + (argv.includes("--firsts") ? "&firsts" : "");
const given = argv.includes("--client") ? resolve(arg("--client", "")) : null;
const dist = given ?? join(ROOT, "var/people-arrive/client");
if (!given) {
  mkdirSync(dist, { recursive: true });
  await buildClientApart({ stress: false, quick: true, dist });
}
if (!existsSync(join(dist, "index.html"))) throw new Error(`no built client at ${dist}`);
const chrome = findChrome();
if (!chrome) throw new Error("no Chrome: set CHROME");

let got: (report: Record<string, any>) => void = () => {};
const routes = (req: Request, url: URL): Response | Promise<Response> | null => {
  if (url.pathname === "/__look") {
    const v = crowdView("near");
    return Response.json({ look: [v.yaw, v.pitch] });
  }
  return url.pathname === "/__bench" && req.method === "POST" ? req.json().then((r) => (got(r as Record<string, any>), new Response("ok"))) : null;
};
const server = startServer({ port: 0, hostname: "127.0.0.1", clientDir: dist, probeScene: true, routes });
const hf = server.host.world.hf;
const hold = holdAt(server, { name: "people", east: hf.sizeX / 2 - CROWD_VIEWER.x, north: CROWD_VIEWER.z - hf.sizeZ / 2, up: 0 });
const noon = holdHour(server, 12);

let survivors = 0;
/** One run's report, the crowd coming at ARRIVE where `arrive`, else there from the start. */
async function once(arrive: boolean): Promise<Record<string, any> | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const report = new Promise<Record<string, any> | null>((done) => ((got = done), (timer = setTimeout(() => done(null), SETTLE_MS + 120000))));
  // A profile of its own, so Chrome holds no program of a run before (its GPU cache), as on a first visit; as it holds no
  // survivor's key either, each run plays a survivor of its own.
  const profile = mkdtempSync(join(tmpdir(), "snark-arrive-"));
  const browser = Bun.spawn([chrome!, "--headless=new", ...CHROME_FLAGS, "--mute-audio", "--no-first-run", "--no-default-browser-check", "--disable-extensions", `--window-size=${WINDOW.join(",")}`, "--force-device-scale-factor=1", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdout: "ignore", stderr: "ignore" });
  try {
    const page = await devtools(profile);
    if (profiled) {
      await page.send("Profiler.enable");
      await page.send("Profiler.setSamplingInterval", { interval: 250 });
      await page.send("Profiler.start");
    }
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.port}/?bench=1&name=bench${++survivors}&tier=${tier}&still&look=near&people=near&looks=${looks}&close=8${arrive ? `&arrive=${ARRIVE}` : ""}${query}` });
    const r = await report;
    if (profiled) longTasks((await page.send("Profiler.stop")).profile);
    const warm = JSON.parse((await page.send("Runtime.evaluate", { expression: "JSON.stringify(globalThis.snarkWarm?.() ?? null)", returnByValue: true }))?.result?.value ?? "null");
    if (warm && r) r.warm = warm;
    page.close();
    return r;
  } finally {
    clearTimeout(timer);
    browser.kill();
    await browser.exited;
    rmSync(profile, { recursive: true, force: true });
  }
}

const worst = (list: readonly number[]): number => list.reduce((a, b) => Math.max(a, b), 0);

/**
 * With --profile: each stretch of 30 ms or more the page's main thread worked without a break, and the functions that
 * took most of it, from the sampling profiler.
 */
function longTasks(prof: { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[]; samples: number[]; timeDeltas: number[] }): void {
  const name = new Map(prof.nodes.map((n) => [n.id, `${n.callFrame.functionName || "(anonymous)"} ${n.callFrame.url.split("/").at(-1)}:${n.callFrame.lineNumber}`]));
  let t = 0, start = -1, run: string[] = [];
  const flush = (end: number): void => {
    if (start >= 0 && end - start >= 30000) {
      const top = new Map<string, number>();
      for (const n of run) top.set(n, (top.get(n) ?? 0) + 1);
      console.log(`  busy ${((end - start) / 1000).toFixed(1)} ms at ${(start / 1e6).toFixed(2)} s: ${[...top.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, c]) => `${n} ${c}`).join("; ")}`);
    }
    start = -1;
    run = [];
  };
  prof.samples.forEach((id, i) => {
    t += prof.timeDeltas[i]!;
    const n = name.get(id)!;
    if (n.startsWith("(idle)") || n.startsWith("(program)")) flush(t);
    else {
      if (start < 0) start = t;
      run.push(n);
    }
  });
  flush(t);
}
try {
  for (let k = 0; k < runs; k++) for (const arrive of [true, false]) {
    const r = await once(arrive);
    if (!r) {
      console.log(`${arrive ? "arrives" : "there   "}: no report`);
      continue;
    }
    const ours: number[] = r.ourFrames ?? [], gpu: number[] = r.gpuFrames ?? [], from = Math.round((ARRIVE * 60) / 1000);
    const after = ours.slice(from - 2, from + AFTER), gpuAfter = gpu.slice(from - 2, from + AFTER);
    console.log(`${arrive ? "arrives" : "there   "} ${r.renderer}: ours worst ${worst(ours).toFixed(2)} ms, p99 ${r.buildAndSubmitMs?.p99}, median ${r.buildAndSubmitMs?.median}; after ${ARRIVE} ms worst ${worst(after).toFixed(2)} ms; frame interval worst ${r.frameMs?.worst} ms, median ${r.frameMs?.median}; GPU worst ${worst(gpu).toFixed(2)}, after ${worst(gpuAfter).toFixed(2)} ms; posed ${r.turn?.posed}, bones ${r.turn?.bones}`);
    // The first second alone, which the shell's ask for errors every 5 s on a card that never catches up does not reach.
    console.log(`  in the first second after: ours worst ${worst(ours.slice(from - 2, from + 60)).toFixed(2)} ms, GPU worst ${worst(gpu.slice(from - 2, from + 60)).toFixed(2)} ms`);
    console.log(`  frames over 8 ms, by frames after the arrival (ours, GPU): ${ours.map((m, i) => (m > 8 || (gpu[i] ?? 0) > 150 ? `${i - from}: ${m.toFixed(1)}, ${(gpu[i] ?? 0).toFixed(1)}` : "")).filter(Boolean).join("; ")}`);
    const w = r.warm, first = w?.firstFrame as number[] | null;
    if (first) console.log(`  first frame began ${first[0]!.toFixed(0)} ms into the page and took ${(first[1]! - first[0]!).toFixed(1)} ms; ${w.warmDraws} warm draws, the last at ${w.warmedAt.toFixed(0)} ms; GL errors ${w.errors}`);
    const firsts = (w?.firsts ?? []) as { what: string; ms: number; at: number; frame: number }[];
    if (w?.firsts) console.log(`  ${firsts.length} first draws under a state, ${firsts.reduce((a, f) => a + f.ms, 0).toFixed(0)} ms in all`);
    if (w?.firsts) writeFileSync(join(ROOT, `var/people-arrive/firsts-${k}-${arrive ? "arrives" : "there"}.json`), JSON.stringify(firsts, null, 1));
    for (const f of firsts) if (f.ms >= 2) console.log(`  first draw at ${f.at.toFixed(0)} ms, frame ${f.frame}: ${f.ms.toFixed(1)} ms, ${f.what}`);
  }
} finally {
  clearInterval(hold);
  clearInterval(noon);
  server.stop();
}
process.exit(0);
