// The lobby page's list (site/page/lobby.ts): its state from what the lists answered, its order, what it reads off a
// listing, how long it waits before it asks a list again, and the answer it keeps for when a list does not answer.
import { READ_AGAIN } from "../../shared/listing.ts";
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
  return lobbyOf(answers?.map((a) => (a === null || a === undefined ? null : listingsOf(a))));
}

/** The lobby from each list's listings as `listingsOf` read them, null for a list that gave none: what `lobby` does after its reading. */
export function lobbyOf(read: readonly (Listing[] | null)[] | undefined): Lobby {
  if (!read) return { state: "loading", worlds: [] };
  const all = mergeListings(read);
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

/** How long ago something was, in a person's words: a moment ago, 6 minutes ago. */
export const agoWords = (ms: number): string => (ms < 60_000 ? "a moment ago" : `${spanWords(ms)} ago`);

/** The longest the wait grows to while a list does not answer, in seconds. A list's own word may be longer. */
export const FAILED_WAIT_MOST = 600;

/**
 * The seconds a reader waits before it asks a list again. `said` is what the list's answer gave in its AGAIN_HEADER,
 * kept within READ_AGAIN; a list that says nothing is asked in a minute. After `failures` askings in a row that got no
 * list, the wait doubles from a minute up to FAILED_WAIT_MOST.
 */
export function waitAgain(said: string | null | undefined, failures = 0): number {
  const given = said === null || said === undefined || said.trim() === "" ? NaN : Number(said);
  const asked = Number.isFinite(given) ? Math.min(READ_AGAIN.most, Math.max(READ_AGAIN.least, Math.ceil(given))) : READ_AGAIN.least;
  return failures > 0 ? Math.max(asked, Math.min(FAILED_WAIT_MOST, READ_AGAIN.least * 2 ** (failures - 1))) : asked;
}

/** How old a kept answer may be and still be shown, in ms. */
export const KEPT_GOOD_MS = 24 * 3_600_000;

/** A list's last answer as the page keeps it: when it came, in ms since 1970, and its worlds online. */
export interface Kept {
  at: number;
  rows: Listing[];
}

/** A list's answer as it is kept: the worlds online that can be listed, and the time. Only a list of rows is an answer. */
export const keptOf = (answer: unknown, at: number): Kept | undefined => (Array.isArray(answer) ? { at, rows: listingsOf(answer).filter((w) => w.online) } : undefined);

/** The answers storage kept, by each list's address, without those that cannot be read, are over a day old at `now` or are from a time to come. */
export function keptRead(text: string | null | undefined, now: number): Record<string, Kept> {
  const good: Record<string, Kept> = {};
  try {
    const said: unknown = JSON.parse(text ?? "");
    for (const [list, kept] of Object.entries(said && typeof said === "object" && !Array.isArray(said) ? said : {})) {
      const at: unknown = kept?.at, age = typeof at === "number" ? now - at : NaN;
      if (age > -60_000 && age < KEPT_GOOD_MS && Array.isArray(kept.rows)) good[list] = keptOf(kept.rows, at as number)!;
    }
  } catch {
    // Nothing kept, or nothing that reads.
  }
  return good;
}
