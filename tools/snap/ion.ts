// The ground sheets follow the warning and beam. The high-tier sky sheets follow the wave after impact.
//   bun run snap -- --ion [--tiers high,lowpoly] [--hours 12,23] [--size 480x270] [--radius 10] [--out var/ion-look]

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { ionOf } from "../../client/core/ion.ts";
import { reliefOf, showIon, type IonShown } from "../../client/core/ion-part.ts";
import { BASE_FOV, DOWN, satEye } from "../../client/core/render/sat-eye.ts";
import { ClientSession } from "../../client/core/session.ts";
import { BURST_LOOKS } from "../../shared/content/kinds/weapons.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { KEY_BYTES } from "../../shared/net/protocol.ts";
import { SURFACE_GROUND, blastSeed } from "../../shared/net/rockets.ts";
import { tellStrike, tellWarn } from "../../tests/fixtures/ion.ts";
import type { ProvingView } from "../snap.ts";
import { label } from "../snap.ts";
import { encodePng } from "./png.ts";

const AT = { x: 254, z: 256 };
const WARNING = 12, ID = 17;
const SECONDS = [0, 6, 11.5, WARNING + 0.05, WARNING + 0.2, WARNING + 0.5] as const;
interface View {
  name: string;
  distance: number;
  pitch: number;
  fromHorizon?: boolean;
  moments: readonly number[];
}

const VIEWS: readonly View[] = [
  { name: "30 m", distance: 30, pitch: 0.26, moments: SECONDS },
  { name: "300 m", distance: 300, pitch: 0.12, moments: SECONDS },
  { name: "Inside, 4 m", distance: 4, pitch: 0.08, moments: [SECONDS[2]] },
  { name: "30 m, looking up", distance: 30, pitch: 1.25, moments: [SECONDS[4]] },
  { name: "Sky eye", distance: 0, pitch: DOWN, moments: [SECONDS[4]] },
];
const SKY_MOMENTS = [WARNING + 0.2, WARNING + 0.6, WARNING + 1.5];
const SKY_VIEWS: readonly View[] = [
  { name: "300 m, +20 deg", distance: 300, pitch: Math.PI / 9, fromHorizon: true, moments: SKY_MOMENTS },
  { name: "30 m, looking up", distance: 30, pitch: 1.25, moments: SKY_MOMENTS },
];

interface Sheet {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

/** Three moments fill each row. The labels give the camera's position and time since impact or until it. */
export function ionSheet(view: ProvingView, w: number, h: number, radius: number, views = VIEWS): Sheet {
  const { scene, cam, remote, hf, raster } = view;
  const s = new ClientSession({ open: false, send: () => {}, close: () => {}, onMessage: null, onClose: null }, { name: "ion", key: new Uint8Array(KEY_BYTES), registry: view.reg, resolveMap: () => null });
  const y = hf.heightAt(AT.x, AT.z), eye = satEye(200, w / h);
  const caption = 21, rowHeight = h + caption, W = w * 3;
  const rows = Math.ceil(views.reduce((n, v) => n + v.moments.length, 0) / 3), H = rowHeight * rows;
  const pixels = new Uint8ClampedArray(W * H * 4);
  new Uint32Array(pixels.buffer).fill(0xff1a1614);
  const shown: IonShown = { strikes: ionOf(s).strikes, tick: 0, relief: new Map() };
  showIon(scene, shown);
  cam.aspect = w / h;
  const frame = (ms: number, elapsed: number): void => {
    scene.now = ms;
    remote.tick = shown.tick = 30 + elapsed * TICK_RATE;
    raster.take(scene.build(cam, remote));
  };
  let tile = 0;
  for (const { name, distance, pitch, fromHorizon, moments } of views) {
    scene.eye = distance === 0;
    if (scene.eye) {
      [cam.x, cam.z, cam.y, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [AT.x, AT.z, y + eye.height, 0, DOWN, eye.fovY, eye.zoom];
    } else {
      cam.yaw = distance === 300 ? Math.PI / 5 : 0.78;
      cam.x = AT.x - distance * Math.sin(cam.yaw);
      cam.z = AT.z - distance * Math.cos(cam.yaw);
      cam.y = hf.heightAt(cam.x, cam.z) + 1.7;
      cam.pitch = fromHorizon ? pitch : pitch + Math.atan2(y + 1.7 - cam.y, distance);
      [cam.fovY, cam.zoom] = [BASE_FOV, 1];
    }
    // Each view gets an identical strike clock and enough time for the previous blast to end.
    const start = scene.now + 8000;
    tellWarn(s, ID, AT.x, y, AT.z, 30, WARNING * TICK_RATE, radius);
    shown.relief!.set(ID, reliefOf(hf, shown.strikes[0]!));
    for (let i = 8; i >= 0; i--) frame(start - i * 1000 / 60, 0);
    let blastFrame = -1;
    for (const seconds of moments) {
      if (seconds < WARNING) frame(start + seconds * 1000, seconds);
      else {
        if (blastFrame < 0) {
          tellStrike(s, ID, AT.x, y, AT.z, 30 + WARNING * TICK_RATE, radius);
          scene.blasts.burst(BURST_LOOKS.indexOf("energy"), AT.x, y, AT.z, 0, 1, 0, radius, SURFACE_GROUND, 0, blastSeed(ID, AT.x, y, AT.z), start + WARNING * 1000);
        }
        const last = Math.round((seconds - WARNING) * 60);
        while (blastFrame < last) {
          blastFrame++;
          const t = WARNING + blastFrame / 60;
          frame(start + t * 1000, t);
        }
      }
      raster.drawFrame(scene.packet);
      const x = (tile % 3) * w, top = Math.floor(tile / 3) * rowHeight;
      tile++;
      for (let py = 0; py < h; py++) pixels.set(raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((top + py) * W + x) * 4);
      const time = seconds < WARNING ? `warning ${WARNING - seconds} s left` : `strike +${(seconds - WARNING).toFixed(2)} s`;
      label(pixels, W, `${name}  /  ${time}`, x + 4, top + h + 4, w >= 390 ? 2 : 1);
    }
  }
  scene.eye = false;
  showIon(scene, null);
  return { width: W, height: H, pixels };
}

export function ionSnap(arg: (name: string) => string | undefined, provingView: (width: number, height: number) => ProvingView): void {
  const [w, h] = (arg("size") ?? "480x270").split("x").map(Number) as [number, number];
  const out = resolve(arg("out") ?? "var/ion-look");
  const radius = Number(arg("radius") ?? 10);
  mkdirSync(out, { recursive: true });
  for (const tier of (arg("tiers") ?? "high,lowpoly").split(",")) {
    for (const hour of (arg("hours") ?? "12,23").split(",").map(Number)) {
      const view = provingView(w, h);
      [view.scene.assets.tier, view.scene.viewHeight, view.scene.hour] = [tierOf(tier), h, hour];
      for (const views of tier === "high" ? [VIEWS, SKY_VIEWS] : [VIEWS]) {
        const sheet = ionSheet(view, w, h, radius, views);
        const light = hour < 6 || hour > 19 ? "night" : "day";
        const file = join(out, `ion-${tier}-${views === SKY_VIEWS ? "sky-" : ""}${light}.png`);
        writeFileSync(file, encodePng(sheet.width, sheet.height, sheet.pixels));
        console.log(`${file}  ${sheet.width}x${sheet.height}px`);
      }
    }
  }
}
