// A body turning where it stands as a sheet of moments: a row seen from the front and a little to one side, a row from
// above, a column every few frames of a turn and the settling after it (client/core/render/planted.ts).
// `bun tools/snap.ts --turn survivor|trike|rex` writes it. --by DEGREES is the turn, --over SECONDS how long it takes,
// --columns N and --every FRAMES space the moments, --size WxH is a tile, --far METRES the camera's distance.

import { AnimState } from "../../shared/anim/pose.ts";
import { STANCE_STAND } from "../../shared/sim/character.ts";
import { settle, type ProvingView } from "../snap.ts";

export interface TurnSheet {
  /** A kind's name in the core content, without its "core:". */
  what: string;
  /** Radians it turns to its left, and the seconds the turn takes. */
  by: number;
  over: number;
  columns: number;
  /** Frames at 60 a second between moments. */
  every: number;
  far: number;
  width: number;
  height: number;
}

const START = 4000;

/** Draws the sheet into `pixels`, `columns` tiles wide and two high. `view` is `width` by `height`. */
export function turnSheet(view: ProvingView, o: TurnSheet, pixels: Uint8ClampedArray): void {
  const r = view.remote, cam = view.cam, kind = view.reg.index.get(`core:${o.what}`)!;
  const st = new AnimState();
  const x = 256, z = 228, y = view.hf.heightAt(x, z), from = Math.PI;
  st.grounded = true;
  st.mode = 1;
  st.stance = STANCE_STAND;
  const W = o.width * o.columns, frames = o.columns * o.every, turnFrames = Math.max(1, Math.round(o.over * 60));
  for (let row = 0; row < 2; row++) {
    // From the front and a little to its right, then from above.
    const around = row === 0 ? 0.5 : 0, up = row === 0 ? 0.25 : 1.35;
    cam.x = x + Math.sin(around) * Math.cos(up) * o.far;
    cam.z = z - Math.cos(around) * Math.cos(up) * o.far;
    cam.y = y + 0.9 + Math.sin(up) * o.far;
    cam.yaw = -around;
    cam.pitch = -up;
    cam.fovY = 0.45;
    r.count = 1;
    r.id[0] = 1024;
    r.kind[0] = kind;
    r.x[0] = x;
    r.y[0] = y;
    r.z[0] = z;
    r.flags[0] = 1;
    r.anim[0] = st.pack();
    // Seen afresh long after the row before, squared up.
    r.tick = START + row * 1000;
    r.yaw[0] = from;
    settle(view);
    for (let n = 0; n <= frames; n++) {
      r.tick = START + row * 1000 + n / 2;
      const k = Math.min(1, n / turnFrames);
      r.yaw[0] = from + o.by * k * k * (3 - 2 * k);
      view.scene.now += 1000 / 60;
      const p = view.scene.build(cam, r);
      if (n % o.every !== 0 || n / o.every >= o.columns) continue;
      view.raster.render(p);
      const c = n / o.every, at = view.raster.color;
      for (let py = 0; py < o.height; py++) pixels.set(at.subarray(py * o.width * 4, (py + 1) * o.width * 4), ((row * o.height + py) * W + c * o.width) * 4);
    }
  }
}
