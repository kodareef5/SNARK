// What a world says of itself to the server directories it is listed in (D872): the world gives it in its
// entry-world.json, a directory reads it from there and keeps it, and a title shows it. Each of the three keeps only
// what `listing` passes, so a field is checked the same way wherever it is.

/** Short facts for a server list to show, sort and filter by: rates=3x, region=eu, slots=40. */
export type Tags = Record<string, string | number>;

/** What a listed world says of itself, past its address. */
export interface Listed {
  name: string;
  map: string;
  /** The map's id (core:miami), by which a list finds its picture and the wiki its page, or "". */
  mapId: string;
  /** The release the world runs (0.0.18), or "". */
  version: string;
  players: number;
  max: number;
  password: boolean;
  /** ARK's serverPVE: survivors and what they own cannot be harmed by other tribes. */
  pve: boolean;
  /** A line or two about the world. */
  about: string;
  /** Its Discord invite, or "". */
  discord: string;
  tags: Tags;
  /** The cluster it is a map of, and the cluster's name: a title shows a cluster's maps at one origin as one world. */
  cluster?: string;
  world?: string;
}

export const ABOUT_MAX = 300;
export const TAGS_MAX = 12;
const TAG_NAME = /^[a-z][a-z0-9-]{0,23}$/;
const TAG_VALUE_MAX = 40;
const DISCORD = /^https:\/\/(discord\.gg\/[A-Za-z0-9-]{2,32}|discord\.com\/invite\/[A-Za-z0-9-]{2,32})$/;
const MAP_ID = /^[a-z][a-z0-9_-]{0,31}:[a-z0-9][a-z0-9_-]{0,47}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const CLUSTER = /^[A-Za-z0-9._-]{1,40}$/;

/** The list `--list` names: the one a host joins without naming any. "" is none. */
export const OFFICIAL_DIRECTORY = "https://getsnark.com/directory";

/**
 * The header of a list's answer to a GET that says how many seconds a reader waits before it asks again. A list
 * that is short of its day's requests says more, and a reader with no such header waits a minute.
 */
export const AGAIN_HEADER = "x-list-again";
/** The least and the most a reader waits between askings, whatever a list says, in seconds. */
export const READ_AGAIN = { least: 60, most: 900 } as const;

/** A map's id or a release as given, or "" for anything else. */
export const mapIdOf = (raw: unknown) => (typeof raw === "string" && MAP_ID.test(raw) ? raw : "");
export const versionOf = (raw: unknown) => (typeof raw === "string" && VERSION.test(raw) ? raw : "");

/** Words as a list shows them: no control or formatting characters (bidirectional overrides among them), one space between words. Anything but a string or a number is "". */
export const plain = (raw: unknown) =>
  (typeof raw === "string" || typeof raw === "number" ? String(raw) : "")
    .replace(/\s/g, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/ +/g, " ")
    .trim();

/** The first `most` characters of `text`, with none cut in half. */
export const cut = (text: string, most: number) => (text.length <= most ? text : Array.from(text).slice(0, most).join(""));

/** The lists a world may name. */
export const LISTS_MAX = 16;
const LIST_HOST = /^[a-z0-9.:[\]-]{1,253}$/;
/** The host names of the lists a world asks to be in, as its entry-world.json gives them: lowercase, each once, at most LISTS_MAX. */
export const listsOf = (raw: unknown): string[] => (Array.isArray(raw) ? [...new Set(raw.filter((h): h is string => typeof h === "string" && LIST_HOST.test(h)))].slice(0, LISTS_MAX) : []);

/** A Discord invite as given, or "" for anything else. */
export const discordOf = (raw: unknown) => (typeof raw === "string" && DISCORD.test(raw.trim()) ? raw.trim() : "");

/**
 * Tags from a world's ServerTags ("rates=3x, region=eu") or from a listing's object: lowercase names, short values, a
 * number kept a number, the first of a name kept, at most TAGS_MAX. Anything else is dropped, not refused.
 */
export function tagsOf(raw: unknown): Tags {
  const pairs: [string, unknown][] =
    typeof raw === "string"
      ? raw.split(",").flatMap((p): [string, unknown][] => (p.includes("=") ? [[p.slice(0, p.indexOf("=")).trim().toLowerCase(), p.slice(p.indexOf("=") + 1)]] : []))
      : raw && typeof raw === "object" && !Array.isArray(raw)
        ? Object.entries(raw)
        : [];
  const tags: Tags = {};
  for (const [name, v] of pairs) {
    if (Object.keys(tags).length >= TAGS_MAX) break;
    if (!TAG_NAME.test(name) || Object.hasOwn(tags, name) || (typeof v !== "string" && typeof v !== "number")) continue;
    const text = typeof v === "number" ? String(v) : plain(v);
    if (!text || text.length > TAG_VALUE_MAX) continue;
    const n = Number(text);
    tags[name] = /^-?\d+(\.\d+)?$/.test(text) && Number.isFinite(n) ? n : text;
  }
  return tags;
}

/** A count as a world gives it: a number, or a string of one. Anything else is no number. */
const count = (raw: unknown) => (typeof raw === "number" || typeof raw === "string" ? Number(raw) : NaN);

/** What may be listed of what a world says, or null if it is not a world that can be listed. */
export function listing(w: Record<string, unknown>): Listed | null {
  const name = cut(plain(w.name), 80),
    map = cut(plain(w.map), 80),
    players = count(w.players),
    max = count(w.max);
  if (!name || !map || !Number.isInteger(players) || !Number.isInteger(max) || players < 0 || max < 1 || max > 10000 || players > max) return null;
  const cluster = typeof w.cluster === "string" && CLUSTER.test(w.cluster) ? w.cluster : "",
    world = cut(plain(w.world), 80);
  return { name, map, mapId: mapIdOf(w.mapId), version: versionOf(w.version), players, max, password: w.password === true, pve: w.pve === true, about: cut(plain(w.about), ABOUT_MAX), discord: discordOf(w.discord), tags: tagsOf(w.tags), ...(cluster && world ? { cluster, world } : {}) };
}
