import { COLLECTION_SCALE, TURRET_MODELS } from "../../shared/content/turret-models.ts";
import { architectTurretMeshes } from "./turret-architect.ts";
import { transitTurretMeshes } from "./turret-transit.ts";
import type { SourceMesh } from "./write.ts";

/** The artist's tier space scales once, together with its preview and all the aiming pieces. */
export function collectionTurretMeshes(): SourceMesh[] {
  const models = [...transitTurretMeshes(), ...architectTurretMeshes()];
  for (const mesh of models) {
    const model = TURRET_MODELS.find(m => mesh.id.startsWith(m.id + "_") || mesh.id === m.id + "/preview");
    if (!model) throw new Error("No turret kind owns " + mesh.id);
    const scale = COLLECTION_SCALE[model.tier];
    if (scale === 1) continue;
    for (const level of mesh.lods) {
      for (let v = 0; v < level.positions.length; v++) level.positions[v]! *= scale;
      if (level.error !== undefined) level.error *= scale;
    }
  }
  return models;
}
