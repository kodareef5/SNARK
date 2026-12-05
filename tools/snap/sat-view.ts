// The view from the sky (client/core/sky-view.ts) over a built city as a helmet's wearer sees it: the picture from
// placeSky, with the screen's own marks over it (ui/sky-screen.ts, ui/sky-marks.ts): the wearer, mates, tames and
// creatures as the minimap gives them, the tribe's pins, two dishes' reach, the tracking boxes at the close rungs, the
// scale and north. Each case is drawn by the rasterizer into a PNG with the HUD by tools/snap/ui.ts.
//
//   bun tools/snap/sat-view.ts [--map FILE] [--tier high] [--size 1280x720] [--only f200,f1k-night] [--out var/uplink-view]

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { HudModel } from "../../client/core/hud.ts";
import type { PinView } from "../../client/core/pins.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { daylight } from "../../client/core/render/laser.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { SKY_LOOKS, SkyView, placeSky, surfaceAt } from "../../client/core/sky-view.ts";
import { SkyScreen } from "../../client/core/ui/sky-screen.ts";
import { UiFrame, canvasHeight } from "../../client/core/ui/nodes.ts";
import type { ScreenCtx } from "../../client/core/ui/screen.ts";
import { uplinkOf } from "../../client/core/uplink.ts";
import { lookFrame } from "../../client/core/visor.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { compileContent, withContent } from "../../shared/content/registry.ts";
import { UPLINK_LINKED, UPLINK_OFF } from "../../shared/net/uplink.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { mapU, mapV } from "../../shared/world/coords.ts";
import { mapHeightfield, parseMap } from "../../shared/world/mapfile.ts";
import { centreOf } from "../bench/census.ts";
import { label } from "../snap.ts";
import { gameFiles } from "./files.ts";
import { encodePng } from "./png.ts";
import { Rasterizer } from "./raster.ts";
import { satScene, settle } from "./sat-scene.ts";
import { drawUi } from "./ui.ts";

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : undefined;
};
const [W, H] = (arg("size") ?? "1280x720").split("x").map(Number) as [number, number];
const MAP = resolve(arg("map") ?? "var/maps/miami.snmap");
const OUT = resolve(arg("out") ?? "var/uplink-view");
const TIER = arg("tier") ?? "high";
const ONLY = arg("only")?.split(",");

interface Case {
  readonly name: string;
  readonly ground: number;
  /** A row of SKY_LOOKS: plain, night, heat. */
  readonly look: number;
  readonly hour: number;
}
const CASES: Case[] = [
  { name: "f200", ground: 200, look: 0, hour: 15 },
  { name: "f1k", ground: 1000, look: 0, hour: 15 },
  { name: "f4k", ground: 4000, look: 0, hour: 15 },
  { name: "f16k", ground: 16000, look: 0, hour: 15 },
  { name: "f200-night", ground: 200, look: 1, hour: 22.5 },
  { name: "f1k-night", ground: 1000, look: 1, hour: 22.5 },
  { name: "f200-heat", ground: 200, look: 2, hour: 15 },
  { name: "f1k-heat", ground: 1000, look: 2, hour: 15 },
].filter((c) => !ONLY || ONLY.includes(c.name));

const map = parseMap(new Uint8Array(readFileSync(MAP)), true, true);
const files = await gameFiles(undefined, undefined, [], map.content?.landmarks);
const reg = withContent(compileContent(CORE_CONTENT).registry!, map.content?.defs ?? []);
const hf0 = mapHeightfield(map);
const [cx, cz] = centreOf(map);
mkdirSync(OUT, { recursive: true });

/** The tribe's team; bodies round the wearer: kind, metres east and north of her, turn, level, team (0 wild). */
const TEAM = 7;
const BODIES: readonly (readonly [string, number, number, number, number, number])[] = [
  ["core:survivor", 0, 0, 0.3, 40, TEAM],
  ["core:survivor", 6, -4, 2.1, 33, TEAM],
  ["core:trike", -8, 10, 0.9, 38, TEAM],
  ["core:raptor", 34, 22, 2.1, 22, 0],
  ["core:raptor", 37, 25, 2.4, 19, 0],
  ["core:dodo", -30, -26, -1.2, 4, 0],
  ["core:parasaur", -44, 40, -2.6, 41, 2],
  ["core:survivor", 52, -38, 0.4, 55, 2],
  ["core:stego", 140, 90, 1.4, 64, 0],
  ["core:stego", 420, -260, 0.2, 51, 0],
  ["core:raptor", -650, 380, 1.1, 30, 0],
];
const remote = new RemoteSample();
remote.count = 0;
BODIES.forEach(([kind, east, north, turn, level, team], n) => {
  const x = cx - east, z = cz + north;
  remote.count++;
  remote.id[n] = 1800 + n;
  remote.gen[n] = 1;
  remote.kind[n] = reg.index.get(kind)!;
  [remote.x[n], remote.y[n], remote.z[n], remote.yaw[n]] = [x, surfaceAt(hf0, x, z), z, turn];
  remote.flags[n] = kind === "core:survivor" ? 1 | 4 : 1;
  remote.level[n] = level;
  remote.team[n] = team;
  remote.name[n] = kind === "core:survivor" ? ["Ada", "Bea", "", "", "", "", "", "Krag"][n] ?? "" : "";
});

