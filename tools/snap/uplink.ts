// The Tek uplink's dish (tools/pack/uplink.ts) as a survivor sees it: the dark dish and the lit one side by side, by day
// and by night, from 3 m at eye height, from 1.2 m, from above, from behind and from the side, close behind, then from 8, 20 and 45 m
// where its coarser levels are drawn. A second sheet draws each level of each dish alone, and the item's icon.
//
//   bun tools/snap/uplink.ts [--graphics high] [--size 480x300] [--out DIR] [--made tek_field] [--color 230]   PNGs under .cache/uplink
//
// --made and --color draw the dishes as though their structures had that recipe material and colour.

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CORE_CONTENT } from "../../content/core.ts";
import { DISH } from "../../content/items/uplink.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { corePackBytes } from "../../tests/fixtures/pack.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import { IconPainter } from "../pack/icons.ts";
import { UPLINK_MESH, UPLINK_MESH_LIT } from "../pack/uplink.ts";
import { label, ModelView, provingView } from "../snap.ts";
import { encodePng } from "./png.ts";

/** The middle between the two dishes, on the plaza's open south-west. */
const AT = { x: 215, z: 195 };
/** The dark dish stands this far to the west of the middle, the lit one as far east. */
const APART = 0.75;

function flatten(hf: Heightfield): void {
  const g = hf.heightAt(AT.x, AT.z);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) {
    const d = Math.hypot(i * hf.cell - AT.x, j * hf.cell - AT.z);
    if (d < 12) hf.setSample(i, j, g);
    else if (d < 24) hf.setSample(i, j, g + (hf.heightAt(i * hf.cell, j * hf.cell) - g) * ((d - 12) / 12));
  }
}

/** Where a cell's eye stands, from the middle between the dishes, and what it looks at, both heights over the ground. */
interface Look { name: string; eye: readonly [number, number, number]; at: readonly [number, number, number] }

const LOOKS: readonly Look[] = [
  { name: "3 m, eye", eye: [0, 1.7, 3], at: [0, 0.55, 0] },
  { name: "1.2 m, dark", eye: [-APART - 0.55, 1.45, 1.05], at: [-APART, 0.6, 0] },
  { name: "1.2 m, lit", eye: [APART + 0.55, 1.45, 1.05], at: [APART, 0.6, 0] },
  { name: "above", eye: [0.2, 3, 0.7], at: [0, 0.5, 0] },
  { name: "behind", eye: [1.1, 1.7, -2.7], at: [0, 0.6, 0] },
  { name: "side", eye: [3.2, 1.2, 0.4], at: [0, 0.55, 0] },
  { name: "1.2 m behind, lit", eye: [APART + 0.6, 1.35, -1.05], at: [APART, 0.68, 0] },
];
const FAR: readonly Look[] = [8, 20, 45].map((d) => ({ name: `${d} m`, eye: [d * 0.3, 1.7, d * 0.95], at: [0, 0.5, 0] }));

