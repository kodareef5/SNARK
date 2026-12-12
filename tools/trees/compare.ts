// bun tools/trees/compare.ts oak_2 var/trees/old.snpk [new.snpk] [--levels=0,1,2,3,4]
// Both packs use the old camera and the current textures. The second defaults to the installed trees.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { lodSurface, lodVertices, parsePack, type Pack, type PackMesh } from "../../shared/pack/pack.ts";
import { materialsOf } from "../art/materials.ts";
import { artModule } from "../art/source.ts";
import { ModelView, label } from "../snap.ts";
import { rgbaOf } from "../snap/files.ts";
import { encodePng } from "../snap/png.ts";
import { PICK_SKY } from "../snap/raster.ts";
import { TREE_PACK } from "./trees.ts";

const SIDE = 320;
const views = [[40, -15], [125, 12], [40, -65]] as const;

/** Pixel silhouettes include the holes between heads and those cut out of each spray's texture. */
export function comparePixels(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) throw new Error("the views have different sizes");
  let both = 0, lost = 0, added = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== PICK_SKY) {
      if (b[i] !== PICK_SKY) both++;
      else lost++;
    } else if (b[i] !== PICK_SKY) added++;
  }
  if (!both && !lost) throw new Error("the reference view shows no tree");
  return { overlap: both / (both + lost + added), lost, added };
}

async function model(pack: Pack, mesh: PackMesh): Promise<ModelView> {
  const view = new ModelView(pack, SIDE, SIDE, [0.76, 0.85, 0.93]);
  const file = resolve(TREE_PACK), spec = (await artModule("core/nodes/trees/asset.ts")).default;
  const materials = materialsOf({ id: "core:trees", name: "trees", file, dir: dirname(file), spec });
  const used = new Set<number>();
  for (const lod of mesh.lods) for (let i = 0; lod.sections && i < lod.sections.length; i += 3) {
    const m = pack.header.materials![lod.sections[i]!]!;
    for (const n of [m.base, m.normal, m.mro]) used.add(n);
  }
  for (const n of used) {
    const texture = pack.header.textures![n]!;
    const material = materials.find(m => texture.id === m.id + "/" + texture.role)!;
    view.texture(n, texture.role, rgbaOf(material, texture.role, texture.top).pictures);
  }
  return view;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const [tree, old, next = TREE_PACK] = args.filter(a => !a.startsWith("--"));
  const levels = (args.find(a => a.startsWith("--levels="))?.slice(9) ?? "0").split(",").map(Number);
  if (!tree || !old || !levels.every(l => Number.isInteger(l) && l >= 0)) throw new Error("bun tools/trees/compare.ts oak_2 var/trees/old.snpk [new.snpk] [--levels=0,1,2,3,4]");
  const width = SIDE * 2;
  const rows = levels.flatMap(level => views.map(([around, above]) => ({ level, around, above })));
  const pixels = new Uint8ClampedArray(width * SIDE * rows.length * 4);
  const baseline: Uint8Array[] = [];
  let first: PackMesh | undefined;
  for (const [column, path] of [old, next].entries()) {
    const variant = column ? "new" : "old";
    const pack = parsePack(new Uint8Array(readFileSync(path)));
    const mesh = pack.meshIndex.get("core:" + tree);
    if (mesh === undefined) throw new Error(`${variant} has no ${tree}`);
    const m = pack.header.meshes[mesh]!;
    first ??= m;
    const bytes = m.lods.reduce((n, l) => n + lodVertices(pack, l).length + (lodSurface(pack, l)?.length ?? 0) + l.indexCount * l.indexBytes, 0);
    console.log(`${variant} ${tree} all levels  ${m.lods.reduce((n, l) => n + l.vertexCount, 0)} vertices  ${bytes} bytes`);
    const view = await model(pack, m);
    const radius = Math.max(...first.half) * 1.22;
    for (const [row, pose] of rows.entries()) {
      const { level, around, above } = pose;
      if (!m.lods[level]?.sections) throw new Error(`${tree} has no textured level ${level}`);
      view.draw({ mesh, ...pose, centre: first.center, radius, rig: null, colors: [], textured: true });
      const { pickKind, color } = view.raster;
      const triangles = m.lods[level]!.indexCount / 3;
      if (!column) baseline[row] = pickKind.slice();
      const { overlap, lost, added } = comparePixels(baseline[row]!, pickKind);
      const saving = 1 - triangles * 3 / first.lods[level]!.indexCount;
      console.log(`${variant} L${level} ${around}/${above}  ${triangles} tris  ${(100 * saving).toFixed(1)}% saved  ${(100 * overlap).toFixed(2)}% overlap  -${lost} +${added} pixels`);
      for (let y = 0; y < SIDE; y++) {
        pixels.set(color.subarray(y * SIDE * 4, (y + 1) * SIDE * 4), ((row * SIDE + y) * width + column * SIDE) * 4);
      }
      label(pixels, width, `${variant} L${level} ${triangles}`, column * SIDE + 6, row * SIDE + 5);
    }
  }
  const out = join(dirname(old), `${tree}-${levels.join("")}.png`);
  writeFileSync(out, encodePng(width, rows.length * SIDE, pixels));
  console.log(out);
}
