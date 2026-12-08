// What the build strip lists: every item that places something, in groups, built once per registry (BuildCatalog), and
// for one survivor which of those show, how many each carries and how many more it can make (BuildView). The numbers are
// worked out again only when the recount key moves. Late code: the first frame never imports it.

import type { StructureDef } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import type { Inventory } from "../../shared/sim/items.ts";
import { ROLE_CEILING, ROLE_DOOR, ROLE_FOUNDATION, ROLE_PILLAR, ROLE_STAIRS, ROLE_WALL } from "../../shared/world/snap.ts";
import { craftCounts, type CraftCounts, type CraftProgress } from "./craft-counts.ts";

/** The strip's groups, in its order. Recent is the build choice's own list; no entry is in it. */
export const GROUP_RECENT = 0;
export const GROUP_FOUNDATIONS = 1;
export const GROUP_WALLS = 2;
export const GROUP_ROOFS = 3;
export const GROUP_DOORS = 4;
export const GROUP_STAIRS = 5;
export const GROUP_CRAFTING = 6;
export const GROUP_OTHER = 7;
export const GROUP_NAMES: readonly string[] = ["Recent", "Foundations", "Walls", "Roofs", "Doors", "Stairs", "Crafting", "Other"];

/** Building tiers, in their order: the last word of a piece's item (core:piece_wall_wood). */
export const TIER_NAMES: readonly string[] = ["thatch", "wood", "stone", "metal", "tek"];
/** A thing (station, box, bed, turret), or a piece whose name has no tier. Things are a tier of their own. */
export const TIER_NONE = TIER_NAMES.length;

/** BuildView.flags: the entry shows, and it shows dimmed (none carried, none to make now). */
export const ENTRY_SHOWN = 1;
export const ENTRY_DIM = 2;

export interface BuildEntry {
  /** Its content index, which is also its content order. */
  readonly item: number;
  readonly group: number;
  readonly tier: number;
  /** The engram that teaches it and that engram's level, or 0 and 0. */
  readonly engram: number;
  readonly level: number;
  /** The station it is made at, or 0 for the hands. */
  readonly craftAt: number;
  /** Its ingredients as pairs of item and count (reg.recipeOf), or null where it is not made. */
  readonly needs: Uint16Array | null;
}

export interface BuildCatalog {
  readonly reg: Registry;
  /** By group, then tier, then engram level, then content order. */
  readonly entries: readonly BuildEntry[];
  /** Group g's entries are entries[groupStart[g]] up to entries[groupStart[g + 1]]. */
  readonly groupStart: Uint16Array;
  /** Per item, its index in `entries`, or -1. */
  readonly entryOf: Int16Array;
}

/** The group of an item from its first form: the role of the piece, or for a thing the class of the structure. */
export function groupOf(reg: Registry, item: number): number {
  const s = reg.places[item]?.[0] ?? 0;
  switch (reg.role[s]) {
    case ROLE_FOUNDATION: return GROUP_FOUNDATIONS;
    case ROLE_WALL: return GROUP_WALLS;
    case ROLE_CEILING: return GROUP_ROOFS;
    case ROLE_DOOR: return GROUP_DOORS;
    case ROLE_PILLAR:
    case ROLE_STAIRS: return GROUP_STAIRS;
  }
  const cls = (reg.defs[s] as StructureDef | null)?.class;
  return cls === "station" || cls === "container" ? GROUP_CRAFTING : GROUP_OTHER;
}

/** A piece's tier from the last word of its item's name; TIER_NONE for a thing. */
export function tierOf(reg: Registry, item: number, group: number): number {
  if (group === GROUP_CRAFTING || group === GROUP_OTHER) return TIER_NONE;
  const id = reg.ids[item] ?? "";
  const t = TIER_NAMES.indexOf(id.slice(id.lastIndexOf("_") + 1));
  return t < 0 ? TIER_NONE : t;
}

function makeCatalog(reg: Registry): BuildCatalog {
  const engramOf = craftCounts(reg).engramOf;
  const entries: BuildEntry[] = [];
  for (let item = 1; item < reg.defs.length; item++) {
    if (!reg.places[item]) continue;
    const group = groupOf(reg, item), engram = engramOf[item]!;
    const def = reg.defs[engram];
    entries.push({ item, group, tier: tierOf(reg, item, group), engram, level: def?.type === "engram" ? def.level : 0, craftAt: reg.craftAt[item]!, needs: reg.recipeOf[item] ?? null });
  }
  entries.sort((a, b) => a.group - b.group || a.tier - b.tier || a.level - b.level || a.item - b.item);
  const groupStart = new Uint16Array(GROUP_NAMES.length + 1);
  for (let g = 0, e = 0; g <= GROUP_NAMES.length; g++) {
    while (e < entries.length && entries[e]!.group < g) e++;
    groupStart[g] = e;
  }
  const entryOf = new Int16Array(reg.defs.length).fill(-1);
  entries.forEach((e, i) => (entryOf[e.item] = i));
  return { reg, entries, groupStart, entryOf };
}

const catalogs = new WeakMap<Registry, BuildCatalog>();

/** The catalog of a registry, built on first use. */
export function buildCatalog(reg: Registry): BuildCatalog {
  let c = catalogs.get(reg);
  if (!c) catalogs.set(reg, (c = makeCatalog(reg)));
  return c;
}

