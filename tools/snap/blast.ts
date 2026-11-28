// What burns, seen as it plays (client/core/render/blasts.ts): a blast on the proving ground at chosen moments after it
// went off, a row a seed, or a rocket in flight with its smoke, from the side and from where it was fired. Each frame is
// drawn as a client draws it, sixty a second, and the moments are put side by side. A plasma bolt leaving its gun is
// drawn the same way (client/core/plasma-flight.ts), a frame at each moment.
//
//   bun run snap -- --blast rocket --surface ground --at 40,150,400,1000,2500 --graphics medium
//   bun run snap -- --rocket --graphics medium
//   bun run snap -- --bolt --graphics medium
//
// --surface takes air, ground, built, water, body or vehicle, and --made thatch, wood, stone or metal. --seeds N draws
// N rows, --far M stands M metres off, --hour H sets the hour, --size WxH a frame, --out FILE the picture. With --bolt,
// --gun ID fires another gun, --view N draws one row and --wall M stands a wall M metres ahead.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { HudModel } from "../../client/core/hud.ts";
import { opticMost, windowShare, zoomed } from "../../client/core/optics.ts";
import { plasmaPoint } from "../../client/core/plasma-flight.ts";
import type { OwnBody } from "../../client/core/render/scene.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { Shots } from "../../client/core/shots.ts";
import { SIGHT } from "../../client/core/hud/sight.ts";
import type { HudLayout } from "../../client/core/hud/widget.ts";
import { UiFrame } from "../../client/core/ui/nodes.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import type { ItemDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { blastSeed } from "../../shared/net/rockets.ts";
import { BURST_LOOKS } from "../../shared/content/kinds/weapons.ts";
import { GEAR_COUNT, GEAR_HELD } from "../../shared/sim/entities.ts";
import { ACT_NONE, HOLD_PISTOL, HOLD_RIFLE } from "../../shared/sim/weapon.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { ProvingView } from "../snap.ts";
import { GLYPH_HEIGHT, GLYPH_WIDTH, glyphPixel } from "./font.ts";
import { encodePng } from "./png.ts";
import { drawUi } from "./ui.ts";

const SURFACES = ["air", "ground", "built", "water", "body", "vehicle"] as const;
const MADE = ["unknown", "thatch", "wood", "stone", "metal"] as const;

/** Writes `text` at (x, y) of a picture `width` across, each pixel of the font two square, on a dark band. */
function label(pixels: Uint8ClampedArray, width: number, text: string, x: number, y: number): void {
  const put = (px: number, py: number, rgb: readonly number[]): void => {
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) pixels.set(rgb, ((py + dy) * width + px + dx) * 4);
  };
  for (let py = y - 2; py < y + (GLYPH_HEIGHT + 1) * 2; py += 2) for (let px = x - 2; px < x + text.length * (GLYPH_WIDTH + 1) * 2; px += 2) put(px, py, [20, 22, 26, 255]);
  [...text].forEach((ch, i) => {
    for (let col = 0; col < GLYPH_WIDTH; col++) for (let row = 0; row < GLYPH_HEIGHT; row++) if (glyphPixel(ch.charCodeAt(0), col, row)) put(x + (i * (GLYPH_WIDTH + 1) + col) * 2, y + row * 2, [240, 240, 240, 255]);
  });
}

/** A place on the proving ground's water a little out from its edge, as the details' splash is drawn at. */
function water(view: ProvingView): [number, number] {
  const hf = view.hf;
  for (let z = 256; z < 300; z += 1) for (let x = 140; x < 200; x += 1) if (hf.heightAt(x, z) < hf.waterAt(x, z) - 0.6 && hf.heightAt(x + 3, z) > hf.waterAt(x + 3, z)) return [x - 4, z];
  return [172, 250];
}

export interface Sheet {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  lines: string[];
}

/** Runs frames, sixty a second, to `ms` past `from`: each is built and what it puts on the card taken, and the last is drawn. */
function runTo(view: ProvingView, from: number, ms: number, each: () => void): void {
  const { scene, cam, remote, raster } = view;
  while (scene.now < from + ms - 1e-6) {
    scene.now = Math.min(from + ms, scene.now + 1000 / 60);
    // The details move by the server's ticks, as the bodies the view holds do.
    remote.tick = (scene.now * TICK_RATE) / 1000;
    each();
    raster.take(scene.build(cam, remote));
  }
  raster.render(scene.packet);
}

