// Rebuild only the selected standing trees. The result includes the other pieces from the installed pack.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { MATERIAL_CUTOUT, MATERIAL_LEAF_SHADER, MATERIAL_SPRAY, MATERIAL_TWO_SIDED, parsePack, type PackMaterial } from "../../shared/pack/pack.ts";
import { buildAsset } from "../art/build.ts";
import { artModule } from "../art/source.ts";
import type { PiecesAsset } from "../art/spec.ts";
import { PackBlob, buildPack } from "../pack/write.ts";
import { TREE_PACK, theTrees } from "./trees.ts";

/** The old material and its textures can also be in use by another tree in this pack. */
export function sprayMaterial(m: PackMaterial): PackMaterial {
  if (!m.id.endsWith("_leaves")) return m;
  if (!(m.flags & MATERIAL_CUTOUT)) throw new Error(`${m.id} needs a cutout`);
  return { ...m, id: m.id.replace(/_leaves$/, "_trial_leaves"), flags: m.flags | MATERIAL_SPRAY | MATERIAL_TWO_SIDED };
}

/** D differs from C only in its material flag. Preserve even the order of its indices. */
export function shadedLeaves(bytes: Uint8Array): Uint8Array {
  const { header, blob } = parsePack(bytes);
  const leaves = header.materials?.filter(m => m.flags & MATERIAL_SPRAY);
  if (!leaves?.length) throw new Error("the trial pack has no single-surface sprays");
  for (const m of leaves) m.flags |= MATERIAL_LEAF_SHADER;
  const out = new PackBlob();
  out.append(blob);
  return out.file(header);
}

async function make(variant: string, tree: string): Promise<Uint8Array> {
  const { meshes, pack, standing } = theTrees();
  const ids = standing.filter(id => !id.startsWith("core:palm_") && (tree === "all" || id === "core:" + tree));
  if (!ids.length) throw new Error(`no standing broadleaf named ${tree}`);
  if (variant === "A") return readFileSync(TREE_PACK);
  const source = (await artModule("core/nodes/trees/asset.ts")).default as PiecesAsset;
  const pieces = source.pieces.filter(p => ids.includes(p.id));
  const names = new Set(meshes.filter(m => ids.includes(m.id)).flatMap(m => m.materials!.map(mat => mat.id)));
  const materials = Object.fromEntries(Object.entries(source.materials!).filter(([name]) => names.has("core:trees/" + name)));
  if (pieces.length !== ids.length || names.size !== Object.keys(materials).length) throw new Error("the tree source and pack disagree");
  process.env.SNARK_TREE_TRIAL = variant;
  process.env.SNARK_TREE_PIECES = pieces.map(p => p.object).join(",");
  const file = resolve(TREE_PACK);
  const result = buildAsset({ name: "trees", id: "core:trees", dir: dirname(file), file, spec: { ...source, pieces, materials } });
  for (const warning of result.warnings) console.warn(warning);
  if (result.faults.length) throw new Error(result.faults.join("\n"));
  for (const fresh of result.meshes) {
    const original = meshes.find(m => m.id === fresh.id)!;
    if (fresh.flat !== original.flat || fresh.lods.length !== original.lods.length) throw new Error(`${fresh.id} changed level count`);
    const next = fresh.materials!.map(m => sprayMaterial(original.materials!.find(was => was.id === m.id)!));
    original.materials = next;
    original.lods = fresh.lods.map((lod, l) => l < original.flat! ? lod : original.lods[l]!);
    console.log(original.id, original.lods.map(l => l.indices.length / 3).join(" / "));
  }
  return buildPack(meshes, pack.palette);
}

if (import.meta.main) {
  const [variant, tree, out] = process.argv.slice(2);
  if (!out || !tree || !variant || !/^[ABCD]$/.test(variant)) throw new Error("bun tools/trees/variants.ts B oak_2|all var/trees/B.snpk");
  const bytes = variant === "D" ? shadedLeaves(tree.endsWith(".snpk") ? readFileSync(tree) : await make("C", tree)) : await make(variant, tree);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, bytes, { flag: "wx" });
  console.log(out, bytes.length, "bytes");
}