/** Pieces set down and not yet taken from the inventory the session holds (PredictBuild). */
export interface Placing {
  readonly stamp: number;
  pending(item: number): number;
}

/**
 * One survivor's view of the catalog. An entry shows if some are carried, or if its engram is known and its tier is in use;
 * a tier is in use if any piece of it is carried or can be made now. With no building tier in use every learned piece
 * shows. A learned thing always shows. An entry that showed stays until `restart`, so the chosen tile never jumps.
 */
export class BuildView {
  readonly catalog: BuildCatalog;
  readonly counts: CraftCounts;
  /** Per entry: carried, less what placing has taken that the inventory does not show yet. */
  readonly held: Uint32Array;
  /** Per entry: units the hands can make now, 0 where that is hidden (CraftCounts.why). */
  readonly more: Uint32Array;
  /** Per entry: ENTRY_ bits. */
  readonly flags: Uint8Array;
  /** Per group: how many of its entries show. */
  readonly shownIn: Uint16Array;
  /** Bit per tier in use, TIER_NONE's included. */
  tiersInUse = 0;
  /** Bumped by every recount. */
  stamp = 0;
  /** Per entry: 1 once it has shown since the last restart. */
  private readonly kept: Uint8Array;
  private countsStamp = -1;
  private placingStamp = -1;

  constructor(reg: Registry, counts = craftCounts(reg)) {
    this.catalog = buildCatalog(reg);
    this.counts = counts;
    const n = this.catalog.entries.length;
    this.held = new Uint32Array(n);
    this.more = new Uint32Array(n);
    this.flags = new Uint8Array(n);
    this.kept = new Uint8Array(n);
    this.shownIn = new Uint16Array(GROUP_NAMES.length);
  }

  /** Whether `update` would recount: the counts' key, another view's recount of them, or placing moved. */
  changed(inv: Inventory | null, progress: CraftProgress, placing: Placing | null = null): boolean {
    return this.counts.changed(inv, progress) || this.counts.stamp !== this.countsStamp || (placing ? placing.stamp : 0) !== this.placingStamp;
  }

  /** Recounts if the key moved. Returns whether it did. */
  update(inv: Inventory | null, progress: CraftProgress, placing: Placing | null = null): boolean {
    if (!this.changed(inv, progress, placing)) return false;
    const counts = this.counts, entries = this.catalog.entries;
    counts.update(inv, progress);
    this.countsStamp = counts.stamp;
    this.placingStamp = placing ? placing.stamp : 0;
    let inUse = 0;
    for (let i = 0; i < entries.length; i++) {
      const item = entries[i]!.item;
      const held = counts.carried(item) - (placing ? placing.pending(item) : 0);
      this.held[i] = held > 0 ? held : 0;
      this.more[i] = counts.canMake(item);
      if (this.held[i]! > 0 || this.more[i]! > 0) inUse |= 1 << entries[i]!.tier;
    }
    this.tiersInUse = inUse;
    const building = inUse & ((1 << TIER_NONE) - 1);
    this.shownIn.fill(0);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!;
      const tierShows = e.tier === TIER_NONE || building === 0 || (building & (1 << e.tier)) !== 0;
      const shown = this.held[i]! > 0 || this.kept[i] === 1 || (counts.knows(e.item) && tierShows);
      this.flags[i] = !shown ? 0 : this.held[i] === 0 && this.more[i] === 0 ? ENTRY_SHOWN | ENTRY_DIM : ENTRY_SHOWN;
      if (!shown) continue;
      this.kept[i] = 1;
      this.shownIn[e.group]!++;
    }
    this.stamp++;
    return true;
  }

  /** Forgets the entries kept since they ran out, as build mode is entered. The next `update` recounts. */
  restart(): void {
    this.kept.fill(0);
    this.countsStamp = -1;
  }
}

/** Counts as the strip shows them: as they are below 1000, then "1.2k" below 10,000, then "12k". Rounded down. */
export function shortCount(n: number): string {
  return short(n, "", plain);
}

/** "+7", as shortCount with a plus. */
export function shortMore(n: number): string {
  return short(n, "+", plus);
}

/** The strings made so far, by the code `short` gives a count. */
const plain: (string | undefined)[] = [];
const plus: (string | undefined)[] = [];
/** Codes up to here are kept; past it (a million) a string is made each time. */
const KEPT_CODES = 1000 + 90 + 990;

function short(n: number, sign: string, cache: (string | undefined)[]): string {
  n = n > 0 ? Math.floor(n) : 0;
  const code = n < 1000 ? n : n < 10000 ? 1000 + Math.floor(n / 100) - 10 : 1090 + Math.floor(n / 1000) - 10;
  const kept = code < KEPT_CODES ? cache[code] : undefined;
  if (kept !== undefined) return kept;
  const tenths = Math.floor(n / 100) % 10;
  const text = sign + (n < 1000 ? String(n) : n < 10000 ? `${Math.floor(n / 1000)}${tenths === 0 ? "" : `.${tenths}`}k` : `${Math.floor(n / 1000)}k`);
  if (code < KEPT_CODES) cache[code] = text;
  return text;
}