/** A few frames from a new place, so the card holds what is seen there and the details know the eye and the tier. */
function arrive(view: ProvingView): void {
  for (let k = 0; k < 4; k++) {
    view.scene.now += 1000 / 60;
    view.remote.tick = (view.scene.now * TICK_RATE) / 1000;
    view.raster.take(view.scene.build(view.cam, view.remote));
  }
}

/** Blasts of `look` on `surface`, a row a seed and a column a moment, on the tier the view has. */
export function blastSheet(view: ProvingView, w: number, h: number, look: string, surface: string, made: string, moments: readonly number[], seeds: number, far: number, site: readonly number[] | null = null): Sheet {
  const { scene, cam, remote, hf, raster } = view;
  const kind = SURFACES.indexOf(surface as (typeof SURFACES)[number]);
  if (kind < 0) throw new Error(`--surface takes ${SURFACES.join(", ")}, not "${surface}"`);
  if (!(BURST_LOOKS as readonly string[]).includes(look)) throw new Error(`--blast takes ${BURST_LOOKS.join(", ")}, not "${look}"`);
  const radius = look === "rocket" ? 7.5 : look === "grenade" ? 5 : 4;
  const [x0, z0] = site !== null ? [site[0]!, site[1]!] : surface === "water" ? water(view) : [236, 372];
  // What is built faces the eye; a body or a vehicle is hit from the eye's side.
  const [nx, ny, nz] = surface === "built" || surface === "body" || surface === "vehicle" ? [0, 0, -1] : [0, 1, 0];
  remote.count = 0;
  cam.aspect = w / h;
  const [W, H] = [w * moments.length, h * seeds];
  const pixels = new Uint8ClampedArray(W * H * 4);
  const lines: string[] = [];
  for (let row = 0; row < seeds; row++) {
    // Each row its own place, clear of what the row before left lying.
    const x = surface === "water" ? x0 : x0 + row * 30, z = surface === "water" ? z0 + row * 30 : z0;
    const ground = Math.max(hf.heightAt(x, z), surface === "water" ? hf.waterAt(x, z) : -Infinity);
    const y = surface === "air" ? ground + 9 : surface === "ground" || surface === "water" ? ground : ground + 1.6;
    cam.x = x;
    cam.z = z - far;
    cam.y = Math.max(hf.heightAt(cam.x, cam.z), hf.waterAt(cam.x, cam.z)) + 1.7;
    cam.yaw = 0;
    cam.pitch = Math.atan2(y + radius * 0.3 - cam.y, far);
    arrive(view);
    const from = scene.now;
    const seed = blastSeed(row + 1, x, y, z);
    scene.blasts.burst(BURST_LOOKS.indexOf(look as (typeof BURST_LOOKS)[number]), x, y, z, nx, ny, nz, radius, kind, Math.max(0, MADE.indexOf(made as (typeof MADE)[number])), seed, from);
    moments.forEach((ms, col) => {
      runTo(view, from, ms, () => {});
      for (let py = 0; py < h; py++) pixels.set(raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((row * h + py) * W + col * w) * 4);
      label(pixels, W, `${ms} ms`, col * w + 6, row * h + 6);
      const p = scene.packet;
      lines.push(`seed ${row} ${String(ms).padStart(5)} ms: ${scene.details.pool.count} particles alive, ${p.detailCount} cards drawn, ${scene.blasts.lobes} lobes in ${scene.blasts.draws} draws, fill ${p.detailFill.toFixed(3)} screens`);
    });
  }
  label(pixels, W, `${look} on ${surface}${surface === "built" ? ` of ${made}` : ""}, ${scene.assets.tier.name}, ${far} m off`, 6, H - 22);
  return { width: W, height: H, pixels, lines };
}

/** Milliseconds a rocket of the flight sheet flies before it ends. */
const FLIES_MS = 3200;

/**
 * A rocket in flight with its smoke, a column a moment and the last a second after it ended: from 26 m to the side with
 * the rocket crossing the view, from three quarters behind, and from the shoulder of the one who fired.
 */
