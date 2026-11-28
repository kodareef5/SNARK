// The drop range: bodies dropped, driven, sailed, walked and shot into water on a bay cut into the proving ground's
// west side, drawn as a client draws them from what the server would send, at moments after each hit and from three
// cameras. Each case is one line of RANGE. The splash work is judged by these pictures (.cache/splashes/plan.md).
// `bun tools/snap/range.ts [--cases rex-6m,boat-planing] [--graphics medium] [--off splashmesh] [--cameras eye-5m,eye-15m] [--size 640x360] [--out DIR]` writes a
// sheet per case and camera into DIR (artifacts/range by default) and DIR/index.txt, which lists them.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { AnimState, CUE_LAND } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EVENT_SHOT } from "../../shared/net/protocol.ts";
import { MODE_SWIM, MODE_WALK, swimDepth } from "../../shared/sim/character.ts";
import { GEAR_COUNT } from "../../shared/sim/entities.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import type { Registry } from "../../shared/content/registry.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import { Found } from "../../shared/world/structures.ts";
import { Shots } from "../../client/core/shots.ts";
import { WaterHitRing, WaterHits } from "../../client/core/water-hits.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { WATER_MARK_COUNT, WATER_MARKS, type FramePacket } from "../../client/core/render/packet.ts";
import type { ProvingView } from "../snap.ts";
import { sendFlipbooks } from "./flipbook.ts";
import "../../client/core/render/splash-late.ts";

/** Where a case happens, by the water's depth there. */
export type Spot = "deep" | "metre" | "knee" | "ankle" | "edge";
/** Metres of water at each spot. */
const DEPTH: Record<Spot, number> = { deep: 6, metre: 1, knee: 0.5, ankle: 0.15, edge: 0.03 };

/** The bay: deep water west of x 150, a beach rising 1 in 20 to the waterline at x 190, then sand up to the plaza at 200. */
const BAY = { x0: 30, x1: 200, z0: 140, z1: 372, shore: 190 };
/** Metres the ground lies under the sea at `x` in the bay, under 0 above it. */
function bayDepth(x: number): number {
  if (x >= BAY.shore) return -(x - BAY.shore) * 0.05;
  if (x >= 170) return (BAY.shore - x) / 20;
  if (x >= 150) return 1 + (170 - x) / 4;
  return 6;
}

/** A body at a moment: what the server would send of it. */
export interface Body {
  kind: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  st: AnimState;
  /** A vehicle's trim, radians, nose up; and whether its engine runs. */
  pitch?: number;
  engine?: boolean;
}

export interface Site {
  x: number;
  z: number;
  sea: number;
  floor: number;
}

export interface Play {
  reg: Registry;
  hf: Heightfield;
  site: Site;
  /** A body's state, fresh each call, by its place in the case. */
  state(n: number): AnimState;
}

export interface RangeCase {
  name: string;
  label: string;
  spot: Spot;
  /** Seconds after the hit each frame is drawn at. The run starts `lead` seconds before the first. */
  moments: readonly number[];
  lead: number;
  /** The bodies at `t` seconds from the hit. */
  bodies(t: number, p: Play): Body[];
  /** A round fired at the hit's moment: from, and the point it is aimed at. */
  shot?: { ammo: string; from: (s: Site) => [number, number, number] };
  /** What the cameras look at, over the site, metres above the water. */
  aimUp?: number;
}

const G = 9.8;
const DROP_MOMENTS = [-0.4, 0.1, 0.3, 0.6, 1, 1.6, 2.6, 4];
const PASS_MOMENTS = [-1, -0.3, 0, 0.4, 1, 2, 3, 4];
const WALK_MOMENTS = [0, 0.4, 0.8, 1.2, 1.6, 2.4, 3.2, 4];
const SHOT_MOMENTS = [-0.05, 0.02, 0.06, 0.12, 0.3, 0.6, 1, 2];

