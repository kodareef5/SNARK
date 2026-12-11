// The game's tree models, read from their pack, and what each material is to a cut.

import { readFileSync } from "node:fs";
import { parsePack, type Pack } from "../../shared/pack/pack.ts";
import { unpackMeshes, type SourceMesh } from "../pack/write.ts";
import type { Disc, Level } from "./cut.ts";

export const TREE_PACK = "assets/source/core/nodes/trees/trees.snpk";

export interface Trees {
  pack: Pack;
  meshes: SourceMesh[];
  /** The standing trees' ids, without their stumps. */
  standing: string[];
}

let trees: Trees | null = null;
export function theTrees(): Trees {
  if (trees) return trees;
  const pack = parsePack(new Uint8Array(readFileSync(TREE_PACK))), meshes = unpackMeshes(pack);
  return (trees = { pack, meshes, standing: meshes.map((m) => m.id).filter((id) => !id.endsWith("_depleted")) });
}

export const meshOf = (id: string): SourceMesh => theTrees().meshes.find((m) => m.id === id)!;

/** A level of a mesh with all a textured draw reads. */
export function levelOf(mesh: SourceMesh, level: number): Level {
  const lod = mesh.lods[level]!;
  if (!lod.normals || !lod.uvs || !lod.tangents || !lod.sections) throw new Error(`${mesh.id} level ${level} is not drawn with materials`);
  return { positions: lod.positions, normals: lod.normals, tangents: lod.tangents, uvs: lod.uvs, colors: lod.colors, indices: lod.indices, sections: lod.sections };
}

/** Wood is closed and shows end grain when cut. A crown is closed heads of leaves. Leaves and fronds are cards. */
export type Part = "wood" | "crown" | "leaves";
export function partOf(material: string): Part {
  if (/_bark$|palm_parts$/.test(material)) return "wood";
  if (/_crown$/.test(material)) return "crown";
  if (/_leaves$|_frond$/.test(material)) return "leaves";
  throw new Error(`${material} is not a tree's material`);
}

/** Each of a mesh's sections as a part. */
export const partsOf = (mesh: SourceMesh): Part[] => mesh.materials!.map((m) => partOf(m.id));

/** The picture of cut wood a kind's stump uses (layout.py CUTS and PARTS), and the material it is in. */
export function discOf(id: string): { material: string; disc: Disc } {
  const kind = id.replace("core:", "").replace(/_\d+$/, "");
  if (kind === "palm") return { material: "core:trees/palm_parts", disc: { cell: [0, 0.5, 0.5, 1], share: 0.8 } };
  const cell = ({ fig: [0, 0, 0.5, 0.5], oak: [0.5, 0, 1, 0.5], tree: [0.5, 0, 1, 0.5], mangrove: [0, 0.5, 0.5, 1], banyan: [0.5, 0.5, 1, 1] } as const)[kind];
  if (!cell) throw new Error(`${id} has no picture of cut wood`);
  return { material: "core:trees/stump_cuts", disc: { cell, share: 0.8 } };
}