/** The tribe's pins: kind, metres east and north of the wearer, label. */
const PINS: readonly (readonly [number, number, number, string])[] = [
  [0, -60, 70, "rally"],
  [2, 40, 26, "raptors"],
  [3, -260, -180, "metal"],
  [1, 900, 600, ""],
  [4, -2600, 1900, "beach camp"],
];
const pins: PinView[] = PINS.map(([kind, east, north, text], id) => ({ id: id + 1, kind, shared: true, mine: id !== 3, author: id === 3 ? "Bea" : "Ada", x: cx - east, z: cz + north, label: text }) as unknown as PinView);
const session = { pins, mapLocation: true, ownHandle: 1800, driving: -1, tribe: { team: TEAM, rank: 2, members: [], name: "Reds" }, name: "Ada", world: { dims: map.dims, hf: hf0 }, focusNodes() {} } as unknown as ClientSession;
uplinkOf(session).signal = true;
uplinkOf(session).dishes.push({ id: 1, x: cx - 20, z: cz + 14, reach: 300, state: UPLINK_LINKED } as never, { id: 2, x: cx + 1400, z: cz - 900, reach: 300, state: UPLINK_OFF } as never);

/** The minimap's marks as the HUD would hold them: mates and tames and creatures in view, a death and a bed. */
const hud = new HudModel();
const mark = (kind: string, east: number, north: number): void => void hud.markers.push({ kind, u: mapU(hf0, cx - east), v: mapV(hf0, cz + north) } as never);
mark("mate", 6, -4);
mark("tame", -8, 10);
for (const [kind, east, north, , , team] of BODIES.slice(3)) if (team !== TEAM) mark(kind === "core:survivor" ? "player" : "creature", east, north);
mark("death", 300, 410);
mark("spawn", -1200, -700);
hud.dial.set(18);

for (const c of CASES) {
  const t0 = performance.now();
  const { scene, hf, port } = satScene(map, files, cx, cz);
  [scene.assets.tier, scene.viewHeight, scene.hour] = [tierOf(TIER), H, c.hour];
  [scene.canvasWidth, scene.canvasHeight] = [W, H];
  scene.eye = true;
  const v = new SkyView();
  [v.open, v.x, v.z, v.ground, v.want, v.look, v.follow] = [true, cx, cz, c.ground, c.ground, c.look, true];
  const cam = new Camera();
  placeSky(cam, v, hf, W / H);
  cam.update();
  lookFrame(scene.optic, SKY_LOOKS[c.look]!.optic, daylight(c.hour));
  if (c.ground < 1500) [scene.focusX, scene.focusZ] = [cx, cz];
  const raster = new Rasterizer(W, H, parsePack(files.files[0]!), hf, files.manifest);
  const p = settle(scene, cam, port, (q, last) => {
    if (!last) q.drawCount = q.tileCount = 0;
    raster.render(q);
  }, 3000, remote);
  const pixels = raster.color.slice();
  // The screen draws over the picture as it would in the game: its marks, buttons and words.
  const f = new UiFrame();
  f.begin(W / H, canvasHeight(W, H));
  f.count = 0;
  const frame = { session, cam, world: { hf }, reg, remote, bx: cx, by: surfaceAt(hf, cx, cz), bz: cz, aspect: W / H, nowMs: 2000, scene } as unknown as AppFrame;
  v.frame = frame;
  const screen = new SkyScreen();
  screen.view = v;
  screen.build(f, { session, hud, inputDevice: 0, frame: f } as unknown as ScreenCtx);
  drawUi(pixels, W, H, f);
  label(pixels, W, `${c.name} ${TIER}`, W / 2 - 60, H - 24);
  const file = join(OUT, `${c.name}.png`);
  writeFileSync(file, encodePng(W, H, pixels));
  console.log(`${c.name}: ${p.drawCount} draws, ${screen.model.count} marks, ${screen.model.ringCount} rings, ${screen.model.tracks.trackCount} boxes, ${f.count} nodes; ${((performance.now() - t0) / 1000).toFixed(1)} s, ${file}`);
}
process.exit(0);
