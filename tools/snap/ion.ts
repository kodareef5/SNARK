// An ion strike as a sheet (client/core/render/passes/ion.ts): its warning early and late, its beam as it comes down and
// 300 ms on, with the energy blast the server sends with it, from the ground 60 m off, from the uplink's eye straight
// down over a picture of 200 m, and from within its radius. A sheet a tier and a light, each frame drawn as a client draws it, sixty a second.
//
//   bun run snap -- --ion [--tiers medium,lowpoly] [--hours 14,23] [--size 480x270] [--radius 10] [--out var/uplink-ion]

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { ionOf } from "../../client/core/ion.ts";
import { reliefOf, showIon, type IonShown } from "../../client/core/ion-part.ts";
import { DOWN, satEye } from "../../client/core/render/sat-eye.ts";
import { ClientSession } from "../../client/core/session.ts";
import { BURST_LOOKS } from "../../shared/content/kinds/weapons.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { KEY_BYTES } from "../../shared/net/protocol.ts";
import { SURFACE_GROUND, blastSeed } from "../../shared/net/rockets.ts";
import { ionDraws, tellStrike, tellWarn } from "../../tests/fixtures/ion.ts";
import type { ProvingView } from "../snap.ts";
import { label } from "../snap.ts";
import { encodePng } from "./png.ts";

/** Where it strikes: on the proving ground's grass, a survivor six metres from its middle. */
const AT = { x: 254, z: 256 };
const WARNING = 12;
/** The moments: seconds into the warning, then milliseconds after the strike. */
const MOMENTS = [
  { name: "warning 1 s of 12", warn: 1 },
  { name: "warning 11 s of 12", warn: 11 },
  { name: "beam, 80 ms", after: 80 },
  { name: "300 ms on", after: 300 },
] as const;
const ROWS = ["from the ground, 60 m off", "from the eye, 200 m picture", "standing in it, 4 m from its middle"] as const;

interface Sheet {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  lines: string[];
}

/** One sheet: a row from each place, a column each moment, on the view's tier and hour. */
export function ionSheet(view: ProvingView, w: number, h: number, radius: number): Sheet {
  const { scene, cam, remote, hf, raster } = view;
  const s = new ClientSession({ open: false, send: () => {}, close: () => {}, onMessage: null, onClose: null }, { name: "ion", key: new Uint8Array(KEY_BYTES), registry: view.reg, resolveMap: () => null });
  const y = hf.heightAt(AT.x, AT.z), eye = satEye(200, w / h);
  const [W, H] = [w * MOMENTS.length, h * ROWS.length];
  const pixels = new Uint8ClampedArray(W * H * 4), lines: string[] = [];
  const shown: IonShown = { strikes: ionOf(s).strikes, tick: 0, relief: new Map() };
  showIon(scene, shown);
  const frame = (): void => {
    scene.now += 1000 / 60;
    remote.tick = shown.tick = (scene.now * TICK_RATE) / 1000;
    raster.take(scene.build(cam, remote));
  };
  const until = (ms: number): void => {
    while (scene.now < ms - 1e-6) frame();
  };
  ROWS.forEach((row, r) => {
    const above = r === 1;
    scene.eye = above;
    if (above) {
      [cam.x, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [AT.x + 25, AT.z - 15, 0, DOWN, eye.fovY, eye.zoom];
      cam.y = y + eye.height;
    } else if (r === 0) {
      [cam.x, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [AT.x - 8, AT.z - 60, 0.13, 0.32, 1.2217, 1];
      cam.y = hf.heightAt(cam.x, cam.z) + 1.7;
    } else {
      // Looking out past the column toward the ring as it closes.
      [cam.x, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [AT.x - 4, AT.z, 1.2, 0.15, 1.2217, 1];
      cam.y = hf.heightAt(cam.x, cam.z) + 1.7;
    }
    cam.aspect = w / h;
    for (let k = 0; k < 8; k++) frame();
    const start = scene.now, from = (start * TICK_RATE) / 1000, id = 10 + r;
    tellWarn(s, id, AT.x, y, AT.z, Math.round(from), WARNING * TICK_RATE, radius);
    shown.relief!.set(id, reliefOf(hf, ionOf(s).strikes.at(-1)!));
    const struck = Math.round(from) + WARNING * TICK_RATE, strikeMs = (struck * 1000) / TICK_RATE;
    let burst = false;
    MOMENTS.forEach((m, col) => {
      const ms = "warn" in m ? (Math.round(from) + m.warn * TICK_RATE) * (1000 / TICK_RATE) : strikeMs + m.after;
      if (!("warn" in m) && !burst) {
        // The warning's last frames, then the strike and its blast as they come.
        until(strikeMs - 1000 / 60);
        tellStrike(s, id, AT.x, y, AT.z, struck, radius);
        scene.blasts.burst(BURST_LOOKS.indexOf("energy"), AT.x, y, AT.z, 0, 1, 0, radius, SURFACE_GROUND, 0, blastSeed(id, AT.x, y, AT.z), scene.now);
        burst = true;
      }
      // Far into the warning the frames between are skipped: nothing of the strike moves but by the clock.
      if ("warn" in m) scene.now = ms - 50;
      until(ms);
      raster.render(scene.packet);
      for (let py = 0; py < h; py++) pixels.set(raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((r * h + py) * W + col * w) * 4);
      label(pixels, W, m.name, col * w + 6, r * h + 6);
      const pass = scene.ionPass!, drawn = ionDraws(scene.packet, view.pack);
      lines.push(`${row}, ${m.name}: ${pass.warnings} warnings, ${pass.strikes} strikes, ${pass.draws} draws (${drawn.map((d) => `${d.what} ${Math.abs(d.sx).toFixed(1)} m`).join(", ")})`);
    });
    label(pixels, W, `${row}, ${scene.assets.tier.name}, ${scene.hour}:00, radius ${radius} m`, 6, (r + 1) * h - 22);
    // The blast dies down before the next row.
    until(scene.now + 4000);
  });
  scene.eye = false;
  showIon(scene, null);
  return { width: W, height: H, pixels, lines };
}

export function ionSnap(arg: (name: string) => string | undefined, provingView: (width: number, height: number) => ProvingView): void {
  const [w, h] = (arg("size") ?? "480x270").split("x").map(Number) as [number, number];
  const out = resolve(arg("out") ?? "var/uplink-ion");
  const radius = Number(arg("radius") ?? 10);
  mkdirSync(out, { recursive: true });
  for (const tier of (arg("tiers") ?? "medium,lowpoly").split(",")) {
    for (const hour of (arg("hours") ?? "14,23").split(",").map(Number)) {
      const t0 = performance.now();
      const view = provingView(w, h);
      [view.scene.assets.tier, view.scene.viewHeight, view.scene.hour] = [tierOf(tier), h, hour];
      const sheet = ionSheet(view, w, h, radius);
      const file = join(out, `ion-${tier}-${hour < 6 || hour > 19 ? "night" : "day"}.png`);
      writeFileSync(file, encodePng(sheet.width, sheet.height, sheet.pixels));
      console.log(file);
      for (const line of sheet.lines) console.log("  " + line);
      console.log(`  ${sheet.width}x${sheet.height}  ${(performance.now() - t0).toFixed(0)} ms`);
    }
  }
}
