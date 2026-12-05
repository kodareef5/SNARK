// The lobby page's list (site/page/lobby.ts): its state from what the lists answered, its order, and what it reads off a listing.
import { worldUrl } from "./address.ts";
import { PEAKS_MOST, listingsOf, mergeListings, type Listing } from "./directories.ts";

export type LobbyState = "loading" | "open" | "empty" | "full" | "unreachable";

export interface Lobby {
  state: LobbyState;
  /** The worlds online, in the lobby's order. */
  worlds: Listing[];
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

/** Each row as `make` draws it, without the rows it throws on: one bad listing must not stop the rest. */
export function eachDrawn<W, R>(rows: readonly W[], make: (row: W) => R): R[] {
  return rows.flatMap((row) => {
    try {
      return [make(row)];
    } catch {
      return [];
    }
  });
}

/**
 * The lobby from each list's answer as it parsed, null for a list that gave none. `answers` is undefined until every list
 * was asked. A world whose address no page can go to is left out, so the state and the totals are of the worlds shown.
 */
export function lobby(answers: readonly unknown[] | undefined): Lobby {
  if (!answers) return { state: "loading", worlds: [] };
  const all = mergeListings(answers.map((a) => (a === null || a === undefined ? null : listingsOf(a))));
  if (!all) return { state: "unreachable", worlds: [] };
  const worlds = lobbyOrder(eachDrawn(all.filter((w) => w.online), (w) => (worldUrl(w.address, w.address), w)));
  return { state: worlds.length === 0 ? "empty" : worlds.some(hasRoom) ? "open" : "full", worlds };
}

/**
 * The world Play goes to: the first featured one with room and no password. Only the list's keeper features a world;
 * its name and its count are the world's own word, so no other world is ever the site's pick.
 */
export const playTarget = (worlds: readonly Listing[]): Listing | undefined => worlds.find((w) => w.featured && w.online && hasRoom(w) && !w.password);

/** The lobby's totals: its worlds, and the survivors on them. */
export function lobbyTotals(worlds: readonly Pick<Listing, "players">[]): { worlds: number; survivors: number } {
  return { worlds: worlds.length, survivors: worlds.reduce((sum, w) => sum + w.players, 0) };
}

const releaseParts = (version: string): number[] | undefined => (/^\d+\.\d+\.\d+$/.test(version) ? version.split(".").map(Number) : undefined);

/** Whether a world's release is older than `newest`. One that names no release is not behind. */
export function releaseBehind(version: string, newest: string): boolean {
  const has = releaseParts(version), top = releaseParts(newest);
  if (!has || !top) return false;
  for (let i = 0; i < 3; i++) if (has[i] !== top[i]) return has[i]! < top[i]!;
  return false;
}

export interface PeaksRead {
  /** The last PEAKS_MOST hours, oldest first and ending with this hour: the most players seen, -1 for an hour unheard, null for one before the list knew the world. */
  hours: (number | null)[];
  /** The most players in any hour heard. */
  most: number;
  /** How many hours ago that was, the latest of equal hours; 0 is this hour. */
  mostAgo: number;
  /** How many hours were heard. */
  heard: number;
}

/** A listing's hourly peaks as its chart draws them, or undefined where no hour was heard. */
export function peaksRead(peaks: readonly number[]): PeaksRead | undefined {
  const known = peaks.slice(-PEAKS_MOST);
  let most = -1, mostAgo = 0, heard = 0;
  known.forEach((n, i) => {
    if (n < 0) return;
    heard++;
    if (n >= most) {
      most = n;
      mostAgo = known.length - 1 - i;
    }
  });
  if (heard === 0) return undefined;
  return { hours: [...Array<null>(PEAKS_MOST - known.length).fill(null), ...known], most, mostAgo, heard };
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** A span of time in a person's words, rounded down: 20 minutes, 3 hours, 12 days. */
export function spanWords(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return count(minutes, "minute");
  if (minutes < 48 * 60) return count(Math.floor(minutes / 60), "hour");
  return count(Math.floor(minutes / 1440), "day");
}

/** An hour of the peaks in words, by how many hours ago it was. */
export const hourWords = (ago: number): string => (ago <= 0 ? "this hour" : `${count(ago, "hour")} ago`);
