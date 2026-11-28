// The teleporter's pad as players judge its boarding ring (tools/pack/teleporter.ts): unpowered and powered, by day and by
// night, quiet and with a charge's show running, from a survivor at the rim, from behind a rex ridden up to the edge, from
// 60 m off standing and in a saddle, and from 100 m off flying. The pad stands on the proving ground flattened under it, with a survivor and the rex at its edge.
//
//   bun run snap -- --pad [--graphics high] [--size 480x300] [--out FILE]   the software rasterizer's sheet
//   tools/snap/gpu-devices.ts pad                                          the same cells on the card

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PAD, PAD_FLOOR } from "../../content/items/teleporter.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { TeleportPass } from "../../client/core/render/passes/teleports.ts";
import { Shows } from "../../client/core/teleport/show.ts";
import "../../client/core/teleport-late.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { TP_BEGIN, TP_LOOK_PAD, teleportMessage } from "../../shared/net/teleport.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import type { ProvingView } from "../snap.ts";
import { label } from "../snap.ts";
import { encodePng } from "./png.ts";

/** The pad's middle on the plaza's open south-west, clear of the test pieces, the bowl and the trees. */
export const PAD_AT = { x: 215, z: 195 };
/** The charge's tick a show is drawn at: the rim lights chasing and the clock's ring part way in. */
const SHOW_AT = 50_000;
const SHOW_U = -40;

/** Flattens the ground under and round the pad to its middle's height, as a builder levels a yard. */
export function flattenForPad(hf: Heightfield): void {
  const g = hf.heightAt(PAD_AT.x, PAD_AT.z);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) {
    const d = Math.hypot(i * hf.cell - PAD_AT.x, j * hf.cell - PAD_AT.z);
    if (d < 24) hf.setSample(i, j, g);
    else if (d < 40) hf.setSample(i, j, g + (hf.heightAt(i * hf.cell, j * hf.cell) - g) * ((d - 24) / 16));
  }
}

export interface PadCell {
  row: string;
  col: string;
  powered: boolean;
  hour: number;
  show: boolean;
  look: "projector" | "rim" | "rider" | "60 m" | "60 m up" | "100 m up";
}

const ROWS = [
  { row: "off, day", powered: false, hour: 11, show: false },
  { row: "on, day", powered: true, hour: 11, show: false },
  { row: "on, day, show", powered: true, hour: 11, show: true },
  { row: "off, night", powered: false, hour: 23, show: false },
  { row: "on, night", powered: true, hour: 23, show: false },
  { row: "on, night, show", powered: true, hour: 23, show: true },
] as const;
const LOOKS = ["projector", "rim", "rider", "60 m", "60 m up", "100 m up"] as const;
const NAMES: Record<PadCell["look"], string> = { projector: "at the projector", rim: "at the rim", rider: "rex at the edge", "60 m": "60 m, eye", "60 m up": "60 m, saddle", "100 m up": "100 m, 25 m up" };

/** Every cell of the sheet, row by row. */
export function padCells(): PadCell[] {
  return ROWS.flatMap((r) => LOOKS.map((look) => ({ ...r, look, col: NAMES[look] })));
}

/** The pad, its bodies and its show, set in a proving view; `cell` puts the pad and the eye where a cell wants them. */
export class PadStage {
  private readonly view: ProvingView;
  private ref = -1;
  private readonly floor: number;
  private readonly pass: TeleportPass;
  private readonly shows = new Shows();
  private showing = false;

  constructor(view: ProvingView) {
    this.view = view;
    this.floor = view.hf.heightAt(PAD_AT.x, PAD_AT.z) + PAD.deck;
    this.pass = new TeleportPass(view.scene.assets, view.reg, this.shows);
    view.scene.teleportPass = this.pass;
    view.scene.characters.stretch = this.pass.stretchRows;
    const m = teleportMessage();
    m.op = TP_BEGIN; m.id = 1; m.look = TP_LOOK_PAD; m.at = SHOW_AT; m.charge = 120; m.count = 2; m.radius = PAD.radius; m.name = "North Ridge";
    Object.assign(m.from, { x: PAD_AT.x, y: this.floor, z: PAD_AT.z, yaw: 0 });
    Object.assign(m.to, { x: PAD_AT.x + 400, y: this.floor, z: PAD_AT.z + 400, yaw: 0 });
    this.shows.read(m, SHOW_AT - 120);
  }

