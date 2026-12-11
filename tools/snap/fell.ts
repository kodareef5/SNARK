// Pictures of cut trees, drawn by the rasterizer as the game's programs draw them (client/core/render/fell-cut.ts,
// fell-late.ts), for judging the stump's look. A palm, a young tree, an oak, a fig and a mangrove, each cut level at
// 1.5 m and at 3.3 m and on a plane 24 degrees from level, seen from a rider's height 9 m off and from above; a row
// with the cut's light at full heat; a row as the flat program draws them; and an oak's top held a metre over its stump.
// A cut past a tree's stem is drawn as asked and its label says so: a tree has cut forms only up to its stem.
//
//   bun tools/snap/fell.ts [--out var/tree-cut/stage2] [--plain]     --plain draws plain pictures for the trees' materials

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { FELL_STUMPS, FELL_TOP } from "../../client/core/render/fell-cut.ts";
import { SIZE_UNITS, cutWord, nodeForms } from "../../shared/world/nodes.ts";
import { FelledStage, type CutLook, type Standing } from "../../tests/fixtures/felled.ts";
import { corePack } from "../../tests/fixtures/pack.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { findAssets } from "../art/assets.ts";
import { materialsOf, type Material } from "../art/materials.ts";
import { label } from "../snap.ts";
import { rgbaOf } from "./files.ts";
import { encodePng } from "./png.ts";

const args = process.argv.slice(2);
const out = resolve(args.includes("--out") ? args[args.indexOf("--out") + 1]! : "var/tree-cut/stage2");
/** A cell of a sheet, in pixels. */
const [W, H] = [480, 360];
/** A rider's eye over the ground and how far off the trunk it is, in metres. */
const [EYE, FAR] = [4.5, 9];
/** The trees drawn. The palm's stem is taken to its crown, as it will be measured; the rest have their own. */
const TREES: readonly { id: string; name: string; stem?: number }[] = [
  { id: "core:palm_4", name: "palm", stem: 10 },
  { id: "core:tree_2", name: "young tree" },
  { id: "core:oak_1", name: "oak" },
  { id: "core:fig_1", name: "fig" },
  { id: "core:mangrove_3", name: "mangrove" },
];
const slant = Math.tan((24 * Math.PI) / 180);
const CUTS: readonly { name: string; word: number }[] = [
  { name: "level 1.5 m", word: cutWord(1.5, 0, 0) },
  { name: "level 3.3 m", word: cutWord(3.3, 0, 0) },
  { name: "24 deg at 1.5 m", word: cutWord(1.5, slant * 0.8, slant * 0.6) },
];

const reg = coreRegistry(), pack = corePack(), forms = nodeForms(reg);
const stage = new FelledStage(pack, reg, W, H);
const AT: Standing = { x: 0, y: 0, z: 0, yaw: 0.6 };

/** The trees' pictures as the game makes them, kept between runs; null for plain ones. */
const pictures = args.includes("--plain") ? null : await (async () => {
  const found = new Map<string, Material>();
  for (const asset of await findAssets(resolve("assets/source"))) for (const m of materialsOf(asset)) found.set(m.id, m);
  const made = new Map<number, readonly Uint8Array[]>();
  (pack.header.textures ?? []).forEach((t, slot) => {
    const material = found.get(t.id.slice(0, t.id.lastIndexOf("/")));
    if (t.id.startsWith("core:trees/") && material) made.set(slot, rgbaOf(material, t.role, t.top, "var/tree-cut/cache").pictures);
  });
  return made;
})();

/** The height a tree is one clean trunk to, at its modelled size. */
function stemOf(id: string): number {
  const f = forms.mesh.findIndex((mesh, form) => mesh === id && forms.cutSteps[form]! > 0);
  return forms.stem[f]! / (forms.size[f]! / SIZE_UNITS);
}

/** Draws a cell: `sides` of a tree cut on `word`, from a rider's height or from above. Its pixels, its own copy. */
function cell(tree: (typeof TREES)[number], word: number, above: boolean, look: CutLook, sides: readonly [number, ArrayLike<number> | undefined][] = [[FELL_STUMPS, undefined]], fovY = 0.5): Uint8ClampedArray {
  const height = (word & 255) / 16;
  if (above) Object.assign(stage.cam, { x: AT.x, y: AT.y + height + 5, z: AT.z - 0.01, yaw: 0, pitch: -Math.PI / 2 + 0.002, fovY: 0.62 });
  else Object.assign(stage.cam, { x: AT.x - FAR * Math.sin(0.35), y: AT.y + EYE, z: AT.z - FAR * Math.cos(0.35), yaw: 0.35, pitch: Math.atan2(height - 0.7 - EYE, FAR), fovY });
  stage.begin();
  stage.packet.lit = !look.flat;
  if (pictures) for (const [slot, mips] of pictures) stage.texture(slot, pack.header.textures![slot]!.role, mips);
  else stage.plain();
  for (const [side, pose] of sides) stage.tree(tree.id, 0, AT, word, side, { ...look, stem: tree.stem, pose });
  return stage.render().slice();
}

/** Puts cells in a grid `across` wide, each with its words, and writes it. */
function sheet(file: string, across: number, cells: readonly { pixels: Uint8ClampedArray; words: readonly string[] }[]): void {
  const down = Math.ceil(cells.length / across), all = new Uint8ClampedArray(across * W * down * H * 4);
  cells.forEach((c, k) => {
    const x0 = (k % across) * W, y0 = Math.floor(k / across) * H;
    c.words.forEach((text, line) => label(c.pixels, W, text, 8, 8 + line * 20));
    for (let y = 0; y < H; y++) all.set(c.pixels.subarray(y * W * 4, (y + 1) * W * 4), ((y0 + y) * across * W + x0) * 4);
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, file), encodePng(across * W, down * H, all));
  console.log(join(out, file));
}

/** What a cell says of a cut past its tree's stem. */
const past = (tree: (typeof TREES)[number], word: number): string[] => {
  const stem = tree.stem ?? stemOf(tree.id), height = (word & 255) / 16;
  return height > stem + 0.01 ? [`past its ${stem.toFixed(1)} m stem`] : [];
};

const tilted = CUTS[2]!;
// Each tree a row: its three cuts from a rider's height, then from above.
sheet("stumps.png", 6, TREES.flatMap((tree) => [false, true].flatMap((above) => CUTS.map((cut) => ({ pixels: cell(tree, cut.word, above, {}), words: [`${tree.name}, ${cut.name}, ${above ? "above" : "rider"}`, ...past(tree, cut.word)] })))));
sheet("heat.png", 5, TREES.map((tree) => ({ pixels: cell(tree, tilted.word, false, { heat: 1 }), words: [`${tree.name}, ${tilted.name}, heat 1`] })));
sheet("flat.png", 5, TREES.map((tree) => ({ pixels: cell(tree, tilted.word, false, { flat: true }), words: [`${tree.name}, ${tilted.name}, flat`] })));
// The top a metre over its stump, at rest but for the lift, with the heat on both.
const oak = TREES[2]!, lifted = [1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0];
sheet("top.png", 2, [false, true].map((heat) => ({ pixels: cell(oak, tilted.word, false, { heat: heat ? 1 : 0 }, [[FELL_STUMPS, undefined], [FELL_TOP, lifted]], 0.9), words: [`oak top 1 m up${heat ? ", heat 1" : ""}`] })));
