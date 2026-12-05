// The lobby page's table of worlds (site/page/lobby.ts): its columns, what a search and the filters keep, its orders,
// its pages, and the view as the page's address holds it after `#`.
import type { Listing } from "./directories.ts";
import { hasRoom, peaksRead } from "./lobby.ts";

/** The table's columns, in the order they stand. The name is always shown. */
export const COLUMNS = ["name", "map", "type", "survivors", "peak", "release", "listed", "host", "tags", "discord", "about"] as const;
export type Column = (typeof COLUMNS)[number];
/** The columns shown until a visitor chooses others: on a wide screen, and on one a phone's width. */
export const COLUMNS_WIDE: readonly Column[] = ["name", "map", "type", "survivors", "peak", "release", "listed"];
export const COLUMNS_NARROW: readonly Column[] = ["name", "map", "survivors"];
/** The columns whose first order is the largest first. The others start at A. */
const LARGEST_FIRST: readonly Column[] = ["survivors", "peak", "release", "listed"];

/** The worlds on one page of the table. */
export const PAGE_ROWS = 50;
/** The most characters of a search that are read. */
export const SEARCH_MOST = 80;

/** What the table shows of the list: a search, the filters, an order and a page. */
export interface View {
  q: string;
  type: "" | "pvp" | "pve";
  /** A map's name, or "" for every map. */
  map: string;
  /** Only worlds with room. */
  room: boolean;
  /** Only worlds that ask no password. */
  open: boolean;
  /** The column the worlds are ordered by, or "" for the lobby's own order. */
  sort: Column | "";
  desc: boolean;
  /** The page, from 1. */
  page: number;
}

/** The view a fresh page shows: every world in the lobby's order. */
export const VIEW: Readonly<View> = { q: "", type: "", map: "", room: false, open: false, sort: "", desc: false, page: 1 };

/** The columns a visitor chose, as storage kept them, or the screen's own where they chose none. */
export function columnsOf(kept: string | null | undefined, narrow: boolean): Column[] {
  try {
    const said: unknown = JSON.parse(kept ?? "");
    if (Array.isArray(said)) return COLUMNS.filter((c) => c === "name" || said.includes(c));
  } catch {
    // Nothing kept, or nothing that reads: the screen's own.
  }
  return [...(narrow ? COLUMNS_NARROW : COLUMNS_WIDE)];
}

/** Words as a search compares them: no case, no accents, one width. */
export const fold = (text: string): string => text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();

/** A world of the table, with what a search and an order read off it. */
export interface Row {
  world: Listing;
  /** Its place in the lobby's order. */
  place: number;
  /** Its place by survivors and then name, with no featured world put first. */
  plain: number;
  /** Its address's host name. */
  host: string;
  /** The most survivors of its day, or -1 where no hour was heard. */
  peak: number;
  /** Its tags as one line: rates 3x, region eu. */
  tags: string;
  /** Its map, its name and everything a search reads, folded. */
  map: string;
  name: string;
  words: string;
}

export interface Table {
  rows: Row[];
  /** The maps present, the one with the most worlds first. `key` is the folded name a view's map is compared with. */
  maps: { name: string; key: string; count: number }[];
  pve: number;
  pvp: number;
  /** Each column's sort keys, made when first asked for. */
  keys: Partial<Record<Column, Float64Array>>;
}

const reader = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Each text's place among `texts` as a reader orders them, equal texts sharing a place; NaN for "". */
function places(texts: readonly string[]): Float64Array {
  const sorted = [...new Set(texts)].sort(reader.compare), place = new Map<string, number>();
  let at = -1;
  sorted.forEach((text, i) => place.set(text, i > 0 && reader.compare(sorted[i - 1]!, text) === 0 ? at : ++at));
  return Float64Array.from(texts, (text) => (text === "" ? NaN : place.get(text)!));
}

/** A release as one number that orders as releases do, or NaN for none. */
const releaseNumber = (version: string): number => (version ? version.split(".").reduce((sum, part) => sum * 10_000 + Number(part), 0) : NaN);

