// The checks across stations (stations.ts): a lit pair alike, what a station makes as, fired recipes and what a fuel
// leaves. The page's build leaves them out (tools/page-script.ts serverChecked): what a page compiles is the server's
// content, which they were run on.

import type { Content } from "../defs.ts";
import type { StructureDef } from "./structures.ts";

/** A fire: a station that lights and cooks, or burns every item's own fuel as a campfire does. */
const fire = (d: StructureDef): boolean => d.lights !== undefined && (d.cooks !== false || d.burns === undefined);

/**
 * What is wrong with the stations wave's fields (planning/reference/stations-plan.md, S0): the two kinds of a lit pair burn,
 * cook, need power, stay dry and work wet alike, and none is both wet and dry; a fired recipe is made at a fire; what a
 * fuel leaves is another item, and only a fuel leaves anything.
 */
export function stationFaults(input: readonly Content[]): string[] {
  const out: string[] = [];
  const structures = new Map(input.flatMap((d) => (d.type === "structure" ? [[d.id, d] as const] : [])));
  const burnt = new Set(input.flatMap((d) => (d.type === "structure" ? (d.burns ?? []).map((b) => b?.item) : d.type === "item" && d.fuel !== undefined ? [d.id] : [])));
  for (const d of input) {
    if (d.type === "structure" && d.lights !== undefined && d.id < d.lights) {
      const other = structures.get(d.lights);
      const same = (a: StructureDef, b: StructureDef): boolean => canonical(a.burns ?? null) === canonical(b.burns ?? null) && (a.cooks ?? true) === (b.cooks ?? true) && (a.powered ?? false) === (b.powered ?? false) && (a.dry ?? false) === (b.dry ?? false) && (a.wet ?? false) === (b.wet ?? false);
      if (other && !same(d, other)) out.push(`${d.id}: it and ${d.lights}, lit and out, must agree on burns, cooks, powered, dry and wet`);
    if (d.type === "structure" && d.wet && d.dry) out.push(`${d.id}: a station is wet or dry, not both`);
      if (other && canonical(d.makesAs ?? null) !== canonical(other.makesAs ?? null)) out.push(`${d.id}: it and ${d.lights}, lit and out, must make as the same stations`);
    }
    if (d.type === "structure" && d.makesAs !== undefined) {
      // A fire's recipes are cooked and fired by its flames, which a station that makes as it has not.
      const base = (id: string): string => structures.get(id)?.lit && structures.get(id)?.lights ? structures.get(id)!.lights! : id;
      const as = Array.isArray(d.makesAs) ? d.makesAs.map(base) : [];
      if (d.class !== "station" || as.length === 0) out.push(`${d.id}: only a station makes as others, and names at least one`);
      for (const id of as) {
        const other = structures.get(id);
        if (other?.class !== "station" || id === base(d.id)) out.push(`${d.id}: makesAs names another station, not ${id}`);
        else if (fire(other)) out.push(`${d.id}: makesAs may not name ${id}, a fire`);
      }
      if (new Set(as).size !== as.length) out.push(`${d.id}: makesAs names each station once`);
    }
    if (d.type !== "item") continue;
    if (d.craft?.fired !== undefined) {
      const at = d.craft.at === undefined ? undefined : structures.get(d.craft.at);
      if (d.craft.fired && at?.lights === undefined) out.push(`${d.id}: only a fire makes a thing by itself, so craft.fired needs craft.at to name a station that lights`);
    }
    if (d.burnsInto !== undefined && (d.burnsInto === d.id || !burnt.has(d.id))) out.push(`${d.id}: burnsInto names another item, and only a fuel has it`);
  }
  return out;
}

/** Key-sorted JSON, so two lists that differ only in the order of their fields are the same text. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return "{" + Object.keys(o).sort().map((k) => JSON.stringify(k) + ":" + canonical(o[k])).join(",") + "}";
  }
  return JSON.stringify(v);
}
