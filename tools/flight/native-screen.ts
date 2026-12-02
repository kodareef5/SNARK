// Captures the game renderer at the recorded poses, with the course's collision boxes as static buildings.
import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { WORLD_GENERATED_CONTENT } from "../../content/client-generated.ts";
import { serveFile } from "../../server/files.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { YAW_UNITS } from "../../shared/coords.ts";
import { writeMap, type MapData } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";
import type { NativeBuilding } from "../learn/native-course.ts";
import type { NativeClip } from "./native-replay.ts";

/** Skin each measured face with the same three-metre mesh panels used by the movement films. */
export function nativeBuildingPieces(b: NativeBuilding) {
  const centres = (lo: number, hi: number) => {
    const count = Math.ceil((hi - lo) / 3);
    return Array.from({ length: count }, (_, i) => count === 1 ? (lo + hi) / 2 : lo + 1.5 + i * (hi - lo - 3) / (count - 1));
  };
  const xs = centres(b.x - b.halfX, b.x + b.halfX), zs = centres(b.z - b.halfZ, b.z + b.halfZ);
  const pieces = xs.flatMap(x => zs.map(z => ({ id: "core:foundation", x, y: b.top - 0.15, z, yaw: 0 })));
  const levels = b.top < 3 ? [b.top - 1.5] : centres(0, b.top);
  for (const y of levels) {
    for (const sign of [-1, 1]) {
      for (const x of xs) pieces.push({ id: "core:wall", x, y, z: b.z + sign * (b.halfZ - .1), yaw: 0 });
      for (const z of zs) pieces.push({ id: "core:wall", x: b.x + sign * (b.halfX - .1), y, z, yaw: Math.PI / 2 });
    }
  }
  return pieces;
}

const driver = `<body><script type="module">
try {
  const specs = await (await fetch("/clips")).json();
  for (const spec of specs) {
    const panel = document.createElement("iframe");
    panel.src = "/panel";
    await new Promise(ok => { panel.onload = ok; document.body.append(panel); });
    const view = await panel.contentWindow.make(spec, 0);
    const delay = ms => new Promise(ok => setTimeout(ok, ms));
    for (let n = 0; n < 60; n++) {
      view.draw(0, n * 33 + 1000);
      await delay(35);
      if (n >= 14 && !view.scene.assets.residency.flying && !view.scene.assets.residency.waiting && view.scene.characters.faces.idle) break;
    }
    const picture = document.createElement("canvas");
    const ink = picture.getContext("2d");
    const overlayGoal = (screen, goal, radius) => {
      picture.width = screen.width;
      picture.height = screen.height;
      ink.drawImage(screen, 0, 0);
      const pkt = view.scene.packet, m = pkt.viewProj;
      ink.beginPath();
      let prior = false;
      for (let i = 0; i <= 64; i++) {
        const angle = i * Math.PI / 32;
        const x = goal.x + radius * Math.cos(angle) - pkt.camX;
        const y = goal.y + 0.04 - pkt.camY;
        const z = goal.z + radius * Math.sin(angle) - pkt.camZ;
        const w = m[3]*x + m[7]*y + m[11]*z;
        if (w <= .3) { prior = false; continue; }
        const sx = screen.width * (.5 + .5 * (m[0]*x + m[4]*y + m[8]*z) / w);
        const sy = screen.height * (.5 - .5 * (m[1]*x + m[5]*y + m[9]*z) / w);
        if (prior) ink.lineTo(sx, sy); else ink.moveTo(sx, sy);
        prior = true;
      }
      ink.setLineDash([6, 4]);
      ink.lineWidth = 2.5; ink.strokeStyle = "#604922"; ink.stroke();
      ink.lineWidth = 1.4; ink.strokeStyle = "#ffcc6b"; ink.stroke();
    };
    for (const f of spec.takes[0].frames) {
      if (f.tick % 2 && f.tick !== spec.takes[0].frames.at(-1).tick) continue;
      const { screen } = view.draw(f.t, 4000 + f.t * 1000);
      overlayGoal(screen, f.goal || spec.goal, f.radius ?? spec.radius);
      const jpg = await new Promise(ok => picture.toBlob(ok, "image/jpeg", .94));
      const res = await fetch("/frame/" + spec.stage + "/" + spec.seed + "/" + f.tick, { method: "POST", body: jpg });
      if (!res.ok) throw Error("frame capture failed");
    }
    panel.remove();
  }
  await fetch("/done", { method: "POST" });
} catch (error) { await fetch("/error", { method: "POST", body: String(error.stack || error) }); }
</script>`;

