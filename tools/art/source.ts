// Finds and reads the packs under assets/source. Bun and Node both run this (tools/simhash.ts), so it uses nothing
// only one of them has.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Clip } from "../../shared/anim/clip.ts";
import { effectOf, type PackDetails } from "../../shared/pack/details.ts";
import { detailsAtlas, parsePack, type PackRig } from "../../shared/pack/pack.ts";
import { checkClipSource } from "./shared-rig.ts";
import { rockGrainHeader, rockGrainMesh } from "./rock-grain.ts";
import { artInstalled, BUNDLED_ART } from "./installed.ts";
import { unpackMeshes, type SourceDetails, type SourceMesh } from "../pack/write.ts";

export const SOURCE = fileURLToPath(new URL("../../assets/source", import.meta.url));

/** Whether every art archive the manifest pins is installed in this checkout. */
export const ART = artInstalled();

/**
 * A module of an art folder's own (its builder's shapes and finishes), by its path under assets/source. The art is
 * outside every zone, so nothing may import it by name; a test that checks a builder loads it through here.
 */
export async function artModule(path: string): Promise<Record<string, any>> {
  return import(join(SOURCE, path));
}

/** Every file under `dir` whose name ends in `ending`, in name order, so every machine finds them in the same order. */
export function filesUnder(dir: string, ending: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  if (dir === SOURCE && !ART) {
    for (const folder of BUNDLED_ART) filesUnder(join(SOURCE, folder), ending, out);
    return out;
  }
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) filesUnder(p, ending, out);
    else if (name.endsWith(ending)) out.push(p);
  }
  return out;
}

export interface SourceArt {
  meshes: SourceMesh[];
  rigs: PackRig[];
  clips: Clip[];
  /** The pack of small details (core:details), where one is built. */
  details: SourceDetails | null;
  /** A landmark's finishes, where its art states them (shared/pack/finish.ts). */
  finishes?: number[];
}

/** Blast recipes share the installed atlas. Existing cue sheets keep their effect indices. */
function withBlastEffects(header: PackDetails, dir: string): PackDetails {
  const file = join(dir, "blasts.json");
  if (!existsSync(file)) return header;
  const recipes: Record<string, Record<string, unknown>> = JSON.parse(readFileSync(file, "utf8"));
  const effects = header.effects.slice();
  const pictureOf = (name: string): number => header.pictures.findIndex((p) => p.id === `core:details/${name}`);
  for (const [name, recipe] of Object.entries(recipes)) {
    const id = `core:details/${name}`;
    const effect = effectOf(id, recipe, pictureOf);
    const index = effects.findIndex((e) => e.id === id);
    if (index < 0) effects.push(effect);
    else effects[index] = effect;
  }
  return { ...header, effects };
}

/** Where a landmark's assets are (tools/art/assets.ts landmarkOf). The core pack reads none of them. */
export const LANDMARKS = join(SOURCE, "landmarks");

/**
 * What every pack under `dir` holds, together. Two packs may not hold the same mesh, rig or clip. Under the whole source
 * tree a landmark's packs are left out: each is read under its own folder.
 */
export function readPacks(dir: string = SOURCE): SourceArt {
  const out: SourceArt = { meshes: [], rigs: [], clips: [], details: null };
  const from = new Map<string, string>();
  const claim = (what: string, id: string, file: string): void => {
    const key = `${what} ${id}`;
    if (from.has(key)) throw new Error(`${what} "${id}" is in both ${from.get(key)} and ${file}`);
    from.set(key, file);
  };
  for (const file of filesUnder(dir, ".snpk")) {
    // Retired assets can leave an installed pack in the checkout.
    if (dir === SOURCE && (file.startsWith(LANDMARKS + sep) || !existsSync(join(dirname(file), "asset.ts")))) continue;
    const pack = parsePack(new Uint8Array(readFileSync(file)));
    if (basename(file) === "rocks.snpk" && pack.header.materials?.some(m => m.id.startsWith("core:rocks/"))) {
      rockGrainHeader(pack.header);
      const grain = rockGrainMesh();
      claim("mesh", grain.id, file);
      out.meshes.push(grain);
    }
    for (const m of pack.header.meshes) claim("mesh", m.id, file);
    for (const r of pack.header.rigs) claim("rig", r.id, file);
    for (const c of pack.clips.clips) claim("clip", c.id, file);
    out.meshes.push(...unpackMeshes(pack));
    out.rigs.push(...pack.header.rigs);
    out.clips.push(...pack.clips.clips);
    if (pack.header.finishes) {
      claim("finishes", "", file);
      out.finishes = pack.header.finishes;
    }
    if (pack.header.details) {
      claim("details", "", file);
      out.details = { header: withBlastEffects(pack.header.details, dirname(file)), atlas: detailsAtlas(pack).slice() };
    }
  }
  for (const rig of out.rigs) if (dir === SOURCE && rig.clipSource) {
    const donor = out.rigs.find(r => r.id === rig.clipSource);
    if (!donor) throw new Error(`${rig.id}: the source packs lack its clip source ${rig.clipSource}`);
    checkClipSource(rig, donor, out.meshes);
  }
  for (const mesh of out.meshes) if (dir === SOURCE && mesh.sharedRig && !from.has("rig " + mesh.sharedRig.id)) {
    throw new Error(`${mesh.id}: the source packs lack its shared rig ${mesh.sharedRig.id}`);
  }
  return out;
}
