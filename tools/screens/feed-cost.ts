// SNARK_GPU=mesa taskset -c 4-7 bun tools/screens/feed-cost.ts --map var/maps/miami.snmap --dist client/dist
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { mapRoutes } from "../../server/main.ts";
import { serveFile } from "../../server/files.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";

const { values } = parseArgs({
  options: {
    map: { type: "string", default: "var/maps/miami.snmap" },
    dist: { type: "string", default: "client/dist" },
    out: { type: "string", default: ".cache/tv" },
    tier: { type: "string", default: "medium" },
    frames: { type: "string", default: "360" },
    page: { type: "boolean", default: false },
    gate: { type: "boolean", default: false },
  },
});
if (!["medium", "high"].includes(values.tier) || !/^[1-9]\d*$/.test(values.frames))
  throw Error("Choose --tier medium or high and a positive --frames count");
const chrome = findChrome();
if (!chrome) throw Error("Chrome was not found");
const out = resolve(values.out),
  dist = resolve(values.dist);
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(out, "feed-profile-"));
const map = mapRoutes(resolve(values.map), "feed-cost");
const media = (await Bun.file(join(dist, "entry-media.json")).json()) as { sky: string; content: string };
const build = await Bun.build({
  target: "browser",
  format: "esm",
  minify: true,
  entrypoints: [join(import.meta.dir, "feed-probe.js"), join(import.meta.dir, "feed-probe-worker.js")],
  define: { __DEV__: "false", __SKY_FILE__: JSON.stringify(media.sky), __CONTENT_FILE__: JSON.stringify(media.content) },
});
if (!build.success) throw new Error(build.logs.join("\n"));
const script = build.outputs.find((o) => o.path.endsWith("/feed-probe.js"))!;
const workerScript = build.outputs.find((o) => o.path.endsWith("/feed-probe-worker.js"))!;
const workerRows: number[][] = [];
const tag = `feed-${values.page ? "page" : "worker"}-${values.tier}`;
let done!: (ok: boolean) => void;
const result = new Promise<boolean>((resolve) => {
  done = resolve;
});
// Linux DRM counts memory by client. Several descriptors can name the same client.
function gpuMemory(): number | null {
  if (process.platform !== "linux") return null;
  const clients = new Map<string, number>();
  for (const proc of readdirSync("/proc")) {
    if (!/^\d+$/.test(proc)) continue;
    try {
      const args = readFileSync("/proc/" + proc + "/cmdline", "utf8");
      if (!args.includes("--user-data-dir=" + profile) || !args.includes("--type=gpu-process")) continue;
      for (const fd of readdirSync("/proc/" + proc + "/fdinfo")) {
        const info = readFileSync("/proc/" + proc + "/fdinfo/" + fd, "utf8");
        const id = info.match(/^drm-client-id:\s*(\S+)/m)?.[1];
        if (id && !clients.has(id)) {
          const sizes = [...info.matchAll(/^drm-resident-[^:]+:\s*(\d+) KiB/gm)];
          if (sizes.length)
            clients.set(
              id,
              sizes.reduce((sum, m) => sum + Number(m[1]) * 1024, 0),
            );
        }
      }
    } catch {}
  }
  return clients.size ? [...clients.values()].reduce((a, b) => a + b, 0) / 1048576 : null;
}
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/")
      return new Response('<canvas width="800" height="450"></canvas><script type="module" src="/probe.js"></script>', {
        headers: { "content-type": "text/html" },
      });
    if (path === "/probe.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
    if (path === "/feed-worker.js") return new Response(workerScript, { headers: { "content-type": "text/javascript" } });
    if (path === "/worker-metrics") {
      if (req.method === "POST") {
        workerRows.push((await req.json()) as number[]);
        return new Response();
      }
      return Response.json(workerRows);
    }
    if (path === "/gpu-memory") return Response.json(gpuMemory());
    if (path === "/picture" && req.method === "POST") {
      await Bun.write(join(out, tag + ".png"), await req.arrayBuffer());
      return new Response();
    }
    if (path === "/progress" || path === "/result" || path === "/error") {
      const text = await req.text();
      if (path === "/result") {
        const report = JSON.parse(text);
        console.log(JSON.stringify(report, null, 2));
        if (values.gate && Object.values(report.gates).some((value) => value !== "go")) process.exitCode = 1;
        writeFileSync(join(out, tag + ".json"), text + "\n");
      } else console.log(text);
      if (path !== "/progress") done(path === "/result");
      return new Response();
    }
    return (await map(path, req)) ?? serveFile(dist, req, path);
  },
});
const query = new URLSearchParams({ tier: values.tier, frames: values.frames, page: values.page ? "1" : "0" });
const browser = Bun.spawn(
  [
    chrome,
    "--headless=new",
    ...CHROME_FLAGS,
    "--enable-gpu",
    "--ignore-gpu-blocklist",
    "--enable-privileged-webgl-extensions",
    "--no-first-run",
    "--disable-extensions",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--window-size=800,450",
    "--user-data-dir=" + profile,
    `http://127.0.0.1:${server.port}/?${query}`,
  ],
  { stdout: "ignore", stderr: Bun.env.FEED_LOG ? "inherit" : "ignore" },
);
const stop = () => browser.kill();
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
const timeout = setTimeout(() => {
  console.error("Feed benchmark timed out");
  done(false);
}, 600_000);
try {
  if (!(await Promise.race([result, browser.exited.then(() => false)]))) process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  stop();
  await browser.exited;
  await server.stop(true);
  map.close();
  rmSync(profile, { recursive: true, force: true });
}
