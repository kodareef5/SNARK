// The lobby page's list (site/page/lobby.ts): its state from what the lists answered, its order and its filters.
import { worldUrl } from "./address.ts";
import { listingsOf, mergeListings, type Listing } from "./directories.ts";

export type LobbyState = "loading" | "open" | "empty" | "full" | "unreachable";

export interface Lobby {
  state: LobbyState;
  /** The worlds online, in the lobby's order. */
  worlds: Listing[];
}

export interface LobbyFilter {
  text: string;
  map: string;
  access: "" | "open" | "password";
  mode: "" | "pve" | "pvp";
}

export const hasRoom = (w: Pick<Listing, "players" | "max">): boolean => w.players < w.max;

/** Featured worlds first, the others as they came. */
export function featuredFirst<W extends { featured?: boolean }>(rows: readonly W[]): W[] {
  return [...rows].sort((a, b) => Number(b.featured === true) - Number(a.featured === true));
}

/** The lobby's order: featured first, then the most players, then by name. */
export function lobbyOrder(rows: readonly Listing[]): Listing[] {
  return featuredFirst([...rows].sort((a, b) => b.players - a.players || a.name.localeCompare(b.name)));
}

/** The lobby from each list's answer as it parsed, null for a list that gave none. `answers` is undefined until every list was asked. */
export function lobby(answers: readonly unknown[] | undefined): Lobby {
  if (!answers) return { state: "loading", worlds: [] };
  const all = mergeListings(answers.map((a) => (a === null || a === undefined ? null : listingsOf(a))));
  if (!all) return { state: "unreachable", worlds: [] };
  const worlds = lobbyOrder(all.filter((w) => w.online));
  return { state: worlds.length === 0 ? "empty" : worlds.some(hasRoom) ? "open" : "full", worlds };
}

/** The worlds that pass each part of `f` that is set. Every word of its text must be in the name, the map, the blurb or a tag. */
export function lobbyFilter(rows: readonly Listing[], f: Partial<LobbyFilter>): Listing[] {
  const words = (f.text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((w) => {
    const said = [w.name, w.map, w.about, ...Object.entries(w.tags).map(([name, value]) => `${name}=${value}`)].join("\n").toLowerCase();
    return (
      words.every((word) => said.includes(word)) &&
      (!f.map || f.map === w.map) &&
      (!f.access || (f.access === "password") === w.password) &&
      (!f.mode || (f.mode === "pve") === w.pve)
    );
  });
}

/** The maps the worlds run, the one with the most worlds first. */
export function lobbyMaps(rows: readonly Listing[]): string[] {
  const count = new Map<string, number>();
  for (const w of rows) count.set(w.map, (count.get(w.map) ?? 0) + 1);
  return [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)! || a.localeCompare(b));
}

/** The world Play goes to: the first of the lobby's with room and no password. */
export const playTarget = (worlds: readonly Listing[]): Listing | undefined => worlds.find((w) => w.online && hasRoom(w) && !w.password);

/** An address as a person typed it, as a world's: HTTPS unless it names its scheme. Throws with words for that person. */
export function typedAddress(typed: string, base: string): string {
  const raw = typed.trim();
  try {
    // A browser takes spaces and a bare word for a host, where a world has a name with a dot.
    const address = raw && !/\s/.test(raw) ? worldUrl(raw.includes("://") ? raw : "https://" + raw, base) : "";
    const host = /^https?:\/\/(\[|[^/:]+)/.exec(address)?.[1] ?? "";
    if (host === "[" || host === "localhost" || host.includes(".")) return address;
  } catch {
    // Said below, as for nothing typed.
  }
  throw Error("Enter a world's address, like play.example.org.");
}