/** A creature or a survivor dropped from `metres` over the water, its feet meeting it at t = 0. */
function drop(kind: string, metres: number, spot: Spot = "deep"): RangeCase {
  const fall = Math.sqrt((2 * metres) / G);
  return {
    name: `${kind.replace("core:", "")}-${metres}m${spot === "deep" ? "" : `-${spot}`}`,
    label: `${kind.replace("core:", "")} dropped ${metres} m into ${DEPTH[spot]} m of water`,
    spot, moments: DROP_MOMENTS, lead: fall + 0.4, aimUp: Math.min(2, metres / 3),
    bodies(t, p) {
      const st = p.state(0), { sea, floor } = p.site;
      const def = p.reg.defs[p.reg.index.get(kind)!] as { height?: number; swimDepth?: number };
      const body = { height: def.height ?? 1.8, swimDepth: def.swimDepth };
      const float = swimDepth(body), enter = swimDepth(body, 0.7);
      let y: number;
      if (t < 0) {
        st.grounded = false;
        y = Math.min(sea + metres, sea + metres - 0.5 * G * (t + fall) ** 2);
      } else if (sea - floor > enter + 0.2) {
        // It goes under as far as it fell fast, then comes up to float.
        const sink = Math.min(sea - floor - 0.3, float + G * fall * 0.1);
        const d = t < 0.35 ? sink * Math.sin((t / 0.35) * (Math.PI / 2)) : float + (sink - float) * Math.exp(-(t - 0.35) / 0.4);
        y = sea - d;
        st.grounded = false;
        if (d > enter) st.mode = MODE_SWIM;
      } else {
        // Too shallow to swim: it lands on the bottom, hard.
        y = floor;
        st.cue = CUE_LAND;
      }
      return [{ kind, x: p.site.x, y, z: p.site.z, yaw: 1.2, st }];
    },
  };
}

/** A car dropped from `metres` over deep water; it settles and sinks. */
function carDrop(kind: string, metres: number): RangeCase {
  const fall = Math.sqrt((2 * metres) / G);
  return {
    name: `${kind.replace("core:", "")}-${metres}m`,
    label: `${kind.replace("core:", "")} dropped ${metres} m into deep water`,
    spot: "deep", moments: DROP_MOMENTS, lead: fall + 0.4, aimUp: 1,
    bodies(t, p) {
      const { sea } = p.site;
      const y = t < 0 ? sea + metres - 0.5 * G * Math.max(0, t + fall) ** 2 : sea - 0.9 - 0.35 * Math.sin(Math.min(1, t / 0.5) * Math.PI) - 0.25 * t;
      return [{ kind, x: p.site.x, y: Math.min(y, sea + metres), z: p.site.z, yaw: 1.2, st: p.state(0), pitch: t < 0 ? -0.12 * (t + fall) : 0 }];
    },
  };
}

/** A car driven off the sand at `speed` m/s straight into the bay, braking on the bottom until a metre of water stops it. */
function carDrive(kind: string, speed: number): RangeCase {
  return {
    name: `${kind.replace("core:", "")}-driven-${speed}`,
    label: `${kind.replace("core:", "")} driven into the shallows at ${speed} m/s`,
    spot: "knee", moments: PASS_MOMENTS, lead: 1.5, aimUp: 0.5,
    bodies(t, p) {
      // At t = 0 it is at the knee-deep spot, going west; it slows at 4 m/s each second and stops.
      const stop = speed / 4, s = Math.min(t, stop);
      const x = p.site.x - (speed * s - (t > 0 ? 2 * s * s : 0));
      const y = p.hf.heightAt(x, p.site.z);
      return [{ kind, x, y, z: p.site.z, yaw: -Math.PI / 2, st: p.state(0), engine: true }];
    },
  };
}

/** A hull going north through the deep spot at a share of its planing speed, or at `speed` m/s. */
function pass(kind: string, how: "slow" | "cruising" | "planing"): RangeCase {
  return {
    name: `${kind.replace("core:", "")}-${how}`,
    label: `${kind.replace("core:", "")} passing at ${how} speed`,
    spot: "deep", moments: PASS_MOMENTS, lead: 2,
    bodies(t, p) {
      const spec = (p.reg.vehicle[p.reg.index.get(kind)!] as { spec: { planingSpeed: number } }).spec;
      const speed = passSpeed(spec.planingSpeed, how);
      const lift = how === "planing" ? 0.12 : 0;
      return [{ kind, x: p.site.x, y: p.site.sea - 0.3 + lift, z: p.site.z + speed * t, yaw: 0, st: p.state(0), pitch: how === "planing" ? 0.05 : how === "cruising" ? 0.09 : 0.02, engine: true }];
    },
  };
}

/** Metres a second for each pass: walking pace, under the planing speed, and well over it. */
export function passSpeed(planing: number, how: "slow" | "cruising" | "planing"): number {
  return how === "slow" ? 3 : how === "cruising" ? planing * 0.75 : planing * 1.5;
}

