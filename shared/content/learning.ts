// Menu estimates and live orders price the same missing recipes.
import { FLAG_BLUEPRINT, type Inventory } from "../sim/items.ts";
import { stationMakes } from "./kinds/stations.ts";
import type { Registry } from "./registry.ts";

export type EngramPolicy = "ask" | "auto" | "never";

interface Progress {
  readonly level: number;
  readonly engrams: readonly number[];
  readonly engramPoints: number;
}

export interface EngramQuote {
  cost: number;
  ids: number[];
  names: string[];
  ask: boolean;
  why: string;
}

export function engramQuote(reg: Registry, engramOf: ArrayLike<number>, p: Progress, items: Iterable<number>,
  policy: EngramPolicy = "ask", pack?: Inventory | null, station?: { kind: number; inv: Inventory | null }): EngramQuote {
  const quote: EngramQuote = { cost: 0, ids: [], names: [], ask: false, why: "" };
  for (const item of new Set(items)) {
    const def = reg.defs[item];
    if (def?.type !== "item" || !def.craft || def.craft.fired) continue;
    const id = engramOf[item] ?? 0, eg = reg.defs[id];
    const inv = !reg.craftAt[item] ? pack : station && stationMakes(reg, station.kind, item) ? station.inv : null;
    if (inv?.item.some((k, i) => k === item && !!(inv.flags[i]! & FLAG_BLUEPRINT))) continue;
    const known = p.engrams.includes(id);
    const label = eg?.type === "engram" ? eg.label : def.label ?? def.id;
    const level = Math.max(def.craft.level ?? 0, !known && eg?.type === "engram" ? eg.level : 0);
    if (p.level < level) quote.why ||= `${label} needs level ${level} or a blueprint`;
    if (known) continue;
    if (eg?.type !== "engram" || eg.hidden) {
      quote.why ||= `${label} needs a blueprint on this server`;
      continue;
    }
    quote.ids.push(id);
    if (!eg.cost) continue;
    quote.cost += eg.cost;
    quote.names.push(label);
    if (policy === "never") quote.why ||= `Learn the ${label} engram or supply a blueprint`;
    const builds = def.places?.some(name => {
      const d = reg.defs[reg.index.get(name) ?? 0];
      return d?.type === "structure" && (d.class === "piece" || d.class === "container");
    });
    if (policy !== "auto" || !def.tool && !builds) quote.ask = true;
  }
  if (quote.cost > p.engramPoints) quote.why ||= `I need ${quote.cost} engram points. You have ${p.engramPoints}`;
  if (quote.why) quote.ask = false;
  return quote;
}
