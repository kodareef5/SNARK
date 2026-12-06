// A separate creature body binds to the native skeleton beside its asset folder.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parsePack, type Pack, type PackRig } from "../../shared/pack/pack.ts";
import type { SourceMesh } from "../pack/write.ts";
import type { Asset } from "./assets.ts";

export function rigOwner(asset: Asset, id: string) {
  const [namespace, name] = id.split(":");
  if (namespace !== asset.id.split(":")[0] || !name || !/^[a-z0-9_]+$/.test(name) || id === asset.id) throw new Error(`${asset.id}: invalid shared creature rig ${id}`);
  const pack = parsePack(readFileSync(join(dirname(asset.dir), name, name + ".snpk")));
  const rig = pack.header.rigs.find(r => r.id === id);
  if (!rig?.names || !rig.parent) throw new Error(`${asset.id}: install the native rig ${id} before building its variant`);
  return { pack, rig, clips: pack.clips };
}

/** Standalone source packs can borrow the tracks stored by their sibling. */
export function motionOf(asset: Asset, pack: Pack, rig: PackRig) {
  return rig.clipSource ? rigOwner(asset, rig.clipSource).clips : pack.clips;
}

/** Clip rotations address the ordered hierarchy. A worn mesh also needs each bind joint it uses. */
export function checkClipSource(rig: PackRig, donor: PackRig, meshes: readonly SourceMesh[]): void {
  if (!rig.names || !donor.names || donor.clipSource || donor.id !== rig.clipSource ||
      JSON.stringify(rig.names) !== JSON.stringify(donor.names) || JSON.stringify(rig.parent) !== JSON.stringify(donor.parent)) {
    throw new Error(`${rig.id}: its clip source ${donor.id} needs the same ordered bones and parents`);
  }
  for (const id of rig.sharedWorn ?? []) {
    const mesh = meshes.find(m => m.id === id && m.rig === donor.id);
    if (!mesh) throw new Error(`${rig.id}: its clip source lacks the worn mesh ${id}`);
    const used = new Set<number>();
    for (const lod of mesh.lods) {
      for (const bone of lod.bones ?? []) used.add(bone);
      lod.weights?.forEach((weight, i) => { if (weight) used.add(lod.joints![i]!); });
    }
    for (const b of used) for (let axis = 0; axis < 3; axis++) {
      if (rig.rest[3 * b + axis] !== donor.rest[3 * b + axis]) throw new Error(`${id}: ${rig.names[b]} has a different bind on ${rig.id}`);
    }
  }
}