/** A survivor walking north through water of the spot's depth, at a walk. */
function wade(spot: Spot): RangeCase {
  return {
    name: `walk-${spot}`,
    label: spot === "edge" ? "survivor walking along the water's edge" : `survivor walking through ${DEPTH[spot]} m of water`,
    spot, moments: WALK_MOMENTS, lead: 1.5, aimUp: 0.6,
    bodies(t, p) {
      const st = p.state(0);
      [st.mode, st.speed, st.grounded] = [MODE_WALK, 2, true];
      const z = p.site.z - 3 + 1.4 * t;
      return [{ kind: "core:survivor", x: p.site.x, y: p.hf.heightAt(p.site.x, z), z, yaw: 0, st }];
    },
  };
}

/** A round fired from the shore into the water 15 m out. */
function shot(ammo: string): RangeCase {
  return {
    name: `shot-${ammo.replace("core:", "")}`,
    label: `${ammo.replace("core:", "")} fired into deep water from 15 m`,
    spot: "deep", moments: SHOT_MOMENTS, lead: 0.4, aimUp: 0.3,
    bodies: () => [],
    shot: { ammo, from: (s) => [s.x + 15, s.sea + 1.6, s.z - 2] },
  };
}

/** Every case. A later stage adds one with one line. */
export const RANGE: readonly RangeCase[] = [
  ...["core:dodo", "core:raptor", "core:stego", "core:rex"].flatMap((kind) => [2, 6, 15].map((m) => drop(kind, m))),
  drop("core:stego", 6, "metre"),
  drop("core:survivor", 2),
  carDrop("core:compact", 6),
  carDrive("core:compact", 10),
  ...(["slow", "cruising", "planing"] as const).flatMap((how) => [pass("core:boat", how), pass("core:riptide", how)]),
  wade("ankle"),
  wade("knee"),
  wade("edge"),
  shot("core:round_advanced_rifle"),
];

/** The cameras: a survivor's eye 5 m, 25 m and 40 m off toward the shore, and 30 m over the water, 10 m back. */
export const CAMERAS = [
  { name: "eye-5m", back: 5, up: 1.7 },
  { name: "eye-25m", back: 25, up: 1.7 },
  { name: "top-30m", back: 10, up: 30 },
  { name: "eye-40m", back: 40, up: 1.7 },
] as const;

/** Cameras drawn only when asked for by name (`--cameras`): eyes between 5 m and 25 m off, and a look down from 12 m up. */
export const MORE_CAMERAS: readonly { name: string; back: number; up: number }[] = [
  ...CAMERAS,
  { name: "eye-10m", back: 10, up: 1.7 },
  { name: "eye-15m", back: 15, up: 1.7 },
  { name: "eye-20m", back: 20, up: 1.7 },
  { name: "high-12m", back: 10, up: 12 },
];

/** The cameras named in `names` (comma separated), or the usual four. */
export function camerasNamed(names: string | undefined): readonly { name: string; back: number; up: number }[] {
  if (!names) return CAMERAS;
  return names.split(",").map((n) => {
    const c = MORE_CAMERAS.find((m) => m.name === n);
    if (!c) throw new Error(`--cameras takes ${MORE_CAMERAS.map((m) => m.name).join(", ")}`);
    return c;
  });
}

/** Cuts the bay into the proving ground and sands its beach: provingView's `shape`, so the scene is made on it. */
export function cutBay(hf: Heightfield): void {
  const sea = hf.seaLevel;
  const palette = defaultPalette();
  const [sand, bed] = [nearestColour(palette, 214, 196, 150), nearestColour(palette, 150, 140, 112)];
  const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  for (let j = 0; j < hf.nz; j++) {
    for (let i = 0; i < hf.nx; i++) {
      const [x, z] = [i * hf.cell, j * hf.cell];
      if (x < BAY.x0 || x > BAY.x1 || z < BAY.z0 || z > BAY.z1) continue;
      const w = Math.min(smooth((z - BAY.z0) / 12), smooth((BAY.z1 - z) / 12), smooth((x - BAY.x0) / 12), smooth((BAY.x1 - x) / 4));
      const was = hf.heightAt(x, z);
      hf.setSample(i, j, was + (sea - bayDepth(x) - was) * w);
      if (w > 0.5) hf.tint[j * hf.nx + i] = bayDepth(x) < 2.5 ? sand : bed;
    }
  }
}

