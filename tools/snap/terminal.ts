// The desk's terminal (client/core/ui/terminal.ts) as one seated at a workstation sees it, each app over a built city:
// Fabricate with a stocked desk, Satellite while its eye comes and once live, Tracker with finds, Strike aimed and armed
// and offline, and the helmet's view from the sky with its creature search. Drawn by the rasterizer into PNGs with the
// interface by tools/snap/ui.ts.
//
//   bun tools/snap/terminal.ts [--map FILE] [--size 1280x720] [--only fab,strike] [--out var/uplink-terminal]

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Icons } from "../../client/core/assets/icons.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { foundOf } from "../../client/core/found.ts";
import { HudModel } from "../../client/core/hud.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { daylight } from "../../client/core/render/laser.ts";
import { RemoteSample } from "../../client/core/session.ts";
import "../../client/core/sky-late.ts";
import { SKY_LOOKS, placeSky, skyOf, surfaceAt } from "../../client/core/sky-view.ts";
import "../../client/core/terminal-late.ts";
import { SkyScreen } from "../../client/core/ui/sky-screen.ts";
import { stationRecipes } from "../../client/core/ui/station.ts";
import { TerminalScreen, type TerminalApp } from "../../client/core/ui/terminal.ts";
import { UiFrame, canvasHeight } from "../../client/core/ui/nodes.ts";
import type { Screen, ScreenCtx } from "../../client/core/ui/screen.ts";
import { eyeOf, uplinkOf } from "../../client/core/uplink.ts";
import { lookFrame } from "../../client/core/visor.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { compileContent, withContent } from "../../shared/content/registry.ts";
import { EYE_ACQUIRING, EYE_LIVE } from "../../shared/net/eye.ts";
import { SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { UPLINK_LINKED, UPLINK_OFF } from "../../shared/net/uplink.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { GEAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { mapHeightfield, parseMap } from "../../shared/world/mapfile.ts";
import { centreOf } from "../bench/census.ts";
import { ICON_CACHE, assetFraming, drawIcons, iconSheets, iconSubjects } from "../pack/icons.ts";
import { label, standInSession } from "../snap.ts";
import { corePack, gameFiles, namedTextures, rgbaOf } from "./files.ts";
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
const OUT = resolve(arg("out") ?? "var/uplink-terminal");
const ONLY = arg("only")?.split(",");

interface Case {
  readonly name: string;
  /** The terminal's app, or null for the helmet's view. */
  readonly app: TerminalApp | null;
  readonly ground: number;
  readonly setup?: (t: TerminalScreen | null, sky: SkyScreen) => void;
}

const map = parseMap(new Uint8Array(readFileSync(MAP)), true, true);
const files = await gameFiles(undefined, undefined, [], map.content?.landmarks);
const reg = withContent(compileContent(CORE_CONTENT).registry!, map.content?.defs ?? []);
const hf0 = mapHeightfield(map);
const [cx, cz] = centreOf(map);
mkdirSync(OUT, { recursive: true });
const id = (name: string): number => reg.index.get(name)!;

// A survivor of the Reds sat at a workstation: its box stocked, a job under way, a pistol ready; two dishes lit, one waiting.
const TEAM = 7, TICK = 90000;
const session = standInSession(reg, "Reds");
const desk = id("core:workstation");
const box = new Inventory(60, 60);
[["core:ingot", 400], ["core:polymer", 120], ["core:crystal", 160], ["core:electronics", 30], ["core:element", 24], ["core:cementing_paste", 60]].forEach(([item, n], k) => box.set(k, id(item as string), n as number, 0, 0, 0));
box.set(20, id("core:pistol_fabricated"), 1, 0, 0, 0);
const own = new Inventory(40 + GEAR_SLOTS, 40);
own.set(0, id("core:ingot"), 200, 0, 0, 0);
own.set(1, id("core:silica_pearls"), 80, 0, 0, 0);
Object.assign(session, {
  sessionState: SESSION_ALIVE, inventory: own, open: { name: "Base desk", inventory: box, takeOnly: false, kind: desk },
  station: { kind: desk, ref: 9, out: 0, lanes: [], jobs: [{ item: id("core:rifle_assault"), left: 2, doneAt: TICK + 1350, rest: 0 }, { item: id("core:electronics"), left: 10, doneAt: 0, rest: 0 }] },
  ownEmote: EMOTE_NUMBER.get("desk_idle")!, pins: [], mapLocation: true, ownHandle: 1800, driving: -1, name: "Ada",
  world: { dims: map.dims, hf: hf0 }, focusNodes() {},
});
Object.defineProperty(session, "serverTick", { get: () => TICK });
session.tribe.team = TEAM;
session.progress.level = 100;
session.progress.engrams = reg.defs.flatMap((d, k) => (d?.type === "engram" ? [k] : []));
const u = uplinkOf(session);
[u.signal, u.helmet, u.ion] = [true, true, true];
u.dishes.push({ id: 1, x: cx - 20, z: cz + 14, reach: 300, state: UPLINK_LINKED, charges: 2, ready: 0 }, { id: 2, x: cx + 1400, z: cz - 900, reach: 300, state: UPLINK_LINKED, charges: 1, ready: TICK + 30 * 200 }, { id: 3, x: cx - 2400, z: cz + 900, reach: 300, state: UPLINK_OFF, charges: 0, ready: 0 });

/** Creatures round the middle, as a search found them: kind, metres east and north, level, female, whose. */
const FINDS: readonly (readonly [string, number, number, number, boolean, number])[] = [
  ["core:raptor", 34, 22, 22, true, 0],
  ["core:raptor", 37, 25, 19, false, 0],
  ["core:raptor", -150, 120, 30, true, 0],
  ["core:raptor", 260, -190, 41, false, 0],
  ["core:raptor", -420, -300, 12, true, 0],
];
const remote = new RemoteSample();
remote.count = 0;
FINDS.forEach(([kind, east, north, level], n) => {
  const x = cx - east, z = cz + north;
  remote.count++;
  remote.id[n] = 1900 + n;
  remote.gen[n] = 1;
  remote.kind[n] = id(kind);
  [remote.x[n], remote.y[n], remote.z[n], remote.yaw[n]] = [x, surfaceAt(hf0, x, z), z, n];
  remote.flags[n] = 1;
  remote.level[n] = level;
});

const CASES = [
  { name: "fab", app: "fab", ground: 200 },
  { name: "fab-search", app: "fab", ground: 200, setup: (t) => Object.assign(t!.fab, { search: "rifle", now: false }) },
  { name: "sat-acquiring", app: "sat", ground: 300, setup: () => Object.assign(eyeOf(session), { state: EYE_ACQUIRING, x: cx, z: cz, f: 300 }) },
  { name: "sat-live", app: "sat", ground: 300 },
  {
    name: "tracker", app: "track", ground: 900, setup: (t) => {
      const f = foundOf(session);
      f.creatures = FINDS.map(([kind, east, north, level, female, whose], n) => ({ handle: 50 + n, species: id(kind), level, female, whose, x: cx - east, z: cz + north }));
      [f.tick, f.phase, f.x, f.z] = [TICK - 200, "idle", cx, cz];
      Object.assign(t!.tracker, { species: id("core:raptor"), filter: "RAPTOR", least: 10, picked: 52 });
    },
  },
  { name: "strike", app: "strike", ground: 260, setup: (t) => t!.strike.aim(cx - 60, cz + 40) },
  {
    name: "strike-armed", app: "strike", ground: 260, setup: (t) => {
      t!.strike.aim(cx - 60, cz + 40);
      t!.strike.armedAt = TICK - 40;
    },
  },
  { name: "strike-offline", app: "strike", ground: 260, setup: () => (u.ion = false) },
  {
    name: "helmet-tracker", app: null, ground: 600, setup: (_t, sky) => {
      foundOf(session).creatures = FINDS.map(([kind, east, north, level, female, whose], n) => ({ handle: 50 + n, species: id(kind), level, female, whose, x: cx - east, z: cz + north }));
      sky.finding = true;
      Object.assign(sky.tracker, { filter: "RAP" });
    },
  },
] satisfies Case[];
const RUN = CASES.filter((c) => !ONLY || ONLY.includes(c.name));

// The pictures of what the workstation makes and what it is made from, drawn once.
const pack = parsePack(corePack());
const named = await namedTextures();
const wanted = new Set<string>();
for (const item of stationRecipes(reg, desk)) {
  wanted.add(reg.ids[item]!);
  const costs = reg.recipeOf[item] ?? [];
  for (let k = 0; k < costs.length; k += 2) wanted.add(reg.ids[costs[k]!]!);
}
const subjects = iconSubjects(reg.defs, (m) => pack.meshIndex.has(m)).filter((s) => wanted.has(s.owner));
const drawn = drawIcons(pack, subjects, (slot) => {
  const t = pack.header.textures?.[slot], n = t && named.get(t.id);
  return n ? rgbaOf(n.material, n.role, n.top) : null;
}, { cache: ICON_CACHE, framing: await assetFraming() });
const { sheets, icons } = iconSheets(drawn, 0);

for (const c of RUN as Case[]) {
  const t0 = performance.now();
  // Each case starts from what the session was given.
  [u.ion] = [true];
  Object.assign(eyeOf(session), { state: EYE_LIVE, x: cx, z: cz, f: c.ground });
  const f = new UiFrame();
  f.begin(W / H, canvasHeight(W, H));
  new Icons({ files: sheets.map((_, k) => ({ name: `core.icons.${k}.png`, bytes: 0, role: "icon" as const })), icons }, reg.defs, "assets", (k) => new Uint8ClampedArray(sheets[k]!.rgba)).install(f);
  // The larger picture a page asks for by "ui:inspect/" is the catalogue's here (ui/field-icons.ts).
  const catalogue = f.icons!;
  f.icons = { place: (n, owner) => catalogue.place(n, owner.replace(/^ui:inspect\//, "")) };
  const terminal = c.app ? new TerminalScreen() : null, sky = new SkyScreen();
  const screens: Screen[] = terminal ? [terminal, sky] : [sky];
  const hud = new HudModel();
  hud.dial.set(18);
  const ctx = { session, registry: reg, hud, inputDevice: 0, frame: f, screens } as unknown as ScreenCtx;
  const v = skyOf(session);
  [v.open, v.asked, v.frame] = [false, false, null];
  if (terminal) {
    terminal.app = c.app!;
    terminal.absorb(ctx);
  } else [v.asked, v.link] = [true, null];
  sky.absorb(ctx);
  c.setup?.(terminal, sky);
  terminal?.absorb(ctx);
  // The view's picture, where an app shows it.
  const pixels = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) pixels.set([8, 20, 26, 255], i * 4);
  let draws = 0;
  if (v.open) {
    [v.x, v.z, v.ground, v.want, v.follow] = [cx, cz, c.ground, c.ground, false];
    const { scene, hf, port } = satScene(map, files, cx, cz);
    [scene.assets.tier, scene.viewHeight, scene.hour] = [tierOf("high"), H, 15];
    [scene.canvasWidth, scene.canvasHeight] = [W, H];
    scene.eye = true;
    const cam = new Camera();
    placeSky(cam, v, hf, W / H);
    cam.update();
    lookFrame(scene.optic, SKY_LOOKS[0]!.optic, daylight(15));
    scene.optic.grain += eyeOf(session).state === EYE_ACQUIRING ? 0.35 : 0;
    if (c.ground < 1500) [scene.focusX, scene.focusZ] = [cx, cz];
    const raster = new Rasterizer(W, H, parsePack(files.files[0]!), hf, files.manifest);
    const p = settle(scene, cam, port, (q, last) => {
      if (!last) q.drawCount = q.tileCount = 0;
      raster.render(q);
    }, 3000, remote);
    draws = p.drawCount;
    pixels.set(raster.color);
    v.frame = { session, cam, world: { hf }, reg, remote, bx: cx, by: surfaceAt(hf, cx, cz), bz: cz, aspect: W / H, nowMs: 2000, scene } as unknown as AppFrame;
  }
  f.count = 0;
  if (terminal) {
    f.owner = 0;
    terminal.build(f, ctx);
  } else sky.build(f, ctx);
  drawUi(pixels, W, H, f);
  label(pixels, W, c.name, W / 2 - 40, H - 24);
  const file = join(OUT, `${c.name}.png`);
  writeFileSync(file, encodePng(W, H, pixels));
  console.log(`${c.name}: ${draws} draws, ${f.count} nodes; ${((performance.now() - t0) / 1000).toFixed(1)} s, ${file}`);
}
process.exit(0);
