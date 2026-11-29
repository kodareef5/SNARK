import { resolve } from "node:path";
import { SOURCE } from "../art/source.ts";
import { architectMaterial, architectTextures } from "./turret-architect-finish.ts";
import { installedTurretCollection, installedTurrets, prismTextures, turretMaterial, turretTextures } from "./turret-finish.ts";
import { transitMaterial, transitTextures } from "./turret-transit-finish.ts";

/** Captures and client streaming use the same pictures for each installed finish. */
export function turretFinishes(source: string) {
  const collection = installedTurretCollection(source);
  const legacy = installedTurrets(source);
  const standard = resolve(source) === resolve(SOURCE);
  const finishes = [];
  if (standard || legacy || collection) finishes.push({ textures: turretTextures, get: () => turretMaterial(collection ?? legacy) });
  if (standard || collection) {
    finishes.push({ textures: prismTextures, get: () => turretMaterial(collection, true) });
    finishes.push({ textures: transitTextures, get: () => transitMaterial(collection) });
    finishes.push({ textures: architectTextures, get: () => architectMaterial(collection) });
  }
  return finishes;
}
