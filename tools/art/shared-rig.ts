// A separate creature body binds to the native skeleton beside its asset folder.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parsePack } from "../../shared/pack/pack.ts";
import type { Asset } from "./assets.ts";

export function rigOwner(asset: Asset, id: string) {
  const [namespace, name] = id.split(":");
  if (namespace !== asset.id.split(":")[0] || !name || !/^[a-z0-9_]+$/.test(name) || id === asset.id) throw new Error(`${asset.id}: invalid shared creature rig ${id}`);
  const pack = parsePack(readFileSync(join(dirname(asset.dir), name, name + ".snpk")));
  const rig = pack.header.rigs.find(r => r.id === id);
  if (!rig?.names || !rig.parent) throw new Error(`${asset.id}: install the native rig ${id} before building its variant`);
  return { rig, clips: pack.clips };
}
