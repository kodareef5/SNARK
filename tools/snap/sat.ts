// The uplink's eye straight down (client/core/render/sat-eye.ts) over a built city, as a client draws it: the near store
// holds the 7 by 7 chunks under the eye whole, the far city and its blocks draw the rest, with trees, the sea and the
// textures a client fetches. Each of the census's eye views (tools/bench/census.ts SAT_VIEWS) on each tier is drawn by the
// rasterizer into a PNG, or with --gpu by this machine's card through the lit probe's page (tools/probe-lit.ts), shadows
// and all, and timed there. `--eye off` draws each view as the scene did before it had an eye.
//
//   bun tools/snap/sat.ts [--map FILE] [--tiers lowpoly,medium,high,ultra] [--views sat-200,sat-1k] [--size 960x540]
//        [--hour 15] [--out var/uplink-render/NAME] [--gpu] [--eye off]

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { mapHeightfield, parseMap, type MapFile } from "../../shared/world/mapfile.ts";
import { SAT_VIEWS, centreOf, placeOf, type CensusView } from "../bench/census.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck, type Readback } from "../probe-lit/shot.ts";
import { label } from "../snap.ts";
import { gameFiles } from "./files.ts";
import { moved, satScene, settle } from "./sat-scene.ts";
import { encodePng } from "./png.ts";
import { Rasterizer } from "./raster.ts";

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : undefined;
};
const [W, H] = (arg("size") ?? "960x540").split("x").map(Number) as [number, number];
const TIERS = (arg("tiers") ?? "lowpoly,medium,high,ultra").split(",");
const VIEWS = SAT_VIEWS.filter((v) => !arg("views") || arg("views")!.split(",").includes(v.name));
const MAP = resolve(arg("map") ?? "var/maps/miami.snmap");
const OUT = resolve(arg("out") ?? "var/uplink-render/sat");
const HOUR = Number(arg("hour") ?? 15);
const EYE = arg("eye") !== "off";
const load = (): string => loadavg().map((n) => n.toFixed(1)).join(" ");

/** The camera of `view` over `map`, `aspect` wide. */
function satCamera(map: MapFile, hf: ReturnType<typeof mapHeightfield>, view: CensusView, aspect: number): Camera {
  const cam = new Camera();
  [cam.x, cam.y, cam.z] = placeOf(centreOf(map), hf, view);
  [cam.yaw, cam.pitch, cam.aspect] = [view.yaw, view.pitch, aspect];
  [cam.fovY, cam.zoom] = [view.fovY ?? cam.fovY, view.zoom ?? 1];
  return cam;
}

const map = parseMap(new Uint8Array(readFileSync(MAP)), true, true);
const files = await gameFiles(undefined, undefined, [], map.content?.landmarks);
const name = map.id.replace(/^.*:/, "");
mkdirSync(OUT, { recursive: true });
const lines: string[] = [];
const say = (line: string): void => void (console.log(line), lines.push(line));
say(`${map.id} from ${MAP}, ${W}x${H}, ${HOUR}:00, eye ${EYE ? "on" : "off"}; load ${load()}`);

/** A view on a tier as the frame it settled on: its draws and triangles. */
const counts = (p: FramePacket): string => `${p.drawCount} draws, ${(p.triangles / 1e6).toFixed(2)} M triangles, ${p.cascadeCount} cascades, ${p.casterCount} casters, split ${p.split.toFixed(0)}`;

if (!args.includes("--gpu")) {
  for (const view of VIEWS) {
    for (const tier of TIERS) {
      const t0 = performance.now();
      const [x, , z] = placeOf(centreOf(map), mapHeightfield(map), view);
      const { scene, hf, port } = satScene(map, files, x, z);
      [scene.assets.tier, scene.viewHeight, scene.hour] = [tierOf(tier), H, HOUR];
      if (EYE) scene.eye = view.eye === true;
      const cam = satCamera(map, hf, view, W / H);
      const raster = new Rasterizer(W, H, parsePack(files.files[0]!), hf, files.manifest);
      const p = settle(scene, cam, port, (q, last) => {
        if (!last) q.drawCount = q.tileCount = 0;
        raster.render(q);
      });
      const pixels = raster.color.slice();
      label(pixels, W, `${name} ${view.name} ${tier}`, 8, 8);
      const file = join(OUT, `${name}-${view.name}-${tier}.png`);
      writeFileSync(file, encodePng(W, H, pixels));
      say(`${view.name} ${tier}: ${counts(p)}; ${((performance.now() - t0) / 1000).toFixed(1)} s, ${file}`);
    }
  }
} else {
  /** A check a view on a tier: its frames made when the page asks, its picture and time read back. */
  const check = (view: CensusView, tier: string): LitCheck => {
    const pic = { key: `${name}-${view.name}-${tier}`, frame: -1, file: join(OUT, `${name}-${view.name}-${tier}-gpu.png`), what: "" };
    return {
      name: pic.key,
      shots() {
        const [x, , z] = placeOf(centreOf(map), mapHeightfield(map), view);
        const { scene, hf, port } = satScene(map, files, x, z);
        [scene.assets.tier, scene.viewHeight, scene.hour] = [tierOf(tier), H, HOUR];
        if (EYE) scene.eye = view.eye === true;
        const cam = satCamera(map, hf, view, W / H);
        const shot = new Shot(pic.key, W, H, hf, files.files[0]!.slice());
        shot.manifest = files.manifest;
        shot.shadows = true;
        shot.repeats = 11;
        shot.together = 30;
        settle(scene, cam, port, (q, last) => {
          if (last) {
            [pic.frame, pic.what] = [shot.frames.length, `${view.name} ${tier}: ${counts(q)}`];
            shot.add(q, true);
          } else if (moved(q) > 0) shot.add(q, false);
        });
        console.log(`  ${pic.key}: ${shot.frames.length} frames, ${(process.memoryUsage().rss / 1e9).toFixed(1)} GB`);
        return [shot];
      },
      judge(back: Readback) {
        const got = back.pixels(pic.key, pic.frame);
        const px = got ? new Uint8ClampedArray(got.buffer, got.byteOffset, got.byteLength) : null;
        if (px) {
          for (let i = 3; i < px.length; i += 4) px[i] = 255;
          label(px, W, `${pic.key} gpu`, 8, 8);
          writeFileSync(pic.file, encodePng(W, H, px));
        }
        const r = back.rounds(`${pic.key}/${pic.frame}`);
        const ms = (r?.ms ?? []).filter(Number.isFinite).sort((a, b) => a - b);
        const line = `${pic.what}; GPU ${ms.length ? `${ms[Math.floor(ms.length / 2)]!.toFixed(3)} ms, least ${ms[0]!.toFixed(3)}${r?.card ? "" : " (wall)"}` : "untimed"}; load ${load()}; ${back.device.renderer}; ${px ? pic.file : "no picture"}`;
        lines.push(line);
        return { ok: px !== null, lines: [line] };
      },
    };
  };
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome");
  const ok = await litProbe(chrome, TIERS.flatMap((tier) => VIEWS.map((view) => check(view, tier))));
  console.log(ok ? "done" : "FAILED");
}
writeFileSync(join(OUT, `${name}-${args.includes("--gpu") ? "gpu" : "raster"}.txt`), lines.join("\n") + "\n");
process.exit(0);