type ScreenClip = Pick<NativeClip, "stage" | "seed" | "tickRate" | "goal" | "radius" | "buildings" | "frames"> & { result: { ticks: number } };

export async function nativeScreen(assets: string, clips: ScreenClip[], work: string, world: number | MapData = 2): Promise<void> {
  const chrome = findChrome();
  if (!chrome) throw Error("set CHROME to a Chromium executable");
  const files = readdirSync(join(assets, "assets"));
  const asset = (prefix: string, suffix: string) => {
    const name = files.find(f => f.startsWith(prefix + ".") && f.endsWith(suffix));
    if (!name) throw Error("missing " + prefix + " in " + assets);
    return name;
  };
  const sky = "/assets/" + asset("sky", ".bin");
  const js = await Bun.build({ entrypoints: [resolve(import.meta.dir, "../../client/shell/movement-screen.ts")], target: "browser",
    define: { __WIRE__: "0", __SKY_FILE__: JSON.stringify(sky) } });
  if (!js.success) throw Error(js.logs.join("\n"));
  const content = "/assets/" + asset("content", ".json");
  const defs = await Bun.file(join(assets, content.slice(1))).json();
  const { registry: reg, errors } = compileContent([...defs, ...WORLD_GENERATED_CONTENT]);
  if (!reg) throw Error(errors.join("\n"));
  const gear = [0, ...["hat", "shirt", "gloves", "pants", "boots"].map(id => reg.index.get("core:meridian_" + id)!)];
  const specs = clips.map(c => {
    const frames = c.frames.map(f => ({ ...f, t: f.tick / c.tickRate, yaw: f.yaw * 2 * Math.PI / YAW_UNITS,
      gate: 0, flags: f.grounded ? 1 : 0 }));
    const take = { id: 1, kind: reg.index.get("core:survivor"), look: [], gear, frames };
    return { stage: c.stage, seed: c.seed, yaw: frames[0]!.yaw, goal: c.goal, radius: c.radius, pieces: typeof world === "number" ? c.buildings.flatMap(nativeBuildingPieces) : [], takes: [take], content, sky };
  });
  const map = writeMap(typeof world === "number" ? flatMap(world) : world);
  const expected = new Set(clips.flatMap(c => c.frames.filter(f => !(f.tick % 2) || f.tick === c.result.ticks).map(f => `/frame/${c.stage}/${c.seed}/${f.tick}`)));
  mkdirSync(work, { recursive: true });
  const done = Promise.withResolvers<void>();
  let activity = Date.now();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/") return new Response(driver, { headers: { "content-type": "text/html" } });
    if (path === "/panel") return new Response('<script type=module src="/screen.js"></script>', { headers: { "content-type": "text/html" } });
    if (path === "/screen.js") return new Response(js.outputs[0]!, { headers: { "content-type": "text/javascript" } });
    if (path === "/clips") return Response.json(specs);
    if (path === "/map") return new Response(map);
    if (req.method === "POST") {
      if (path === "/error") done.reject(Error(await req.text()));
      else if (path === "/done") expected.size ? done.reject(Error("missing game frames")) : done.resolve();
      else if (expected.delete(path)) {
        const [, , stage, seed, tick] = path.split("/");
        await Bun.write(join(work, stage + "-" + seed + "-" + tick + ".jpg"), await req.arrayBuffer());
        activity = Date.now();
      } else return new Response(null, { status: 404 });
      return new Response();
    }
    return serveFile(assets, req, path);
  } });
  const browser = Bun.spawn([chrome, "--headless=new", ...CHROME_FLAGS, "--mute-audio", "--enable-unsafe-swiftshader", "--no-first-run",
    "--disable-dev-shm-usage", "--user-data-dir=" + join(work, "chrome"), server.url.href], { stdout: "ignore", stderr: "ignore" });
  const stall = setInterval(() => { if (Date.now() - activity > 120000) done.reject(Error("game capture stalled")); }, 1000);
  try {
    await Promise.race([done.promise, browser.exited.then(code => { throw Error("Chrome exited " + code); })]);
  } finally {
    clearInterval(stall);
    server.stop(true);
    browser.kill();
    await browser.exited;
  }
}
