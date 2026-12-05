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
import { FarStore } from "../../client/core/farcells.ts";
import { HeldTops } from "../../client/core/render/blocks.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { NodeChanges } from "../../client/core/render/farnodes.ts";
import { movingOf } from "../../client/core/render/motion.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { Scene } from "../../client/core/render/scene.ts";
import "../../client/core/render/city-late.ts";
import "../../client/core/render/orb-late.ts";
import "../../client/core/render/planted-late.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { compileContent, withContent } from "../../shared/content/registry.ts";
import { CHUNK_SIZE, chunkAt, chunkCount } from "../../shared/coords.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { MOTION_STEPS, type MotionState } from "../../shared/sim/motion.ts";
import { CityStatics } from "../../shared/world/city.ts";
import { mapHeightfield, mapNodes, parseMap, type MapFile } from "../../shared/world/mapfile.ts";
import { NodeField } from "../../shared/world/nodes.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { SAT_VIEWS, centreOf, placeOf, type CensusView } from "../bench/census.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck, type Readback } from "../probe-lit/shot.ts";
import { label } from "../snap.ts";
import { gameFiles, type GameFiles } from "./files.ts";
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
/** Chunks either side of the eye's that the near store holds whole, as a client's (server/game.ts structRadius). */
const RADIUS = 3;
const load = (): string => loadavg().map((n) => n.toFixed(1)).join(" ");

/** What a frame puts on the card that later frames rely on. */
const moved = (p: FramePacket): number => p.uploads.length + p.drops.length + p.assetUploads.length + p.assetDrops.length + p.texUploads.length + p.texDrops.length + p.pieceUploads + p.faceUploads + p.printUploads;

/** A client's scene on `map` with the eye over (x, z): the chunks round it held whole, the far city and blocks past them. */
function satScene(map: MapFile, files: GameFiles, x: number, z: number): { scene: Scene; hf: ReturnType<typeof mapHeightfield>; port: FakeNet } {
  const reg = withContent(compileContent(CORE_CONTENT).registry!, map.content?.defs ?? []);
  const { dims } = map;
  const hf = mapHeightfield(map);
  const statics = new CityStatics(dims, map.statics, reg);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const held = new Uint8Array(chunkCount(dims));
  const [cx, cz] = [Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE)];
  for (let j = Math.max(0, cz - RADIUS); j <= Math.min(dims.chunksZ - 1, cz + RADIUS); j++) {
    for (let i = Math.max(0, cx - RADIUS); i <= Math.min(dims.chunksX - 1, cx + RADIUS); i++) {
      const c = j * dims.chunksX + i;
      const t = statics.rows(c), first = t?.from(c) ?? 0;
      for (let s = first; t && s < t.to(c); s++) structs.put(c, s - first, t.kind[s]!, t.x[s]!, t.y[s]!, t.z[s]!, t.yaw[s]!, 0, reg.maxHp[t.kind[s]!]!, 1);
      structs.setVersion(c, 1);
      held[c] = 1;
    }
  }
  const complete = (c: number): boolean => held[c] === 1;
  const tops = new HeldTops(dims);
  if (map.tops) tops.take(map.tops);
  const nodes = new NodeField(dims, reg, mapNodes(map, hf, reg) ?? { perChunk: 0, at: (_c, _i, out) => void (out.kind = 0) });
  nodes.retain(chunkAt(dims, x, z), 4, 1, () => false);
  const states = new Map<number, MotionState>();
  for (const t of movingOf(reg, map.statics)) states.set(t.ref, { from: 0 * MOTION_STEPS, to: 0, at: 0 });
  const port = new FakeNet(files.files.map((f) => f), {});
  const scene = new Scene(
    {
      mapId: map.id, tideEyes: map.tideEyes, ...(map.orbs ? { orbs: map.orbs } : {}), dims, hf, structs, nodes: nodes.store,
      farNodes: { nodes: nodes.source, held: (c: number) => nodes.isLoaded(c), gone: () => undefined, changes: new NodeChanges(dims) },
      motion: { states: () => states, tick: () => 0, statics: () => map.statics },
      far: { cells: new FarStore(), complete }, city: { statics, complete }, ...(map.tops ? { tops: { tops } } : {}),
    },
    reg, parsePack(files.files[0]!), { manifest: files.manifest, port },
  );
  // A picture is the same on a busy machine: everything asked for is made in its frame.
  scene.layOutMs = Infinity;
  if (scene.near) [scene.near.makeMs, scene.near.pieces] = [Infinity, Infinity];
  if (scene.city) scene.city.makeMs = Infinity;
  if (scene.blocks) scene.blocks.here = Infinity;
  return { scene, hf, port };
}

/** The camera of `view` over `map`, `aspect` wide. */
function satCamera(map: MapFile, hf: ReturnType<typeof mapHeightfield>, view: CensusView, aspect: number): Camera {
  const cam = new Camera();
  [cam.x, cam.y, cam.z] = placeOf(centreOf(map), hf, view);
  [cam.yaw, cam.pitch, cam.aspect] = [view.yaw, view.pitch, aspect];
  [cam.fovY, cam.zoom] = [view.fovY ?? cam.fovY, view.zoom ?? 1];
  return cam;
}

/** Frames until nothing is left to make or put on the card; each is handed to `carry`, the last returned. */
function settle(scene: Scene, cam: Camera, port: FakeNet, carry: (p: FramePacket, last: boolean) => void, most = 3000): FramePacket {
  const r = scene.assets.residency;
  for (let frame = 1; frame <= most; frame++) {
    scene.now += 1000 / 60;
    port.advance(scene.now);
    const p = scene.build(cam, null);
    const done = frame > 4 && moved(p) === 0 && r.flying === 0 && r.waiting === 0 && (scene.city?.stats.behind ?? 0) === 0 && (scene.city?.stats.made ?? 0) === 0 && (scene.near?.stats.waiting ?? 0) === 0 && (scene.blocks?.stats.made ?? 0) === 0;
    carry(p, done);
    if (done) return p;
  }
  throw new Error(`still filling the card after ${most} frames`);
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
