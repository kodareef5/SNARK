// The Rex's sword blows as a client draws them: the arc along the blade, the mark in the ground and their light, on the
// proving ground, with no server. A sheet for each tier, hour and move: a row a view, a tile a tick of the blow.
//
//   bun tools/snap/sword.ts [--tiers high,lowpoly] [--hours 12,23] [--moves chop,spin] [--size 480x300]
//       [--views rider,side,front] [--ticks 41,44,46] [--off] [--out var/sword-look]
//
// `--off` draws the same with the arcs off (passes.ts "arcs"), for a before and after.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import "../../client/core/heavy-late.ts";
import { HeavyPass } from "../../client/core/render/passes/heavy.ts";
import { WieldShow } from "../../client/core/wield-late.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { heldOf, heldRest } from "../../shared/sim/heavy.ts";
import { ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { label, provingView, type ProvingView } from "../snap.ts";
import { encodePng } from "./png.ts";

const AT = { x: 254, z: 256 };
const REX = 2048, SWORD = 2049;
/** The ticks of each blow drawn, where none are named. */
const TICKS: Readonly<Record<string, readonly number[]>> = { chop: [41, 43, 44.5, 46, 48, 51], spin: [33, 37, 41, 46, 52, 57, 61, 66] };
/** A view: where the eye is from the Rex, by its facing, and how far it looks down. */
const VIEWS: Readonly<Record<string, { back: number; side: number; up: number; at: number }>> = {
  // Behind and over the Rex, as its rider's view is.
  rider: { back: 12, side: 0, up: 7.5, at: 4 },
  side: { back: -3, side: 30, up: 7, at: 4 },
  front: { back: -17, side: 9, up: 5, at: 4 },
};

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);

/** One sheet: `move` on `view`'s ground, a row for each of `views`, a tile for each of `ticks`. */
function swordSheet(view: ProvingView, w: number, h: number, move: string, views: readonly string[], ticks: readonly number[], off: boolean): { width: number; height: number; pixels: Uint8ClampedArray } {
  const { scene, cam, remote, hf, raster, reg } = view;
  const kind = reg.index.get("core:rex")!, lying = reg.index.get("core:greatsword_lying")!, wield = reg.wield[kind]!;
  const y = hf.heightAt(AT.x, AT.z), facing = 0.5;
  const pass = (scene.heavyPass ??= new HeavyPass(reg, scene.assets, scene.characters)) as HeavyPass;
  const show = (pass.show ??= new WieldShow());
  show.attach(scene);
  show.arcs.on = !off;
  // The Rex, and the sword in its jaws: where the sword's own row is matters little, as it is drawn at the jaws.
  const st = new AnimState(), anim = scene.characters.creature(kind)!, rest = heldRest(anim, heldOf(anim, wield.def)!, new Float64Array(12));
  remote.count = 2;
  const rows: readonly (readonly [number, number, number])[] = [[REX, kind, 0], [SWORD, lying, REX + 1]];
  rows.forEach(([id, k, seat], n) => {
    remote.id[n] = id;
    remote.kind[n] = k;
    remote.x[n] = AT.x;
    remote.y[n] = y + (n === 1 ? rest[1]! : 0);
    remote.z[n] = AT.z;
    remote.yaw[n] = facing;
    remote.flags[n] = 1;
    remote.seat[n] = seat;
    remote.span[n] = remote.grown[n] = 0;
  });
  st.held = true;
  remote.cue[1] = st.packCue();
  remote.cue[0] = 0;
  const caption = 21, rowHeight = h + caption, W = w * ticks.length, H = rowHeight * views.length;
  const pixels = new Uint8ClampedArray(W * H * 4);
  new Uint32Array(pixels.buffer).fill(0xff1a1614);
  cam.aspect = w / h;
  const s = Math.sin(facing), c = Math.cos(facing);
  views.forEach((name, row) => {
    const v = VIEWS[name]!;
    // `back` metres behind the Rex and `side` to its right, looking at a point `at` metres over its feet.
    cam.x = AT.x - s * v.back + c * v.side;
    cam.z = AT.z - c * v.back - s * v.side;
    cam.y = y + v.up;
    cam.yaw = Math.atan2(AT.x + s * 2 - cam.x, AT.z + c * 2 - cam.z);
    cam.pitch = Math.atan2(y + v.at - cam.y, Math.hypot(AT.x - cam.x, AT.z - cam.z));
    // The blow from its start, each frame a sixtieth of a second, so a mark is as old in a tile as it would be in play.
    const start = scene.now + 6000, from = 1000;
    let frame = 0;
    const draw = (tick: number, shoot: boolean): void => {
      scene.now = start + (tick * 1000) / 30;
      remote.tick = from + tick;
      st.held = false;
      st.setAction(move === "chop" ? ACT_SWING : ACT_RELOAD, HOLD_WIELD, from);
      remote.anim[0] = st.pack();
      const packet = scene.build(cam, remote);
      if (shoot) raster.drawFrame(packet);
      else raster.take(packet);
    };
    ticks.forEach((tick, tile) => {
      for (; frame / 2 < tick - 0.25; frame++) draw(frame / 2, false);
      draw(tick, true);
      frame = Math.ceil(tick * 2) + 1;
      const x = tile * w, top = row * rowHeight;
      for (let py = 0; py < h; py++) pixels.set(raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((top + py) * W + x) * 4);
      label(pixels, W, `${move} ${name}  /  tick ${tick}`, x + 4, top + h + 4, w >= 390 ? 2 : 1);
    });
  });
  return { width: W, height: H, pixels };
}

if (import.meta.main) {
  const [w, h] = (arg("size") ?? "480x300").split("x").map(Number) as [number, number];
  const out = resolve(arg("out") ?? "var/sword-look"), off = args.includes("--off");
  mkdirSync(out, { recursive: true });
  for (const tier of (arg("tiers") ?? "high,lowpoly").split(",")) {
    for (const hour of (arg("hours") ?? "12,23").split(",").map(Number)) {
      for (const move of (arg("moves") ?? "chop,spin").split(",")) {
        const view = provingView(w, h);
        [view.scene.assets.tier, view.scene.viewHeight, view.scene.hour] = [tierOf(tier), h, hour];
        const ticks = arg("ticks")?.split(",").map(Number) ?? TICKS[move]!;
        const sheet = swordSheet(view, w, h, move, (arg("views") ?? "rider,side,front").split(","), ticks, off);
        const file = join(out, `sword-${move}-${tier}-${hour < 6 || hour > 19 ? "night" : "day"}${off ? "-off" : ""}.png`);
        writeFileSync(file, encodePng(sheet.width, sheet.height, sheet.pixels));
        console.log(`${file}  ${sheet.width}x${sheet.height}px`);
      }
    }
  }
}