export function rocketSheet(view: ProvingView, w: number, h: number, moments: readonly number[], only = -1, site: readonly number[] | null = null): Sheet {
  const { scene, cam, remote, hf, raster } = view;
  remote.count = 0;
  const [x0, z0] = site !== null ? [site[0]!, site[1]!] : [150, 372];
  const y0 = hf.heightAt(x0, z0) + 1.6;
  const speed = 60, gravity = 2;
  // Fired along +x, a little up. Where the eye stands from the launcher, along the path, up and to its right, and what it looks at.
  const rows = [
    { name: "from 26 m to the side", eye: [28, -1, -26], follows: false, at: [28, 4.5, 0] },
    { name: "from three quarters behind", eye: [-7, 1.4, -9], follows: false, at: [40, 3, 0] },
    { name: "from the shoulder", eye: [-0.5, 0.15, -0.3], follows: true, at: [0, 0, 0] },
    { name: "riding 4 m beside it", eye: [-1.5, 0.3, -4], follows: true, at: [0, 0, 0], rides: true },
  ].filter((_, k) => only < 0 || k === only);
  const way = [1, 0.12, 0];
  const l = Math.hypot(...way);
  const [dx, dy, dz] = [way[0]! / l, way[1]! / l, way[2]! / l];
  const [W, H] = [w * moments.length, h * rows.length];
  const pixels = new Uint8ClampedArray(W * H * 4);
  const lines: string[] = [];
  rows.forEach((r, row) => {
    [cam.x, cam.y, cam.z] = [x0 + r.eye[0], y0 + r.eye[1], z0 + r.eye[2]];
    cam.aspect = w / h;
    const aim = (tx: number, ty: number, tz: number): void => {
      cam.yaw = Math.atan2(tx - cam.x, tz - cam.z);
      cam.pitch = Math.atan2(ty - cam.y, Math.hypot(tx - cam.x, tz - cam.z));
    };
    aim(x0 + r.at[0], y0 + r.at[1], z0 + r.at[2]);
    arrive(view);
    const from = scene.now;
    const key = 7 + row;
    let flying = true;
    scene.blasts.launch(x0, y0, z0, x0 - dx * 0.9, y0 - dy * 0.9, z0 - dz * 0.9, dx, dy, dz, blastSeed(0, x0, y0, z0), false, from);
    scene.blasts.fly(key, x0, y0, z0, dx * speed, dy * speed, dz * speed, gravity, 0.9, from);
    moments.forEach((ms, col) => {
      const tell = (): void => {
        const t = Math.min(FLIES_MS, scene.now - from) / 1000;
        const [x, y, z] = [x0 + dx * speed * t, y0 + dy * speed * t - 0.5 * gravity * t * t, z0 + dz * speed * t];
        if (flying && scene.now - from >= FLIES_MS) {
          flying = false;
          scene.blasts.end(key, from + FLIES_MS);
        }
        if (flying) scene.blasts.at(key, x, y, z, dx, dy, dz);
        // Riding beside it, the eye keeps its place by the rocket while it flies.
        if (r.rides && flying) [cam.x, cam.y, cam.z] = [x + r.eye[0], y + r.eye[1], z + r.eye[2]];
        // From the shoulder the eye follows the rocket, as the one who fired does.
        if (r.follows && (flying || !r.rides)) aim(x, y, z);
      };
      runTo(view, from, ms, tell);
      for (let py = 0; py < h; py++) pixels.set(raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((row * h + py) * W + col * w) * 4);
      label(pixels, W, ms > FLIES_MS ? `${ms} ms, ${ms - FLIES_MS} after it ended` : `${ms} ms`, col * w + 6, row * h + 6);
      lines.push(`${r.name} ${String(ms).padStart(5)} ms: ${scene.blasts.count} cards, ${scene.blasts.flames} flames in ${scene.blasts.draws} draws, fill ${scene.packet.detailFill.toFixed(3)} screens`);
    });
    if (flying) scene.blasts.end(key, scene.now);
    // The next row begins once this one's smoke is gone.
    for (let k = 0; k < 300; k++) {
      scene.now += 1000 / 60;
      remote.tick = (scene.now * TICK_RATE) / 1000;
      raster.take(scene.build(cam, remote));
    }
    label(pixels, W, `${r.name}, ${scene.assets.tier.name}`, 6, (row + 1) * h - 22);
  });
  return { width: W, height: H, pixels, lines };
}

/** Metres up from its feet a survivor's eye is. */
const EYE = 1.62;

/**
 * A plasma bolt leaving `gun`, a column a moment after the shot, fired level along +x as a client fires its own: from
 * the shooter's eye, through the gun's sight at its least and most zoom, and from 14 m to the side, which frames its
 * first 24 m. With `wall`, a wall stands that many metres ahead, so the bolt is seen to end on it.
 */
