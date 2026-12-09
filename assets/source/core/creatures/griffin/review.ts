// Draws the packed griffin for review: bun assets/source/core/creatures/griffin/review.ts OUT [--old DIR]
// Each view of ref/views.json at each level by day and by night, each dye region changed in turn, the hurt and decay
// layers and a turntable. --old DIR is an asset folder with the kit's mesh as delivered (ref/README.md): its views are
// drawn with the same cameras, at the kit's size, as `old-<view>.png`. The cameras were set on a griffin `scale` of the
// kit (ref/views.json), and are brought to the size built.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { GRIFFIN_SIZE } from "../../../../../content/creatures/griffin.ts";
import { sampleClip } from "../../../../../shared/anim/clip.ts";
import { buildRig, type Rig } from "../../../../../shared/anim/rigs.ts";
import { solve } from "../../../../../shared/anim/skeleton.ts";
import { parsePack, type Pack } from "../../../../../shared/pack/pack.ts";
import { nearestColour } from "../../../../../shared/pack/palette.ts";
import { checkAsset } from "../../../../../tools/art/check.ts";
import { materialsOf, mipsOf } from "../../../../../tools/art/materials.ts";
import type { CreatureAsset } from "../../../../../tools/art/spec.ts";
import { decodeBc5, decodeBc7 } from "../../../../../tools/pack/bc.ts";
import { eachTexture } from "../../../../../tools/pack/encode.ts";
import { pictureBlocks, picturePython } from "../../../../../tools/pack/pictures.ts";
import { rgbaPicture } from "../../../../../tools/pack/texture.ts";
import { ModelView } from "../../../../../tools/snap.ts";
import { encodePng } from "../../../../../tools/snap/png.ts";
import views from "./ref/views.json";

const SIZE = [1200, 900] as const;
/** What brings a camera of ref/views.json to the griffin as built. */
const OWN = GRIFFIN_SIZE / views.scale;
const HOURS = { day: 12, night: 23 } as const;
type View = { pose: string; around: number; above: number; centre: number[]; radius: number };

const out = resolve(process.argv[2] ?? "var/griffin/stage2");
const oldAt = process.argv.includes("--old") ? resolve(process.argv[process.argv.indexOf("--old") + 1]!) : null;
mkdirSync(out, { recursive: true });

/**
 * A packed griffin ready to draw: its pack, rig and a view with its textures on the card as a desktop player gets
 * them, each step through the build's encoder: AVIF where it passed the picture gate, then the card's blocks.
 * `cache` keeps the encoded steps of a pack that is not the game's out of the build's cache.
 */
async function load(dir: string, cache?: string): Promise<{ pack: Pack; rig: Rig; view: ModelView; spec: CreatureAsset; body: number; parts: number[]; sha: string }> {
  const name = basename(dir);
  const file = join(dir, `${name}.snpk`);
  const spec = (await import(join(dir, "asset.ts"))).default as CreatureAsset;
  const bytes = readFileSync(file);
  const pack = parsePack(new Uint8Array(bytes));
  const materials = materialsOf({ id: `core:${name}`, name, dir, file, spec });
  const view = new ModelView(pack, SIZE[0], SIZE[1], [0.74, 0.8, 0.82]);
  const sources = pack.header.textures!.map((t) => {
    const material = materials.find((m) => t.id === `${m.id}/${t.role}`)!;
    return { ...t, mips: () => mipsOf(material, t.role, t.top) };
  });
  const slots = new Map(sources.map((t, slot) => [t.role, slot]));
  await eachTexture(sources, { workers: 3, pictures: true, python: picturePython, cache }, async ({ bc }) => {
    view.texture(slots.get(bc.role)!, bc.role, bc.pictures.map((part, k) => {
      const side = 1 << k;
      const picture = k >= 8 && ((bc.pictureSteps ?? 0) & (1 << (k - 6))) !== 0;
      const blocks = picture ? pictureBlocks(part, side, bc.role) : part;
      return rgbaPicture(bc.role, (bc.role === "normal" ? decodeBc5 : decodeBc7)(blocks, side, side));
    }));
  });
  const body = pack.header.meshes.findIndex((m) => m.id === `core:${name}`);
  // The kit as delivered is cut into a body and worn parts: all of them are drawn.
  const parts = pack.header.meshes.map((_, i) => i).filter((i) => i !== body);
  return { pack, rig: buildRig(pack.header.rigs[0]!, pack.clips)!, view, spec, body, parts, sha: createHash("sha256").update(bytes).digest("hex") };
}