  /** Sets the pad of the cell's kind, the hour, the bodies and the eye. The tick the frame is to be built at. */
  cell(c: PadCell): number {
    const { view } = this, { structs, reg, cam, scene, hf } = view;
    if (this.ref >= 0) structs.remove(this.ref);
    const kind = reg.index.get(c.powered ? "core:teleporter_large_on" : "core:teleporter_large")!;
    this.ref = structs.add(kind, PAD_AT.x, this.floor - PAD_FLOOR, PAD_AT.z, 0, 7, 15000);
    scene.hour = c.hour;
    this.showing = c.show;
    this.bodies();
    const at = (r: number, deg: number): [number, number] => [PAD_AT.x + Math.sin((deg * Math.PI) / 180) * r, PAD_AT.z + Math.cos((deg * Math.PI) / 180) * r];
    const aim = (x: number, y: number, z: number): void => {
      cam.yaw = Math.atan2(x - cam.x, z - cam.z);
      cam.pitch = Math.atan2(y - cam.y, Math.hypot(x - cam.x, z - cam.z));
    };
    if (c.look === "projector") {
      [cam.x, cam.z] = [PAD_AT.x + 2.65, PAD_AT.z - 14.7];
      cam.y = hf.heightAt(cam.x, cam.z) + 1.62;
      aim(PAD_AT.x, this.floor + 0.1, PAD_AT.z - 12.6);
    } else if (c.look === "rim") {
      // On the bevel south-west of the middle, looking along the ring as it curves away toward the rex.
      [cam.x, cam.z] = at(13.2, -150);
      cam.y = hf.heightAt(cam.x, cam.z) + 0.12 + 1.62;
      const [tx, tz] = at(10.5, -100);
      aim(tx, this.floor, tz);
    } else if (c.look === "rider") {
      // A rider's chase view: behind and over the rex, which stands just inside the ring to the west facing along it.
      const [rx, rz] = at(9.2, -90);
      [cam.x, cam.z] = [rx + 3.5, rz - 10];
      cam.y = this.floor + 7.5;
      aim(rx - 1, this.floor, rz + 3);
    } else {
      const d = c.look === "100 m up" ? 100 : 60;
      [cam.x, cam.z] = at(d, 90);
      cam.y = hf.heightAt(cam.x, cam.z) + (c.look === "60 m" ? 1.7 : c.look === "60 m up" ? 6.5 : 25);
      aim(PAD_AT.x, this.floor + 0.5, PAD_AT.z);
    }
    return c.show ? SHOW_AT + SHOW_U : SHOW_AT - 4000;
  }

  /** Sets the show's clocks to `tick`, the frame's. */
  at(tick: number): void {
    this.view.remote.tick = this.pass.tick = this.pass.ownTick = tick;
    this.view.scene.teleportPass = this.showing ? this.pass : null;
  }

  /** A survivor at the rim, two inside, and the rex with its rider just inside the ring, facing along it. */
  private bodies(): void {
    const { remote: r, reg } = this.view, st = new AnimState();
    r.count = 0;
    const put = (id: number, kind: string, x: number, z: number, yaw: number): number => {
      const n = r.count++;
      r.id[n] = id; r.kind[n] = reg.index.get(kind)!;
      r.x[n] = x; r.y[n] = this.floor; r.z[n] = z; r.yaw[n] = yaw;
      r.flags[n] = 1; r.cue[n] = 0; r.seat[n] = 0; r.hasLook[n] = 0; r.span[n] = 0; r.grown[n] = 0;
      st.unpack(0);
      st.grounded = true;
      r.anim[n] = st.pack();
      return n;
    };
    const deg = (d: number): number => (d * Math.PI) / 180;
    put(3001, "core:survivor", PAD_AT.x + Math.sin(deg(-120)) * 11.3, PAD_AT.z + Math.cos(deg(-120)) * 11.3, deg(60));
    put(3002, "core:survivor", PAD_AT.x - 2.5, PAD_AT.z + 1.5, deg(200));
    put(3003, "core:survivor", PAD_AT.x + 3.2, PAD_AT.z - 2, deg(30));
    // The rex at 9.2 m west, facing north along the ring: its flank 1.45 m from its middle, its head ahead.
    const rx = PAD_AT.x + Math.sin(deg(-90)) * 9.2, rz = PAD_AT.z;
    const rex = put(3010, "core:rex", rx, rz, 0);
    const rider = put(3011, "core:survivor", rx, rz, 0);
    r.seat[rider] = r.id[rex]! + 1;
    st.unpack(0);
    st.stance = 1;
    r.anim[rider] = st.pack();
  }
}

/** `bun run snap -- --pad`: the sheet as the rasterizer draws it, under var/look. */
export function padSnap(arg: (name: string) => string | undefined, provingView: (width: number, height: number, shape: (hf: Heightfield) => void) => ProvingView): void {
  const [w, h] = (arg("size") ?? "480x300").split("x").map(Number) as [number, number];
  const view = provingView(w, h, flattenForPad);
  view.scene.assets.tier = tierOf(arg("graphics") ?? "medium");
  view.scene.viewHeight = h;
  view.cam.aspect = w / h;
  const stage = new PadStage(view);
  const cells = padCells();
  const cols = LOOKS.length, rows = cells.length / cols;
  const W = w * cols, H = h * rows;
  const pixels = new Uint8ClampedArray(W * H * 4);
  cells.forEach((c, i) => {
    const t = stage.cell(c);
    for (let k = 3; k >= 0; k--) {
      view.scene.now = t * (1000 / 30) - k * 33;
      stage.at(t - k);
      const p = view.scene.build(view.cam, view.remote);
      if (k === 0) view.raster.render(p);
      else view.raster.take(p);
    }
    const col = i % cols, row = Math.floor(i / cols);
    for (let py = 0; py < h; py++) pixels.set(view.raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((row * h + py) * W + col * w) * 4);
    label(pixels, W, `${c.row}: ${c.col}`, col * w + 6, row * h + 6, 1);
  });
  const out = resolve(arg("out") ?? `var/look/pad-${view.scene.assets.tier.name}.png`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePng(W, H, pixels));
  console.log(out);
}
