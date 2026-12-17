import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, copyFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { serveFile } from "../../server/files.ts";
import { DEFAULT_LOADER_SHOT, DEFAULT_TITLE_SHOT } from "../../shared/player-scenes.ts";
import type { TitleShot } from "../../shared/title-scene.ts";
import { findChrome, CHROME_FLAGS } from "../chrome.ts";
import { before } from "../page-script.ts";

/** Bake the native default title and loader frames. The cache lives outside Git. */
export async function titlePoster(dist: string, retake?: { out: string; software: boolean }) {
  const hash = createHash("sha256");
  // The scene's script is its glue and the game's renderer in page.js beside it (tools/page-script.ts).
  for (const file of ["flight.js", ...before(dist, "flight.js"), "title/wynwood-shore.json", "assets/manifest.json", "entry-media.json"]) {
    hash.update(readFileSync(join(dist, file)));
  }
  const title = retake?.out ?? join(dist, "title");
  const cache = join(import.meta.dir, "../../var/title-posters");
  const scenes = [
    { name: "red-tide", shot: DEFAULT_TITLE_SHOT },
    { name: "loader-wynwood", shot: DEFAULT_LOADER_SHOT },
  ];
  const frames = scenes.flatMap((scene) => [false, true].map((portrait) => {
    const name = `${scene.name}${portrait ? "-portrait" : ""}.webp`;
    const { set, camera, subject = "rider" } = scene.shot;
    const view = { set, camera, subject, seconds: 3, width: portrait ? 720 : 1600, height: portrait ? 1280 : 900, quality: 87 };
    const key = hash.copy().update(JSON.stringify(view)).digest("hex");
    return { ...view, name, shot: scene.shot, cached: join(cache, key, "poster.webp") };
  }));
  // Capture identical title and loader cameras together so the switch between them changes no pixels.
  const views = new Map(frames.map((frame) => [frame.cached, frame]));
  const missing = [...views.values()].filter(({ cached }) => retake || !existsSync(cached));
  if (missing.length) {
    try {
      const chrome = findChrome();
      if (!chrome || !existsSync(join(dist, "assets-worker.js"))) throw Error("The scene needs Chrome and a built asset worker.");
      await render(chrome);
    } catch (error) {
      if (retake) throw error;
      console.warn("Using the checked-in Red tide stills.", String(error));
    }
  }
  mkdirSync(title, { recursive: true });
  for (const { name, cached } of frames) {
    const fallback = join(import.meta.dir, "../../client/entry/media", name);
    copyFileSync(existsSync(cached) ? cached : fallback, join(title, name));
  }

  async function render(chrome: string) {
    const { devtools } = await import("../map/trip.ts");
    let preset: TitleShot = DEFAULT_TITLE_SHOT;
    const host = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        return path === "/cluster/title-scene.json" ? Response.json(preset) : serveFile(dist, req, path);
      },
    });
    const profile = mkdtempSync(join(tmpdir(), "snark-title-"));
    let browser: ReturnType<typeof Bun.spawn> | undefined;
    let page: Awaited<ReturnType<typeof devtools>> | undefined;
    try {
      browser = Bun.spawn(
        [
          chrome,
          ...CHROME_FLAGS,
          "--headless=new", "--mute-audio",
          "--remote-debugging-port=0",
          "--user-data-dir=" + profile,
          "--no-first-run",
          "--disable-extensions",
          "--ignore-gpu-blocklist",
          "--enable-unsafe-swiftshader",
          ...(retake?.software ? ["--use-angle=swiftshader"] : []),
          "about:blank",
        ],
        { stdout: "ignore", stderr: "ignore" },
      );
      page = await devtools(profile);
      for (const { name, cached, shot, seconds, width, height, quality } of missing) {
        preset = shot;
        await page.send("Emulation.setDeviceMetricsOverride", {
          width, height,
          mobile: false,
          deviceScaleFactor: 1,
        });
        await page.send("Page.navigate", { url: host.url + `flight.html?set=${shot.set}&still=${seconds}&aspect=${name}` });
        const start = Date.now();
        while (!(await page.value<boolean>(`document.body?.dataset.settled === 'true' && location.search.endsWith(${JSON.stringify(name)})`))) {
          const error = await page.value<string>("document.body?.dataset.error");
          if (error || Date.now() - start > 45000) throw Error(error || "Scene materials did not settle.");
          await Bun.sleep(180);
        }
        const picture = await page.send("Page.captureScreenshot", { format: "webp", quality });
        mkdirSync(dirname(cached), { recursive: true });
        const temporary = `${cached}.${process.pid}`;
        writeFileSync(temporary, Buffer.from(picture.data, "base64"));
        renameSync(temporary, cached);
      }
    } finally {
      page?.close();
      browser?.kill();
      await browser?.exited;
      host.stop(true);
      rmSync(profile, { recursive: true, force: true });
    }
  }
}