/** Clears the bay's trees from a view made with `cutBay`, and returns the site of each spot: on z = 256, where the water is that deep. */
export function baySites(view: ProvingView): Record<Spot, Site> {
  const { hf } = view;
  const sea = hf.seaLevel;
  const found = new Found();
  for (let k = view.nodes.store.query(BAY.x0, BAY.z0, BAY.x1 + 4, BAY.z1, found) - 1; k >= 0; k--) view.nodes.store.remove(found.refs[k]!);
  const at = (spot: Spot): Site => {
    let x = BAY.shore;
    while (x > BAY.x0 + 20 && sea - hf.heightAt(x, 256) < DEPTH[spot]) x -= 0.25;
    if (spot === "deep") x = 110;
    return { x, z: 256, sea, floor: hf.heightAt(x, 256) };
  };
  return { deep: at("deep"), metre: at("metre"), knee: at("knee"), ankle: at("ankle"), edge: at("edge") };
}

export interface Played {
  /** Per camera, the frames at the moments. */
  frames: Uint8ClampedArray[][];
  /** Per camera and moment: what the details and the water's marks held. */
  counts: string[][];
}

export interface RangeOptions {
  cameras?: readonly { name: string; back: number; up: number }[];
  /** Runs frames until the view's card holds what it wants, before the run. */
  settle?: (v: ProvingView) => void;
  /** Told of every frame built, after the rasterizer drew it where it is one of the moments. */
  each?: (p: FramePacket, moment: number, camera: number) => void;
  /** Draw no frame with the rasterizer: for a GPU's run. */
  noRaster?: boolean;
}

/** What the details and the sea's marks hold in `p`: alive, drawn and their sizes, and the marks' count and widths. */
export function census(view: ProvingView, p: FramePacket): string {
  const pool = view.scene.details.pool;
  let [least, most] = [Infinity, 0];
  for (let i = 0; i < pool.count; i++) [least, most] = [Math.min(least, pool.size[i]!), Math.max(most, pool.size[i]!)];
  const sizes = pool.count > 0 ? `, ${(least * 100).toFixed(0)} to ${(most * 100).toFixed(0)} cm` : "";
  const marks = p.frame[WATER_MARK_COUNT]!;
  const widths = Array.from({ length: marks }, (_, k) => p.frame[WATER_MARKS + 8 * k + 6]!.toFixed(1)).join(" ");
  const meshes = view.scene.splashMeshes;
  const thrown = meshes && meshes.draws > 0 ? `; ${meshes.drawn} meshes in ${meshes.draws} draws` : "";
  return `${pool.count} particles${sizes}, ${p.detailCount} drawn, fill ${p.detailFill.toFixed(3)}; ${marks} marks${marks ? ` ${widths} m` : ""}${thrown}`;
}

