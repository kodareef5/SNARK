// bun tools/title/retake.ts [--dist client/dist] [--out client/entry/media] [--software]
// bun tools/title/retake.ts --regions --world http://localhost:8799/miami/
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findChrome, CHROME_FLAGS } from "../chrome.ts";
import { devtools } from "../map/trip.ts";
import { spawnPhotoName } from "./maps.ts";
import { titlePoster } from "./poster.ts";

const arg = (k: string, f: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1]! : f);
const out = resolve(arg("--out", join(import.meta.dir, "../../client/entry/media")));
const software = process.argv.includes("--software");
if (process.argv.includes("--regions")) await retakeRegions(new URL(arg("--world", "http://localhost:8799/miami/")));
else await titlePoster(resolve(arg("--dist", "client/dist")), { out, software });

async function retakeRegions(base: URL) {
  const temp = mkdtempSync(join(tmpdir(), "snark-title-")),
    profile = join(temp, "chrome");
  mkdirSync(profile);
  mkdirSync(out, { recursive: true });
  const chrome = findChrome();
  if (!chrome) throw Error("Chrome is required for native shots.");
  const browser = Bun.spawn(
    [
      chrome,
      "--headless=new", "--mute-audio",
      ...CHROME_FLAGS,
      "--no-first-run",
      "--disable-extensions",
      "--ignore-gpu-blocklist",
      ...(software
        ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        : process.platform === "linux" && process.env.DISPLAY
          ? ["--ozone-platform=x11", "--use-gl=angle", "--use-angle=gl", "--enable-gpu"]
          : []),
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "about:blank",
    ],
    { stderr: Bun.file(join(temp, "chrome.log")), stdout: "ignore" },
  );
  let page: Awaited<ReturnType<typeof devtools>> | undefined;
  function encode(args: string[]) {
    const r = Bun.spawnSync(["ffmpeg", "-nostdin", "-y", "-loglevel", "error", ...args]);
    if (r.exitCode !== 0) throw Error(r.stderr.toString());
  }
  try {
    page = await devtools(profile);
    const metrics = async (width: number, height: number) =>
      page!.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: false, deviceScaleFactor: 1 });
    await metrics(512, 288);
    await page.send("Page.navigate", { url: new URL("flight.html?retake", base).href });
    async function pose(region: number) {
      const expr = `window.snarkShot?.(18, "region", ${region})`,
        deadline = Date.now() + 180000;
      let stable = 0,
        last;
      while (Date.now() < deadline) {
        last = await page!.value<{ map: string; ready: boolean; pending: number; frames: number; city: number } | null>(expr);
        if (last?.ready && last.pending === 0) {
          if (++stable >= 6) return;
        } else stable = 0;
        const error = await page!.value<string>("document.body.dataset.error");
        if (error) throw Error(error);
        await Bun.sleep(220);
      }
      throw Error("Scene did not settle: " + JSON.stringify(last));
    }
    const info = (await (await fetch(new URL("entry-world.json", base))).json()) as { mapId: string; spawns: { name: string }[] };
    const city = info.mapId.replace(/^core:/, "");
    if (!/^[a-z0-9-]+$/.test(city)) throw Error("Unsupported map id");
    const folder = join(out, "atlas", city);
    mkdirSync(folder, { recursive: true });
    for (const [i, point] of info.spawns.entries()) {
      await pose(i);
      const png = join(temp, "region.png");
      await page.shot(png);
      encode(["-i", png, "-frames:v", "1", "-quality", "86", join(folder, spawnPhotoName(point.name) + ".webp")]);
      console.log("Retook " + point.name);
    }
  } finally {
    page?.close();
    browser.kill();
    await browser.exited;
    rmSync(temp, { recursive: true, force: true });
  }
}