/** The sheets, and the level each distance draws. */
export function uplinkSnap(arg: (name: string) => string | undefined): void {
  const [w, h] = (arg("size") ?? "480x300").split("x").map(Number) as [number, number];
  const dir = resolve(arg("out") ?? ".cache/uplink");
  mkdirSync(resolve(dir, "cells"), { recursive: true });
  const [made, color] = [arg("made"), arg("color")];
  const defs = CORE_CONTENT.map((d) => d.type === "structure" && d.id.startsWith("core:uplink") ? { ...d, ...(made ? { made } : {}), ...(color ? { color: Number(color) } : {}) } : d);
  const game = made || color ? { reg: compileContent(defs).registry!, pack: corePackBytes() } : undefined;
  const view = provingView(w, h, undefined, undefined, undefined, game, 0, false, flatten);
  const { scene, cam, hf, structs, reg, pack } = view;
  scene.assets.tier = tierOf(arg("graphics") ?? "medium");
  scene.viewHeight = h;
  cam.aspect = w / h;
  view.remote.count = 0;
  const ground = hf.heightAt(AT.x, AT.z);
  structs.add(reg.index.get("core:uplink")!, AT.x - APART, ground + DISH.half, AT.z, 0, 7, 6000);
  structs.add(reg.index.get("core:uplink_lit")!, AT.x + APART, ground + DISH.half, AT.z, 0, 7, 6000);

  const sheet = (name: string, rows: readonly { row: string; hour: number }[], looks: readonly Look[]): void => {
    const W = w * looks.length, H = h * rows.length;
    const pixels = new Uint8ClampedArray(W * H * 4);
    rows.forEach(({ row, hour }, r) => looks.forEach((look, c) => {
      scene.hour = hour;
      [cam.x, cam.y, cam.z] = [AT.x + look.eye[0], ground + look.eye[1], AT.z + look.eye[2]];
      const [tx, ty, tz] = [AT.x + look.at[0], ground + look.at[1], AT.z + look.at[2]];
      cam.yaw = Math.atan2(tx - cam.x, tz - cam.z);
      cam.pitch = Math.atan2(ty - cam.y, Math.hypot(tx - cam.x, tz - cam.z));
      for (let k = 3; k >= 0; k--) {
        scene.now += 33;
        const p = scene.build(cam, view.remote);
        if (k === 0) view.raster.render(p);
        else view.raster.take(p);
      }
      for (let py = 0; py < h; py++) pixels.set(view.raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((r * h + py) * W + c * w) * 4);
      label(pixels, W, `${row}: ${look.name}`, c * w + 6, r * h + 6, 1);
      const file = `${name}-${row}-${look.name}`.replace(/[^a-z0-9]+/gi, "-").replace(/-$/, "");
      writeFileSync(resolve(dir, "cells", `${file}.png`), encodePng(w, h, view.raster.color.subarray(0, w * h * 4)));
    }));
    const out = resolve(dir, `${name}-${scene.assets.tier.name}.png`);
    writeFileSync(out, encodePng(W, H, pixels));
    console.log(out);
  };
  sheet("near", [{ row: "day", hour: 11 }, { row: "night", hour: 23 }], LOOKS);
  sheet("far", [{ row: "day", hour: 11 }, { row: "night", hour: 23 }], FAR);

  // The level a dish is drawn at from each distance on this tier.
  const meshes = [UPLINK_MESH, UPLINK_MESH_LIT].map((id) => pack.meshIndex.get(id)!);
  const errors = scene.assets.table.error[meshes[0]!]!;
  const switches = [1, 2, 4, 6, 8, 12, 16, 20, 30, 45, 60, 90].map((d) => `${d} m: ${scene.assets.choose(errors, d, -1)}`);
  console.log(`errors ${errors.map((e) => e.toFixed(4)).join(" ")}; level by distance ${switches.join(", ")}`);

  // Each level alone, dark over lit, from the front three-quarter and from behind.
  const side = 360, model = new ModelView(pack, side, side, [150, 160, 170]);
  const shots = [[30, 22], [150, 25]] as const;
  const levels = pack.header.meshes[meshes[0]!]!.lods.length;
  const LW = side * levels * shots.length, LH = side * 2;
  const lodPixels = new Uint8ClampedArray(LW * LH * 4);
  meshes.forEach((mesh, r) => {
    for (let level = 0; level < levels; level++) shots.forEach(([around, above], s) => {
      model.draw({ mesh, level, around, above, centre: [0, 0, 0], radius: 0.62, rig: null, colors: [230] });
      const c = level * shots.length + s;
      for (let py = 0; py < side; py++) lodPixels.set(model.raster.color.subarray(py * side * 4, (py + 1) * side * 4), ((r * side + py) * LW + c * side) * 4);
      const tris = pack.header.meshes[mesh]!.lods[level]!.indexCount / 3;
      label(lodPixels, LW, `${r ? "lit" : "dark"} level ${level}: ${tris} tris`, c * side + 6, r * side + 6, 1);
    });
  });
  const lodOut = resolve(dir, "levels.png");
  writeFileSync(lodOut, encodePng(LW, LH, lodPixels));
  console.log(lodOut);

  // The item's icon, as a build draws it from the placed dish.
  const icons = new IconPainter(pack);
  const icon = icons.draw(meshes[0]!, [scene.colorOfKind[reg.index.get("core:uplink")!]!]);
  const iconOut = resolve(dir, "icon.png");
  writeFileSync(iconOut, encodePng(icons.size, icons.size, icon));
  console.log(iconOut);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  uplinkSnap((name) => {
    const i = args.indexOf("--" + name);
    return i >= 0 ? args[i + 1] : undefined;
  });
}