/** Plays `c` at `sites` in `view`, once a camera, from `lead` seconds before its first moment, sixty frames a second. */
export function playRange(view: ProvingView, c: RangeCase, sites: Record<Spot, Site>, opts: RangeOptions = {}): Played {
  const { cameras = CAMERAS, settle = () => {}, each, noRaster = false } = opts;
  const { reg, hf, remote: r, scene, cam, raster } = view;
  const site = sites[c.spot];
  const states: AnimState[] = [];
  const play: Play = {
    reg, hf, site,
    state(n) {
      const st = (states[n] ??= new AnimState());
      st.unpack(0, 0);
      return st;
    },
  };
  const t0 = 1000;
  const fill = (tick: number, t: number): void => {
    r.count = 0;
    r.tick = tick;
    c.bodies(t, play).forEach((b, k) => {
      const n = r.count++;
      const kind = reg.index.get(b.kind);
      if (kind === undefined) throw new Error(`no ${b.kind}`);
      [r.id[n], r.gen[n], r.kind[n], r.x[n], r.y[n], r.z[n], r.yaw[n], r.flags[n]] = [3000 + k * 7, 1, kind, b.x, b.y, b.z, b.yaw, b.st.grounded ? 1 : 0];
      if (b.st.cue === CUE_LAND) b.st.cueStart = Math.floor(t0) & 255;
      // Its kind's first dyes, as a body nobody painted has.
      const regions = (reg.defs[kind] as { regions?: readonly ({ colors?: readonly (readonly number[])[] } | null)[] }).regions ?? [];
      for (let q = 0; q < 6; q++) r.colors[n * 6 + q] = regions[q]?.colors?.[0]?.[0] ?? 0;
      r.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
      [r.span[n], r.grown[n], r.seat[n], r.hasLook[n]] = [0, 0, 0, 0];
      r.anim[n] = b.st.pack();
      r.cue[n] = b.st.packCue() >>> 0;
      const vehicle = reg.vehicle[kind] !== undefined;
      r.bare[n] = vehicle ? 0 : 1;
      // A vehicle's way as the server sends it: yaw, then its trim, as one turn.
      const [hy, hp] = [b.yaw / 2, -(b.pitch ?? 0) / 2];
      [r.vehicleQx[n], r.vehicleQy[n], r.vehicleQz[n], r.vehicleQw[n]] = vehicle ? [Math.cos(hy) * Math.sin(hp), Math.sin(hy) * Math.cos(hp), -Math.sin(hy) * Math.sin(hp), Math.cos(hy) * Math.cos(hp)] : [0, 0, 0, 0];
      [r.vehicleEngineOn[n], r.vehicleEngineCondition[n], r.vehicleHullCondition[n], r.vehicleRpm[n]] = vehicle ? [b.engine ? 1 : 0, 1, 1, b.engine ? 3000 : 0] : [0, 0, 0, 0];
      r.vehicleBoat[n] = reg.vehicle[kind]?.movement === "boat" ? 1 : 0;
    });
  };
  const frames: Uint8ClampedArray[][] = cameras.map(() => []);
  const counts: string[][] = cameras.map(() => []);
  const aim = [site.x, site.sea + (c.aimUp ?? 0.5), site.z];
  let booksSent = false;
  cameras.forEach((v, row) => {
    cam.fovY = 70 * (Math.PI / 180);
    cam.aspect = raster.width / raster.height;
    cam.x = aim[0]! + v.back;
    cam.z = aim[2]!;
    cam.y = Math.max(hf.heightAt(cam.x, cam.z), site.sea) + v.up;
    cam.yaw = -Math.PI / 2;
    cam.pitch = -Math.atan2(cam.y - aim[1]!, v.back);
    const start = c.moments[0]! - c.lead;
    let tick = t0 + start * TICK_RATE;
    fill(tick, start);
    settle(view);
    const hits = new WaterHits(scene.waterHits ?? (scene.waterHits = new WaterHitRing()));
    // A round, its shots' own view of the world, and a stand-in for the session that tells of it.
    const shots = c.shot ? new Shots(reg, view.pack) : null;
    if (shots) shots.onWater = hits.shot;
    scene.shots = shots;
    const events: unknown[] = [];
    const own = { x: cam.x, y: cam.y - 1.6, z: cam.z, kind: reg.index.get("core:survivor")!, stance: 0, seat: 0, rounds: -1 };
    const session = { fired: [], inventory: null, held: -1, events, ownHandle: 1, driving: -1, own } as unknown as ClientSession;
    let fired = false;
    let next = 0;
    while (next < c.moments.length) {
      tick += 0.5;
      scene.now += 1000 / 60;
      const t = (tick - t0) / TICK_RATE;
      fill(tick, t);
      if (shots && c.shot) {
        if (!fired && t >= 0) {
          fired = true;
          const from = c.shot.from(site), item = reg.index.get(c.shot.ammo)!, speed = reg.ammoSpeed[item]!;
          const to = [site.x, site.sea, site.z];
          const d = Math.hypot(to[0]! - from[0], to[1]! - from[1], to[2]! - from[2]);
          const way = [(to[0]! - from[0]) / d, (to[1]! - from[1]) / d, (to[2]! - from[2]) / d];
          // A round that flies is sent with its speed; one that does not, with the point its line ends at.
          events.push(speed > 0
            ? { kind: EVENT_SHOT, x: from[0], y: from[1], z: from[2], item, flies: true, vx: way[0]! * speed, vy: way[1]! * speed, vz: way[2]! * speed, back: 0, rays: 1, seed: 0, silenced: false, id: 0, own: false, surface: 0, made: 0, far: 0 }
            : { kind: EVENT_SHOT, x: from[0], y: from[1], z: from[2], item, flies: false, vx: to[0], vy: to[1], vz: to[2], back: 0, rays: 1, seed: 0, silenced: false, id: 0, own: false, surface: 0, made: 0, far: 0 });
        }
        scene.shotTick = tick;
        shots.absorb(session, { hf, structs: view.structs }, scene.now, r);
        shots.step({ hf, structs: view.structs }, r, tick, scene.now);
      }
      hits.frame(reg, hf, r, null, -1, scene.characters.fallen, cam.x, cam.y, cam.z, scene.now);
      const p = scene.build(cam, r);
      // The baked splashes' books, sent once as the sea's waves are where a tool draws without streaming.
      if (!booksSent && scene.assets.tier.splashCards > 0) {
        sendFlipbooks(p, scene.assets.table.materials);
        booksSent = true;
      }
      const moment = t >= c.moments[next]! - 1e-9;
      const moved = p.uploads.length + p.drops.length + p.assetUploads.length + p.assetDrops.length + p.texUploads.length + p.texDrops.length > 0;
      if (!noRaster && (moment || moved)) raster.render(p);
      each?.(p, moment ? next : -1, row);
      if (!moment) continue;
      if (!noRaster) frames[row]!.push(raster.color.slice());
      counts[row]!.push(census(view, p));
      next++;
    }
    scene.shots = null;
  });
  return { frames, counts };
}