function pose(rig: Rig, clip: string | null, frame: number): void {
  if (clip === null) {
    rig.a.rot.fill(0);
    for (let b = 0; b < rig.bones; b++) rig.a.rot[b * 4 + 3] = 1;
    rig.a.root.fill(0);
    rig.a.joint?.fill(0);
  } else sampleClip(rig.clips.get(clip)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}

const made = await load(import.meta.dir);
const levels = made.pack.header.meshes[made.body]!.lods.length;
const flat = made.pack.header.meshes[made.body]!.flat ?? levels;
const natural = made.spec.regions.map((r) => r.sample);
const rows: { name: string; sha256: string }[] = [];

function shoot(from: typeof made, name: string, v: View, clip: string | null, frame: number, size: number, more: { level?: number; hour?: number; colors?: number[]; layer?: number; around?: number } = {}): void {
  pose(from.rig, clip, frame);
  const level = more.level ?? 0;
  const textured = level < (from.pack.header.meshes[from.body]!.flat ?? 99);
  from.view.draw({
    mesh: from.body, also: from.parts, level, rig: from.rig, colors: more.colors ?? from.spec.regions.map((r) => r.sample), textured,
    around: more.around ?? v.around, above: v.above, centre: v.centre.map((c) => c * size) as [number, number, number], radius: v.radius * size,
    hour: more.hour, layer: more.layer ?? 0,
  });
  const png = encodePng(from.view.raster.width, from.view.raster.height, from.view.raster.color);
  writeFileSync(join(out, `${name}.png`), png);
  rows.push({ name, sha256: createHash("sha256").update(png).digest("hex") });
}

for (const [name, v] of Object.entries(views.views) as [string, View][]) {
  const { clip, frame } = views.poses[v.pose as keyof typeof views.poses];
  for (const [time, hour] of Object.entries(HOURS)) {
    // The close views are of the finest level alone: nothing coarser is drawn that near.
    const far = ["rest", "folded", "mantle", "flight"].includes(name) ? levels : 1;
    for (let level = 0; level < far; level++) shoot(made, `${name}-${time}-${level}`, v, clip, frame, OWN, { level, hour });
  }
}
const rest = views.views.rest as View;
const folded = views.views.folded as View;
for (const [k, [r, g, b]] of views.dyes.entries()) {
  const colors = natural.map((c, q) => (q === k ? nearestColour(made.pack.palette, r!, g!, b!) : c));
  shoot(made, `dye-${k}`, rest, null, 0, OWN, { colors });
  shoot(made, `dye-${k}-back`, folded, "idle_sentry", 40, OWN, { colors, around: 215 });
}
shoot(made, "dye-all", rest, null, 0, OWN, { colors: views.dyes.map(([r, g, b]) => nearestColour(made.pack.palette, r!, g!, b!)) });
shoot(made, "hurt", folded, "idle_sentry", 40, OWN, { layer: 48 });
shoot(made, "decay", folded, "idle_sentry", 40, OWN, { layer: 96 });
for (const around of views.turntable.around) shoot(made, `turn-${around}`, { ...views.turntable, around } as View, null, 0, OWN);

if (oldAt) {
  const old = await load(oldAt, join(oldAt, ".cache"));
  // The kit's clips have their own names in the old pack: its import keeps the three these views use.
  for (const [name, v] of Object.entries(views.views) as [string, View][]) {
    const { clip, frame } = views.poses[v.pose as keyof typeof views.poses];
    for (const [time, hour] of Object.entries(HOURS)) shoot(old, `old-${name}-${time}`, v, clip, frame, 1 / views.scale, { hour });
  }
}
// Where each tier first draws each level, and how tall the griffin then stands on a 1080 pixel screen.
const facts = checkAsset({ id: "core:griffin", name: "griffin", dir: import.meta.dir, file: join(import.meta.dir, "griffin.snpk"), spec: made.spec }, made.pack).meshes[0]!;
writeFileSync(join(out, "views.json"), JSON.stringify({
  packSha256: made.sha, flat, rows,
  levels: facts.levels.map((l) => ({ triangles: l.triangles, vertices: l.vertices, error: l.error, starts: l.starts })),
}, null, 2) + "\n");
console.log(`${rows.length} pictures in ${out}`);
