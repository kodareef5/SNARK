import { readFileSync } from "node:fs";
import { buildRig } from "../../shared/anim/rigs.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { unpackMeshes, type SourceLod } from "../../tools/pack/write.ts";

export function tekBody(family: string) {
  function native(name: string) {
    return parsePack(readFileSync(new URL(`../../assets/source/core/creatures/${name}/${name}.snpk`, import.meta.url)));
  }
  const owner = native(family), pack = native("tek_" + family);
  const own = pack.header.rigs.find(r => r.id === "core:tek_" + family);
  const rig = own ? buildRig(own, own.clipSource ? owner.clips : pack.clips)! : buildRig(owner.header.rigs[0]!, owner.clips)!;
  const mesh = unpackMeshes(pack).find(m => m.id === "core:tek_" + family)!;
  return { owner, pack, mesh, rig };
}

export function jointBounds(lod: SourceLod, joint: number) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < lod.bones!.length; i++) {
    if (lod.bones![i] !== joint) continue;
    for (let axis = 0; axis < 3; axis++) {
      const value = lod.positions[3 * i + axis]!;
      min[axis] = Math.min(min[axis]!, value);
      max[axis] = Math.max(max[axis]!, value);
    }
  }
  return { min, max };
}