if (import.meta.main) {
  const { provingView, settle, label } = await import("../snap.ts");
  const { gameFiles } = await import("./files.ts");
  const { encodePng } = await import("./png.ts");
  const { tierOf } = await import("../../client/core/assets/tiers.ts");
  const { effectsOff, tierWithout } = await import("../../client/core/passes.ts");
  const { SOURCE } = await import("../art/source.ts");
  const args = process.argv.slice(2);
  const arg = (name: string): string | undefined => {
    const i = args.indexOf("--" + name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const wanted = arg("cases")?.split(",");
  const cases = wanted ? RANGE.filter((c) => wanted.includes(c.name)) : RANGE;
  if (wanted && cases.length !== wanted.length) throw new Error(`--cases takes ${RANGE.map((c) => c.name).join(", ")}`);
  const tier = arg("graphics") ?? "medium";
  const cameras = camerasNamed(arg("cameras"));
  const [fw, fh] = (arg("size") ?? "640x360").split("x").map(Number) as [number, number];
  const out = resolve(arg("out") ?? "artifacts/range");
  const t0 = performance.now();
  const files = await gameFiles(resolve(arg("source") ?? SOURCE));
  const index: string[] = [`# The drop range, ${tier}, ${fw}x${fh} a frame, the whole 70 degree view (a third of a 1080p screen's pixels at 640x360)`, ""];
  for (const c of cases) {
    // A fresh view a case, so no case's particles or marks are in another's.
    const view = provingView(fw, fh, {}, files, undefined, undefined, 0, false, cutBay);
    view.scene.assets.tier = tierWithout(tierOf(tier), effectsOff(arg("off") ?? ""));
    view.scene.viewHeight = fh;
    const sites = baySites(view);
    const played = playRange(view, c, sites, { cameras, settle: (v) => void settle(v) });
    const cols = 4;
    const [W, H] = [cols * fw, Math.ceil(c.moments.length / cols) * fh];
    played.frames.forEach((frames, row) => {
      const pixels = new Uint8ClampedArray(W * H * 4);
      frames.forEach((frame, i) => {
        const [ox, oy] = [(i % cols) * fw, Math.floor(i / cols) * fh];
        for (let y = 0; y < fh; y++) pixels.set(frame.subarray(y * fw * 4, (y + 1) * fw * 4), ((oy + y) * W + ox) * 4);
        const m = c.moments[i]!;
        label(pixels, W, `${m.toFixed(2)} s`, ox + 6, oy + 6);
      });
      const camera = cameras[row]!.name;
      label(pixels, W, `${c.label}, ${camera}, ${tier}`, 6, H - 22);
      const file = resolve(out, `${c.name}-${camera}.png`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, encodePng(W, H, pixels));
      index.push(`${c.name}-${camera}.png  ${c.label}, ${camera}`);
      c.moments.forEach((m, i) => index.push(`    ${`${m.toFixed(2)} s`.padStart(8)}  ${played.counts[row]![i]}`));
    });
    console.log(`${c.name}  ${(performance.now() - t0).toFixed(0)} ms`);
  }
  writeFileSync(resolve(out, "index.txt"), index.join("\n") + "\n");
  console.log(`${resolve(out, "index.txt")}\n${cases.length} cases, ${(performance.now() - t0).toFixed(0)} ms`);
  process.exit(0);
}
