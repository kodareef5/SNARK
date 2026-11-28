// Cast's situations library: scenes written as JSON, one a file, content/cast/situations/<pack>/<name>.json with the id
// <pack>:<name>. The server reads them at start beside the catalogue's scenes (content/cast/scenes.ts) and again at
// `cast reload`; each is held to validateCatalogue, and every fault names its file. Only the server reads them.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { EMOTES } from "../../shared/anim/emotes.ts";
import { validateCatalogue, type Catalogue, type Known, type Scene } from "../../shared/cast/catalogue.ts";
import type { Registry } from "../../shared/content/registry.ts";

export const SITUATIONS_DIR = join(import.meta.dir, "../../content/cast/situations");
const NAME = /^[a-z][a-z0-9_]*$/;

export interface Library {
  scenes: Scene[];
  /** Every fault, each naming its file (relative to the folder's parent of packs). */
  faults: string[];
}

/** What the game has for a catalogue to name: its emotes, items, species and populations. */
export function knownOf(reg: Registry): Known {
  const defs = reg.defs.filter((d) => d !== undefined && d !== null);
  return {
    emotes: new Set(EMOTES.map((e) => e.id)),
    items: new Set(defs.filter((d) => d.type === "item").map((d) => d.id)),
    species: new Set(defs.filter((d) => d.type === "species").map((d) => d.id)),
    populations: new Set(defs.filter((d) => d.type === "population").map((d) => d.id)),
  };
}

/** Reads every situation in `dir` and holds them, with the catalogue they join, to the validator. A missing folder is an
 * empty library. */
export function readLibrary(dir: string, base: Catalogue, known: Known): Library {
  const faults: string[] = [], scenes: Scene[] = [];
  const fileOf = new Map<string, string>();
  const shown = (p: string) => relative(join(dir, ".."), p);
  for (const pack of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const pdir = join(dir, pack);
    if (pack.startsWith(".") || !statSync(pdir).isDirectory()) continue;
    for (const file of readdirSync(pdir).sort()) {
      if (!file.endsWith(".json")) continue;
      const path = join(pdir, file), rel = shown(path), name = file.slice(0, -5);
      if (!NAME.test(pack) || !NAME.test(name)) {
        faults.push(`${rel}: a pack and a name are words in lower case`);
        continue;
      }
      let sc: Scene;
      try {
        sc = JSON.parse(readFileSync(path, "utf8")) as Scene;
      } catch (e) {
        faults.push(`${rel}: not JSON (${(e as Error).message})`);
        continue;
      }
      if (!sc || typeof sc !== "object" || Array.isArray(sc)) {
        faults.push(`${rel}: a situation is one object`);
        continue;
      }
      if (sc.id !== `${pack}:${name}`) {
        faults.push(`${rel}: its id is ${pack}:${name}, as its path says (it has ${JSON.stringify(sc.id)})`);
        continue;
      }
      const shape = shapeFault(sc);
      if (shape) {
        faults.push(`${rel}: ${shape}`);
        continue;
      }
      fileOf.set(sc.id, rel);
      scenes.push(sc);
    }
  }
  if (!faults.length) {
    for (const line of validateCatalogue({ ...base, scenes: [...base.scenes, ...scenes] }, known)) {
      const id = /^scene ([^:\s]+:[^:\s]+)[: ]/.exec(line)?.[1];
      const file = id ? fileOf.get(id) : undefined;
      faults.push(file ? `${file}: ${line}` : line);
    }
  }
  return { scenes, faults };
}

/** What the validator takes for granted of a scene, as words; null when it has it. */
function shapeFault(sc: Scene): string | null {
  if (typeof sc.name !== "string" || typeof sc.about !== "string") return "needs a name and an about";
  if (!Array.isArray(sc.roles) || sc.roles.some((r) => !r || typeof r.role !== "string" || !Array.isArray(r.archetypes))) return "roles are a list of { role, archetypes, count }";
  if (!sc.place || !Array.isArray(sc.place.tags)) return "place is { tags: [...] }";
  if (!Array.isArray(sc.tags) || !Array.isArray(sc.needs)) return "tags and needs are lists";
  if (sc.beats !== undefined && (typeof sc.beats !== "object" || sc.beats === null || Array.isArray(sc.beats))) return "beats are an object of beats by name";
  if (sc.script !== undefined && (typeof sc.script !== "object" || sc.script === null)) return "script is an object of steps by role";
  return null;
}