export function boltSheet(view: ProvingView, w: number, h: number, moments: readonly number[], only = -1, site: readonly number[] | null = null, gun = "core:rifle_plasma", wall = 0): Sheet {
  const { scene, cam, remote, hf, raster, reg } = view;
  remote.count = 0;
  const weapon = reg.index.get(gun);
  const def = weapon === undefined ? null : (reg.defs[weapon] as ItemDef | null);
  const ammo = reg.index.get(def?.weapon?.ammo?.[0] ?? "") ?? 0;
  if (weapon === undefined || !(reg.ammoBoltSize[ammo]! > 0)) throw new Error(`--gun takes a gun that fires a bolt of light, not "${gun}"`);
  const optic = def!.optic;
  // Beside a grass bank, with 100 m clear ahead: the bolt is seen against the grass from the eye and from the side.
  const [x0, z0] = site !== null ? [site[0]!, site[1]!] : [160, 472];
  const y0 = hf.heightAt(x0, z0);
  const world = { hf, structs: view.structs, nodes: view.nodes.store } as CollisionWorld;
  if (wall > 0) for (const up of [1.5, 4.5]) for (let side = -3; side <= 3; side += 3) view.structs.add(reg.index.get("core:wall")!, x0 + wall, y0 + up, z0 + side, 16384, 0, 1);
  const shots = new Shots(reg, view.pack);
  scene.shots = shots;
  const state = new AnimState();
  state.setMotion(0, 0, Math.PI / 2, 0);
  state.setAction(ACT_NONE, def!.weapon!.hold === "pistol" ? HOLD_PISTOL : HOLD_RIFLE, -100);
  const gear = new Uint16Array(GEAR_COUNT);
  gear[GEAR_HELD] = weapon;
  const own: OwnBody = { kind: reg.index.get("core:survivor")!, x: x0, y: y0, z: z0, yaw: Math.PI / 2, state, tick: 0, firstPerson: true, colors: new Uint8Array(6), look: null, gear, id: 2048 };
  scene.own = own;
  const base = cam.fovY;
  const rows = [
    { name: "from the shooter's eye", zoom: 1, side: false },
    ...(optic ? [optic.min, opticMost(optic)].map((zoom) => ({ name: `through its sight at ${zoom}x`, zoom, side: false })) : []),
    { name: "from 14 m to the side", zoom: 1, side: true },
  ].filter((_, k) => only < 0 || k === only);
  const [W, H] = [w * moments.length, h * rows.length];
  const pixels = new Uint8ClampedArray(W * H * 4);
  const lines: string[] = [];
  const head = [0, 0, 0];
  /** One frame: the shots stepped to now, and the scene built with them. */
  const frame = (): void => {
    own.tick = remote.tick = (scene.now * TICK_RATE) / 1000;
    shots.step(world, remote, remote.tick, scene.now);
    scene.shotTick = remote.tick;
    raster.take(scene.build(cam, remote));
  };
  rows.forEach((r, row) => {
    own.firstPerson = !r.side;
    cam.aspect = w / h;
    cam.fovY = r.zoom > 1 ? zoomed(base, r.zoom) : base;
    cam.zoom = r.zoom;
    [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = r.side ? [x0 + 11.5, y0 + EYE, z0 - 14, 0, 0] : [x0, y0 + EYE, z0, Math.PI / 2, 0];
    for (let k = 0; k < 4; k++) {
      scene.now += 1000 / 60;
      frame();
    }
    // Fired in a frame a quarter of a tick past a whole one, as a client at sixty frames a second makes its own shot on
    // average: its flight is flown that tick at once, so it is a tick and a quarter ahead of its picture as it leaves.
    const from = (scene.now = (Math.floor((scene.now * TICK_RATE) / 1000) + 1.25) * (1000 / TICK_RATE));
    // The shot as a session hands a client its own: from the eye, level, with no cone. Its first frame is drawn at once.
    const fired = [{ x: x0, y: y0 + EYE, z: z0, yaw: 16384, pitch: 0, cone: 0, seed: 1, ammo, weapon, draw: 1 }];
    shots.absorb({ own: { x: x0, y: y0, z: z0, kind: own.kind, stance: 0, seat: 0 }, events: [], fired } as unknown as ClientSession, world, from);
    frame();
    moments.forEach((ms, col) => {
      while (scene.now < from + ms - 1e-6) {
        scene.now = Math.min(from + ms, scene.now + 1000 / 60);
        frame();
      }
      raster.render(scene.packet);
      const color = raster.color;
      if (r.zoom > 1 && optic) {
        // The sight's lens and posts alone, as the HUD draws them.
        const ui = new UiFrame(), hud = new HudModel();
        ui.begin(w / h);
        [hud.scope, hud.sightShare] = [true, windowShare(optic, r.zoom)];
        SIGHT.build!(ui, hud, { W: ui.width, H: ui.height } as HudLayout);
        drawUi(color, w, h, ui);
      } else if (!r.side) {
        // A plain cross where the shot is aimed.
        for (let k = -5; k <= 5; k++) if (Math.abs(k) > 1) for (const [px, py] of [[w / 2 + k, h / 2], [w / 2, h / 2 + k]] as const) color.set([255, 255, 255, 255], (Math.floor(py) * w + Math.floor(px)) * 4);
      }
      for (let py = 0; py < h; py++) pixels.set(color.subarray(py * w * 4, (py + 1) * w * 4), ((row * h + py) * W + col * w) * 4);
      label(pixels, W, `${ms} ms`, col * w + 6, row * h + 6);
      const bore = shots.flying[0]?.bore;
      if (!bore) lines.push(`${r.name} ${String(ms).padStart(4)} ms: the bolt has ended`);
      else {
        plasmaPoint(bore, bore.at, head);
        const ahead = head[0]! - x0, off = Math.hypot(head[1]! - (y0 + EYE), head[2]! - z0);
        const px = (off / ahead / Math.tan(cam.fovY / 2)) * (h / 2);
        lines.push(`${r.name} ${String(ms).padStart(4)} ms: head ${ahead.toFixed(2)} m ahead of the eye, ${off.toFixed(3)} m off the aim${r.side ? "" : `, ${px.toFixed(1)} px from the cross`}`);
      }
    });
    // The next row begins once this bolt is gone.
    for (let k = 0; k < 120 && shots.flying.length + shots.bursts.length + shots.flashes.length > 0; k++) {
      scene.now += 1000 / 60;
      frame();
    }
    label(pixels, W, `${r.name}, ${scene.assets.tier.name}`, 6, (row + 1) * h - 22);
  });
  [cam.fovY, cam.zoom] = [base, 1];
  return { width: W, height: H, pixels, lines };
}

/** `bun run snap -- --blast LOOK`, `-- --rocket` and `-- --bolt`: the sheet as a PNG, and what each frame held. `provingView` is snap.ts's. */
export function blastSnap(args: readonly string[], arg: (name: string) => string | undefined, provingView: (width: number, height: number) => ProvingView): void {
  const [w, h] = (arg("size") ?? "400x300").split("x").map(Number) as [number, number];
  const view = provingView(w, h);
  view.scene.assets.tier = tierOf(arg("graphics") ?? "medium");
  view.scene.viewHeight = h;
  if (arg("hour") !== undefined) view.scene.hour = Number(arg("hour"));
  const t0 = performance.now();
  const rocket = args.includes("--rocket"), bolt = args.includes("--bolt");
  const look = arg("blast") ?? "rocket", surface = arg("surface") ?? "ground";
  const site = arg("site")?.split(",").map(Number) ?? null;
  const sheet = bolt
    ? boltSheet(view, w, h, (arg("at") ?? "0,12,24,36,48,96").split(",").map(Number), Number(arg("view") ?? -1), site, arg("gun") ?? "core:rifle_plasma", Number(arg("wall") ?? 0))
    : rocket
      ? rocketSheet(view, w, h, (arg("at") ?? "100,500,1500,3000,4200").split(",").map(Number), Number(arg("view") ?? -1), site)
      : blastSheet(view, w, h, look, surface, arg("made") ?? "stone", (arg("at") ?? "40,150,400,1000,2500").split(",").map(Number), Number(arg("seeds") ?? 3), Number(arg("far") ?? 16), site);
  const tier = view.scene.assets.tier.name;
  const out = resolve(arg("out") ?? (bolt ? `artifacts/blasts/bolt-${tier}.png` : rocket ? `artifacts/blasts/rocket-${tier}.png` : `artifacts/blasts/${look}-${surface}-${tier}.png`));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePng(sheet.width, sheet.height, sheet.pixels));
  console.log(out);
  for (const line of sheet.lines) console.log(line);
  console.log(`${sheet.width}x${sheet.height}  ${(performance.now() - t0).toFixed(0)} ms`);
}
