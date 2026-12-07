// A separate creature body binds to the native skeleton beside its asset folder.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Def } from "../../shared/content/defs.ts";
import type { SourceMesh } from "../pack/write.ts";
import { fittedSaddleId, parsePack, type PackRig } from "../../shared/pack/pack.ts";
import type { Asset } from "./assets.ts";

export function rigOwner(asset: Asset, id: string) {
  const [namespace, name] = id.split(":");
  if (namespace !== asset.id.split(":")[0] || !name || !/^[a-z0-9_]+$/.test(name) || id === asset.id) throw new Error(`${asset.id}: invalid shared creature rig ${id}`);
  const pack = parsePack(readFileSync(join(dirname(asset.dir), name, name + ".snpk")));
  const rig = pack.header.rigs.find(r => r.id === id);
  if (!rig?.names || !rig.parent) throw new Error(`${asset.id}: install the native rig ${id} before building its variant`);
  return { rig, clips: pack.clips };
}

/** A family saddle can follow different proportions when each joint it actually weighs on has the same bind. */
export function checkFamilySaddles(defs: readonly Def[], meshes: readonly SourceMesh[], rigs: readonly PackRig[]): void {
  const byId = new Map(meshes.map(m => [m.id, m]));
  const byRig = new Map(rigs.map(r => [r.id, r]));
  for (const d of defs) {
    if (d.type !== "species" || !d.family || byId.has(d.mesh + "/saddled")) continue;
    const rig = byRig.get(d.mesh);
    if (!rig?.names || !rig.parent) continue;
    for (const item of defs) {
      if (item.type !== "item" || item.saddle?.fits !== d.family.base) continue;
      const saddle = byId.get(item.id + "/worn"), donor = saddle?.rig && byRig.get(saddle.rig);
      if (!saddle || !donor || donor === rig) continue;
      if (byId.get(fittedSaddleId(saddle.id, d.mesh))?.rig === rig.id) continue;
      const used = new Set<number>();
      for (const lod of saddle.lods) {
        for (const b of lod.bones ?? []) used.add(b);
        lod.weights?.forEach((weight, i) => { if (weight) used.add(lod.joints![i]!); });
      }
      for (const b of used) {
        if (rig.names[b] !== donor.names?.[b] || [0, 1, 2].some(k => rig.rest[3 * b + k] !== donor.rest[3 * b + k])) {
          throw new Error(`${saddle.id}: ${donor.names?.[b]} has a different bind on ${rig.id}`);
        }
      }
    }
  }
}
