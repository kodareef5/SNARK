// A world on the title is a cluster: the maps that share its players and travel. A map outside a cluster is a world alone.
import type { EntrySurvivor, Placed, Remembered } from "./entry-state.ts";

export interface MapRow {
  address: string;
  name: string;
  map: string;
  players: number;
  max: number;
  online?: boolean;
  password?: boolean;
  featured?: boolean;
  /** The cluster the map runs in; "" or missing for a map alone. */
  cluster?: string;
  /** The world's name, the same on every map of a cluster. */
  world?: string;
  signin?: { method: string };
}

/** The scheme and host of an address as a browser writes it (worldUrl). */
const originOf = (address: string): string => /^[a-z][a-z0-9+.-]*:\/\/[^/]+/i.exec(address)?.[0] ?? address;
/** Maps of one cluster at one origin are one world; any other map is a world alone. */
export const worldKey = (w: MapRow): string => (w.cluster ? originOf(w.address) + "|" + w.cluster : w.address);

const open = (m: MapRow): boolean => m.online !== false && (m.max === 0 || m.players < m.max);

/** One row per world, in the rows' order. A world of one map is that map's row, named as its world; a larger one sums its maps and lists them. */
export function groupWorlds<W extends MapRow>(rows: readonly W[]): (W & { maps?: W[] })[] {
  const groups = new Map<string, W[]>();
  for (const w of rows) groups.set(worldKey(w), [...(groups.get(worldKey(w)) ?? []), w]);
  return [...groups.values()].map((maps) => {
    const first = maps[0]!;
    if (maps.length === 1) return first.cluster && first.world ? { ...first, name: first.world } : first;
    const sum = (n: (m: W) => number) => maps.reduce((t, m) => t + n(m), 0);
    return {
      ...first,
      name: first.world || first.name,
      maps,
      players: sum((m) => m.players),
      max: maps.some((m) => m.max === 0) ? 0 : sum((m) => m.max),
      online: maps.some((m) => m.online !== false),
      password: maps.some((m) => m.password === true) ? true : maps.some((m) => m.password === false) ? false : undefined,
      featured: maps.some((m) => m.featured === true),
      signin: maps.find((m) => m.signin)?.signin,
    };
  });
}

/** The maps of `home`'s world among `rows`, in their order, with `home` in its own place. */
export function mapsOf<W extends MapRow>(rows: readonly W[], home: W): W[] {
  if (!home.cluster) return [home];
  const maps = rows.filter((r) => worldKey(r) === worldKey(home)).map((r) => (r.address === home.address ? home : r));
  return maps.includes(home) ? maps : [home, ...maps];
}

/** The map a world opens on: where its survivor last played, else the page's own, else the first with room. */
export function homeMap<W extends MapRow>(maps: readonly W[], recent: string | null, here: string | null): W {
  return maps.find((m) => m.address === recent) ?? maps.find((m) => m.address === here) ?? maps.find(open) ?? maps[0]!;
}

/** The maps a new survivor may start on: those of this page's origin that are up. */
export const startMaps = <W extends MapRow>(maps: readonly W[], origin: string): W[] =>
  maps.filter((m) => m.online !== false && originOf(m.address) === origin);

/** Each map's roster in one list, every survivor naming its map. A map with no answer (null) gives a line instead. */
export function mergeRosters(maps: readonly MapRow[], answers: readonly (readonly EntrySurvivor[] | null)[]): { rows: Placed[]; silent: string[] } {
  const rows: Placed[] = [], silent: string[] = [];
  maps.forEach((m, i) => {
    const got = answers[i];
    if (!got) silent.push((m.map || m.name) + " is not answering; survivors there are not shown.");
    else for (const r of got) rows.push({ ...r, world: m.address, server: m.name, map: m.map });
  });
  return { rows, silent };
}

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export const ROSTER_KEY = "snark.survivors.v2";
const nameIn = (raw: string | null): unknown => {
  try {
    return JSON.parse(raw ?? "null")?.name;
  } catch {
    return undefined;
  }
};

/** Forgets the survivors this browser keeps for a world's maps: their rows, the last played on each, and the name if it was one of them. */
export function forgetWorld(store: Store, maps: readonly string[]): void {
  let rows: Remembered[] = [];
  try {
    const all = JSON.parse(store.getItem(ROSTER_KEY) ?? "[]");
    if (Array.isArray(all)) rows = all;
  } catch {}
  const gone = new Set(rows.filter((r) => maps.includes(r?.world)).map((r) => r.name));
  for (const m of maps) {
    gone.add(nameIn(store.getItem("snark.played." + m)) as string);
    store.removeItem("snark.played." + m);
  }
  store.setItem(ROSTER_KEY, JSON.stringify(rows.filter((r) => !maps.includes(r?.world))));
  const name = store.getItem("snark.name");
  if (name !== null && gone.has(name)) store.removeItem("snark.name");
}

/** What the page was doing when it left to sign in. */
export type Intent = "play" | "create" | "roster";
const INTENT_KEY = "snark.signin.intent";
export const keepIntent = (store: Pick<Store, "setItem">, intent: Intent, world: string): void =>
  store.setItem(INTENT_KEY, JSON.stringify({ intent, world }));
/** What a page back from signing in at `world` was doing, read once. */
export function takeIntent(store: Pick<Store, "getItem" | "removeItem">, world: string): Intent | null {
  const raw = store.getItem(INTENT_KEY);
  store.removeItem(INTENT_KEY);
  try {
    const v = JSON.parse(raw ?? "null");
    return v?.world === world && ["play", "create", "roster"].includes(v.intent) ? v.intent : null;
  } catch {
    return null;
  }
}
/** Where a page back from signing in goes: on to create, or to the roster unless the account has no survivors there. */
export const afterSignIn = (intent: Intent, survivors: number): "create" | "roster" =>
  intent === "create" || survivors === 0 ? "create" : "roster";
