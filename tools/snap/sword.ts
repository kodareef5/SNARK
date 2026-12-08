// The Rex's sword blows as a client draws them: the arc along the blade, the glint, the mark in the ground and their
// light, on the proving ground, with no server. A sheet for each tier, hour and move: a row a view, a tile a tick of
// the blow. The moves are the string's cuts, `slice`, `back` and `finish`, and the `spin`.
//
//   bun tools/snap/sword.ts [--tiers high,lowpoly] [--hours 12,23] [--moves slice,back,finish,spin] [--size 480x300]
//       [--views rider,side,front] [--ticks 9,10.5,12] [--right] [--timed] [--off] [--out var/sword-look]
//
// `--right` starts each cut with the blade out the right. `--timed` draws each cut as one chained in time, the last
// as a perfect one. `--off` draws the same with the arcs off (passes.ts "arcs"), for a before and after.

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
import { CUT_JOINED, POWER_HEIGHT_SHIFT, POWER_PERFECT, wieldBits } from "../../shared/sim/wield.ts";
import { label, provingView, type ProvingView } from "../snap.ts";
import { encodePng } from "./png.ts";

const AT = { x: 254, z: 256 };
const REX = 2048, SWORD = 2049;
/** The string's cuts by name, as the step each is. */
const STEPS: Readonly<Record<string, number>> = { slice: 1, back: 2, finish: 3 };
/** The ticks of the spin drawn, where none are named. A cut's are taken from its timing. */
const SPIN = [33, 37, 41, 46, 52, 57, 61, 66];
/** A view: where the eye is from the Rex, by its facing, and how far it looks down. */
const VIEWS: Readonly<Record<string, { back: number; side: number; up: number; at: number }>> = {
  // Behind and over the Rex, as its rider's view is.
  rider: { back: 12, side: 0, up: 7.5, at: 4 },
  side: { back: -3, side: 30, up: 7, at: 4 },
  front: { back: -17, side: 9, up: 5, at: 4 },
  // Close by its right shoulder, for a look at the arc from near.
  near: { back: -7, side: 11, up: 3.5, at: 3.5 },
};

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);

/** One sheet: `move` on `view`'s ground, a row for each of `views`, a tile for each of `ticks`. */
function swordSheet(view: ProvingView, w: number, h: number, move: string, views: readonly string[], named: readonly number[] | undefined, right: boolean, timed: boolean, off: boolean): { width: number; height: number; pixels: Uint8ClampedArray } {
  const { scene, cam, remote, hf, raster, reg } = view;
  const kind = reg.index.get("core:rex")!, lying = reg.index.get("core:greatsword_lying")!, wield = reg.wield[kind]!;
  // A cut's word: its step and side, and for a timed one that it joined, the last cut perfect. Its ticks run from its
  // glint or two ticks before its blow to after its light has gone.
  const step = STEPS[move] ?? 0, string = wield.actions.wield!.string, t = step ? string[step - 1]!.timing : null;
  const power = step | (timed && step > 1 ? (CUT_JOINED << POWER_HEIGHT_SHIFT) | (step === string.length ? POWER_PERFECT : 0) : 0);
  const word = step ? wieldBits(right ? 1 : 0, power) : 0, first = t ? Math.min(t.glints?.[0] ?? Infinity, t.hit![0] - 2) : 0;
  const ticks = named ?? (t ? [...new Set([first, first + 2.5, t.hit![0], t.hit![0] + 1, t.hit![0] + 2, t.hit![0] + 3, t.hit![1] + 0.5, t.hit![1] + 3, t.hit![1] + 6])].sort((a, b) => a - b) : SPIN);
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
      st.setAction(step ? ACT_SWING : ACT_RELOAD, HOLD_WIELD, from);
      st.pitch = word;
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
      for (const move of (arg("moves") ?? "slice,back,finish,spin").split(",")) {
        const view = provingView(w, h), right = args.includes("--right"), timed = args.includes("--timed");
        [view.scene.assets.tier, view.scene.viewHeight, view.scene.hour] = [tierOf(tier), h, hour];
        const sheet = swordSheet(view, w, h, move, (arg("views") ?? "rider,side,front").split(","), arg("ticks")?.split(",").map(Number), right, timed, off);
        const file = join(out, `sword-${move}-${tier}-${hour < 6 || hour > 19 ? "night" : "day"}${right ? "-right" : ""}${timed ? "-timed" : ""}${off ? "-off" : ""}.png`);
        writeFileSync(file, encodePng(sheet.width, sheet.height, sheet.pixels));
        console.log(`${file}  ${sheet.width}x${sheet.height}px`);
      }
    }
  }
}