/** The table of the lobby's worlds, which come in the lobby's order. */
export function tableOf(worlds: readonly Listing[]): Table {
  const rows = worlds.map((world, place): Row => {
    const tags = Object.entries(world.tags), reach = world.address.replace(/^https?:\/\//, "");
    return {
      world, place, plain: 0, host: reach.split("/")[0]!, peak: peaksRead(world.peaks)?.most ?? -1, tags: tags.map(([name, value]) => `${name} ${value}`).join(", "),
      map: fold(world.map), name: fold(world.name),
      words: fold([world.name, world.map, world.about, reach, ...tags.map(([name, value]) => `${name}=${value}`)].join("\n")),
    };
  });
  const names = places(rows.map((r) => r.world.name));
  [...rows].sort((a, b) => b.world.players - a.world.players || names[a.place]! - names[b.place]! || a.place - b.place).forEach((r, i) => (r.plain = i));
  const maps = new Map<string, { name: string; key: string; count: number }>();
  for (const r of rows) {
    const had = maps.get(r.map);
    if (had) had.count++;
    else maps.set(r.map, { name: r.world.map, key: r.map, count: 1 });
  }
  const pve = rows.filter((r) => r.world.pve).length;
  return { rows, maps: [...maps.values()].sort((a, b) => b.count - a.count || reader.compare(a.name, b.name)), pve, pvp: rows.length - pve, keys: { name: names } };
}

/** What a column orders each row by: a number that grows down the column, NaN where the world says nothing. */
function keysOf(table: Table, column: Column): Float64Array {
  const had = table.keys[column];
  if (had) return had;
  const { rows } = table, text = (of: (r: Row) => string) => places(rows.map(of)), number = (of: (r: Row) => number) => Float64Array.from(rows, of);
  const make: Record<Column, () => Float64Array> = {
    name: () => text((r) => r.world.name),
    map: () => text((r) => r.world.map),
    type: () => number((r) => Number(r.world.pve)),
    survivors: () => number((r) => r.world.players),
    peak: () => number((r) => (r.peak < 0 ? NaN : r.peak)),
    release: () => number((r) => releaseNumber(r.world.version)),
    // A world listed longer has the larger key.
    listed: () => number((r) => (r.world.since > 0 ? -r.world.since : NaN)),
    host: () => text((r) => r.host),
    tags: () => text((r) => r.tags),
    discord: () => text((r) => r.world.discord),
    about: () => text((r) => r.world.about),
  };
  return (table.keys[column] = make[column]());
}

/**
 * The rows a view keeps, in its order. Every word of the search must be in a world's name, map, blurb, tags or address.
 * In the lobby's own order a search puts the worlds it finds by name first. In a column's order equal worlds go by
 * survivors and then name, and a world that says nothing for the column is last either way.
 */
export function matching(table: Table, view: Readonly<View>): Row[] {
  const terms = fold(view.q.slice(0, SEARCH_MOST)).split(/\s+/).filter(Boolean), map = fold(view.map);
  const kept = table.rows.filter((r) =>
    (view.type === "" || (view.type === "pve") === r.world.pve) && (map === "" || r.map === map) && (!view.room || hasRoom(r.world)) && (!view.open || !r.world.password) && terms.every((term) => r.words.includes(term)));
  if (view.sort === "") {
    if (terms.length === 0) return kept;
    const named = (r: Row): boolean => terms.every((term) => r.name.includes(term));
    return [...kept.filter(named), ...kept.filter((r) => !named(r))];
  }
  const keys = keysOf(table, view.sort), way = view.desc ? -1 : 1;
  return kept.sort((a, b) => {
    const ka = keys[a.place]!, kb = keys[b.place]!, none = Number(Number.isNaN(ka)) - Number(Number.isNaN(kb));
    return none || (Number.isNaN(ka) ? 0 : way * (ka - kb)) || a.plain - b.plain;
  });
}

/** The page of `count` rows that `page` asks for, kept among the pages there are: its rows are `from` up to `to`. */
export function pageOf(count: number, page: number): { page: number; pages: number; from: number; to: number } {
  const pages = Math.max(1, Math.ceil(count / PAGE_ROWS)), at = Math.min(pages, Math.max(1, Math.floor(page) || 1));
  return { page: at, pages, from: (at - 1) * PAGE_ROWS, to: Math.min(count, at * PAGE_ROWS) };
}

/** The view after a press on a column's head: that column's first order, or the other way round where it is the order already. */
export function sortedBy(view: Readonly<View>, column: Column): View {
  return { ...view, sort: column, desc: view.sort === column ? !view.desc : LARGEST_FIRST.includes(column), page: 1 };
}

/**
 * The view a page's address names after `#`: q, type, map, room, open, sort (-name for the other way round) and page.
 * No fragment is the view a fresh page shows. A plain anchor of the page (#host) names no view, so the page keeps its own.
 */
export function viewOf(hash: string): View | undefined {
  const text = hash.replace(/^#/, "");
  if (text === "") return { ...VIEW };
  if (!text.includes("=")) return undefined;
  const said = new Map<string, string>();
  for (const part of text.split("&")) {
    const cut = part.indexOf("=");
    try {
      if (cut > 0) said.set(part.slice(0, cut), decodeURIComponent(part.slice(cut + 1).replace(/\+/g, " ")));
    } catch {
      // A value no address can hold is left out.
    }
  }
  const sort = said.get("sort") ?? "", column = COLUMNS.find((c) => c === sort.replace(/^-/, "")), type = said.get("type"), page = Number(said.get("page"));
  return {
    q: (said.get("q") ?? "").slice(0, SEARCH_MOST),
    type: type === "pve" || type === "pvp" ? type : "",
    map: (said.get("map") ?? "").slice(0, 80),
    room: said.get("room") === "1",
    open: said.get("open") === "1",
    sort: column ?? "",
    desc: column !== undefined && sort.startsWith("-"),
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

/** A view as the address holds it after `#`, or "" for the view a fresh page shows. */
export function hashOf(view: Readonly<View>): string {
  const q = view.q.trim(), parts = [
    q && `q=${encodeURIComponent(q)}`,
    view.type && `type=${view.type}`,
    view.map && `map=${encodeURIComponent(view.map)}`,
    view.room && "room=1",
    view.open && "open=1",
    view.sort && `sort=${view.desc ? "-" : ""}${view.sort}`,
    view.page > 1 && `page=${view.page}`,
  ].filter(Boolean);
  return parts.length ? `#${parts.join("&")}` : "";
}
