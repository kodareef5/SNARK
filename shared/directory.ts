// A server list as ARK has one: a world announces its address, and the list reads there what the world says of itself.

import { listing, listsOf, tagsOf, type Listed } from "./listing.ts";

/** A SQL store, synchronous: bun:sqlite fits it, and so does a Durable Object's sql.exec. */
export interface Catalog {
  /** Rows changed. */
  run(sql: string, ...values: (string | number)[]): number;
  all<T>(sql: string, ...values: (string | number)[]): T[];
}

/** A listed world: what it says of itself, its public address, when it last announced, the keeper's mark and its history. */
export interface Listing extends Listed {
  address: string;
  seen: number;
  featured: boolean;
  /** When the list first listed it, in milliseconds since 1970. */
  since: number;
  /** The most players seen in each of its last hours, oldest first and ending with the hour asked for; -1 is an hour unheard. */
  peaks: number[];
}
/** What a list reads of a world: what it says of itself, and the host names of the lists it asks to be in. */
export interface Said extends Listed {
  lists: readonly string[];
}
/** Reads what a world at an address says of itself, or null if nothing there is a world that asks to be listed. */
export type ReadWorld = (address: string) => Promise<Said | null>;

// `shared` is typed without the web's names, so those used here are spelled out.
interface Stream {
  getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> };
}
interface Asked {
  url: string;
  method: string;
  headers: { get(name: string): string | null };
  body: Stream | null;
}
interface Address {
  protocol: string;
  hostname: string;
  port: string;
  username: string;
  password: string;
  pathname: string;
  search: string;
  hash: string;
  href: string;
}
declare global {
  interface Response {}
}
const web = globalThis as unknown as {
  URL: new (url: string, base?: string) => Address;
  fetch(url: string, init: { redirect: "manual"; signal: unknown; headers: Record<string, string> }): Promise<Pick<Asked, "headers" | "body"> & { status: number }>;
  AbortController: new () => { signal: unknown; abort(): void };
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
  TextDecoder: new () => { decode(bytes: Uint8Array): string };
  Response: { json(data: unknown, init: { status: number; headers: Record<string, string> }): Response };
};

/** The listings one host name may have. */
const MOST_A_HOST = 16;
/** A world unheard for a day is left out of search, and after a week its row is gone. */
const SHOWN_MS = 86_400_000;
const KEPT_MS = 7 * SHOWN_MS;
/** One read of a world per this, however often it or anyone else announces it. */
const REREAD_MS = 30_000;
/** The listings a list holds, hidden ones apart. */
const MOST_LISTINGS = 1024;
/** The reads at once of addresses the list does not hold, and of worlds it does. */
const MOST_READING = 16;
const MOST_REREADING = 64;
/** Announcements from one requester in a minute, and the requesters counted at once. */
const MOST_ASKED = 30;
const MOST_REQUESTERS = 4096;
const WORLD_BYTES = 65536;
const POST_BYTES = 4096;
/** The longest address a list takes. */
export const ADDRESS_MAX = 128;
/** A quick tunnel's address, which never comes back once its tunnel stops. */
const QUICK = /^https:\/\/[^/]+\.trycloudflare\.com\//;
/** The hours of peaks a list keeps of a world, as a title takes them (client/core/directories.ts). */
export const PEAKS_MOST = 24;
const hourOf = (ms: number) => Math.floor(ms / 3_600_000);

/** A world's hourly peaks, oldest first, and the hour of the clock its last one is of. */
export interface Peaks {
  peaks: number[];
  hour: number;
}

/**
 * A world's peaks at the hour `hour`: each hour since its last is unheard (-1), the last is no less than `players`,
 * and no more than PEAKS_MOST are kept. A clock that went back counts into the last hour it reached.
 */
export function peaksAt(had: Peaks | null, hour: number, players = -1): Peaks {
  const peaks = had ? [...had.peaks] : [];
  // However long a world was unheard, no more hours are filled than are kept.
  for (let h = had ? Math.max(had.hour, hour - PEAKS_MOST) : hour; h < hour; h++) peaks.push(-1);
  const kept = peaks.length ? peaks.slice(-PEAKS_MOST) : [-1];
  kept[kept.length - 1] = Math.max(kept[kept.length - 1]!, players);
  return { peaks: kept, hour: had ? Math.max(had.hour, hour) : hour };
}

type Row = Omit<Listing, "password" | "pve" | "tags" | "featured" | "peaks"> & { password: number; pve: number; tags: string; hidden: number; featured: number; peaks: string; hour: number };
const peaksOf = (peaks: string, hour: number): Peaks => ({ peaks: JSON.parse(peaks || "[]"), hour });
/** A row as the list gives it at the hour `hour`, its peaks rolled to then. */
const fromRow = ({ hidden: _, hour: last, ...r }: Row, hour: number): Listing => ({
  ...r,
  password: !!r.password,
  pve: !!r.pve,
  featured: !!r.featured,
  tags: tagsOf(JSON.parse(r.tags || "{}")),
  peaks: peaksAt(peaksOf(r.peaks, last), hour).peaks,
});

/** An answer in JSON. Only a GET's is open to a page of another site: a world announces from a server, never from a page. */
const respond = (data: unknown, status = 200, open = false) =>
  web.Response.json(data, { status, headers: { "cache-control": "no-store", ...(open ? { "access-control-allow-origin": "*", "access-control-allow-methods": "GET" } : {}) } });

/** What is wrong with a request, said to whoever sent it. Any other throw is a fault of the list. */
export class Refused extends Error {}
/** What a list says when the fault is its own. */
export const RESTING = "The list is resting. Try again later.";

/** The seconds a world waits before it announces again, from a list's reply: 60 to 900, and 60 where it gives none. */
export const againOf = (raw: unknown) => Math.min(900, Math.max(60, Math.round(typeof raw === "number" || typeof raw === "string" ? Number(raw) : 0) || 0));

/** A world's address as a list takes it: HTTPS on the standard port, a domain name, a path ending in a slash, at most ADDRESS_MAX characters. */
export function listingAddress(raw: unknown): Address {
  const no = () => new Refused(`A listed world needs its public HTTPS address on the standard port (443), by domain name, in at most ${ADDRESS_MAX} characters.`);
  let u: Address;
  try {
    u = new web.URL(String(raw));
  } catch {
    throw no();
  }
  if (u.protocol !== "https:" || u.port || u.username || u.password || u.search || u.hash || !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname)) throw no();
  u.pathname = u.pathname.replace(/\/?$/, "/");
  if (u.href.length > ADDRESS_MAX) throw no();
  return u;
}

/** An IPv6 address as its eight groups, a dotted tail read as two of them; null for anything else. */
export function groupsOf(ip: string): number[] | null {
  // Brackets and a zone (%eth0) are not part of the address.
  let text = ip.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "").toLowerCase();
  const tail = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (tail) {
    const [a, b, c, d] = tail.slice(2).map(Number) as [number, number, number, number];
    if (Math.max(a, b, c, d) > 255) return null;
    text = `${tail[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const [head, rest] = halves.map((half) => (half === "" ? [] : half.split(":"))) as [string[], string[] | undefined];
  // "::" stands for one group of zeros or more.
  const gap = 8 - head.length - (rest?.length ?? 0);
  if (rest ? gap < 1 : gap !== 0) return null;
  const groups = [...head, ...Array.from({ length: rest ? gap : 0 }, () => "0"), ...(rest ?? [])];
  return groups.every((g) => /^[0-9a-f]{1,4}$/.test(g)) ? groups.map((g) => parseInt(g, 16)) : null;
}

/**
 * Who a list counts a requester as, from its address: an IPv6 address is its /64, since one host has all of them, and an
 * IPv4 address is itself, however it is written. Every host of a list gives its requester through this.
 */
export function requesterOf(ip: string): string {
  const g = groupsOf(ip);
  if (!g) return ip.trim();
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return `${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`;
  return `${g.slice(0, 4).map((n) => n.toString(16)).join(":")}::/64`;
}

/** A body's JSON, counted as it comes, so one that never stops sending is cut off at `limit` bytes. */
export async function jsonOf(body: Stream | null, limit: number): Promise<unknown> {
  const reader = body?.getReader();
  if (!reader) throw Error("Empty request");
  const bytes = new Uint8Array(limit);
  let size = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    const part = r.value!;
    if (size + part.length > limit) {
      void reader.cancel().catch(() => {});
      throw Error("Request too large");
    }
    bytes.set(part, size);
    size += part.length;
  }
  return JSON.parse(new web.TextDecoder().decode(bytes.subarray(0, size)));
}

/** Reads a world's entry-world.json, with the lists it names: no redirect followed, at most 64 KB, five seconds for headers and body together. */
export const readWorld: ReadWorld = async (address) => {
  const stop = new web.AbortController();
  let timer: unknown;
  // The timer ends the wait itself too, for a runtime where an abort does not end a body's read.
  const late = new Promise<null>((done) => (timer = web.setTimeout(() => done(null), 5000)));
  const read = async (): Promise<Said | null> => {
    const res = await web.fetch(new web.URL("entry-world.json", address).href, { redirect: "manual", signal: stop.signal, headers: { accept: "application/json" } });
    if (res.status !== 200 || Number(res.headers.get("content-length") ?? 0) > WORLD_BYTES) return null;
    const w = (await jsonOf(res.body, WORLD_BYTES)) as Record<string, unknown> | null;
    const said = w && typeof w === "object" && w.listed === true ? listing(w) : null;
    return said && { ...said, lists: listsOf(w!.lists) };
  };
  try {
    return await Promise.race([read(), late]);
  } catch {
    return null;
  } finally {
    web.clearTimeout(timer);
    // Ends a read the timer cut short, and lets go of a body that was not read to its end.
    stop.abort();
  }
};

/** What a list answers a request before it looks at its worlds, or null: a preflight, or a method the path does not take. */
export function unasked(method: string, pathname: string): Response | null {
  if (method === "OPTIONS") return respond({}, 200, true);
  if (method === "GET") return null;
  if (pathname.endsWith("/worlds.json")) return respond({ error: "Use GET." }, 405);
  return method === "POST" ? null : respond({ error: "Use GET or POST." }, 405);
}

/** What a POST asks of a list: JSON of at most 4096 bytes, an object with a string `action`. A throw says what is wrong with it. */
export async function askedOf(req: Pick<Asked, "headers" | "body">): Promise<{ action: string; address?: unknown }> {
  if (!req.headers.get("content-type")?.startsWith("application/json")) throw new Refused("Expected JSON");
  if (Number(req.headers.get("content-length") ?? 0) > POST_BYTES) throw new Refused("Request too large");
  const d = (await jsonOf(req.body, POST_BYTES).catch((e: unknown) => {
    throw new Refused(e instanceof Error && e.message === "Request too large" ? e.message : "Expected JSON");
  })) as { action?: unknown; address?: unknown } | null;
  if (!d || typeof d !== "object" || typeof d.action !== "string") throw new Refused("Unknown directory action.");
  return d as { action: string; address?: unknown };
}

type Announced = { status: number; error?: string; listed?: boolean; again?: number };

/** Whether `host` is the name `above` or a name under it. */
const under = (host: string, above: string) => host === above || host.endsWith(`.${above}`);

export class ServerDirectory {
  /** The seconds between a world's announcements that the list asks for. A world unheard for three of them is offline. */
  readonly again: number;
  private made = false;
  /** The reads going on, each by the list's name and the address, and how many of them are of worlds the list holds. */
  private readonly reading = new Set<string>();
  private rereading = 0;
  /** When each address was last read for a name of the list, and the refusal that came to. */
  private readonly read = new Map<string, { at: number; no?: Announced }>();
  private readonly asked = new Map<string, { since: number; count: number }>();
  /** The rows added or shown so far: a list that grew while a world was read is asked again for room. */
  private grown = 0;
  /** When the worlds unheard for a week were last looked for. */
  private purged = 0;
  private banning = false;
  private readonly store: (make: boolean) => Catalog | null;
  private readonly readFrom: ReadWorld;
  /** `store` gives the catalog, or null where there is none yet and `make` is false: a read never makes one. */
  constructor(store: (make: boolean) => Catalog | null, readFrom: ReadWorld = readWorld, again = 60) {
    this.store = store;
    this.readFrom = readFrom;
    this.again = againOf(again);
  }
  private catalog(make: boolean): Catalog | null {
    const c = this.store(make);
    if (c && !this.made) {
      // A catalog from before a listing had its peaks starts again: a table of another shape has another name.
      for (const old of ["worlds", "listings"]) c.run(`DROP TABLE IF EXISTS ${old}`);
      c.run(
        "CREATE TABLE IF NOT EXISTS listed (address TEXT PRIMARY KEY, name TEXT, map TEXT, mapId TEXT, version TEXT, password INTEGER, players INTEGER, max INTEGER, seen INTEGER, hidden INTEGER NOT NULL DEFAULT 0, featured INTEGER NOT NULL DEFAULT 0, pve INTEGER, about TEXT, discord TEXT, tags TEXT, since INTEGER, peaks TEXT, hour INTEGER)",
      );
      this.made = true;
    }
    return c;
  }
  private online(seen: number, now: number) {
    return seen > now - 3000 * this.again;
  }
  /** Every world, hidden ones too, for the keeper. */
  worlds(now = Date.now()) {
    return (this.catalog(false)?.all<Row>("SELECT * FROM listed ORDER BY address") ?? []).map((r) => ({ ...fromRow(r, hourOf(now)), hidden: !!r.hidden, online: this.online(r.seen, now) }));
  }
  /** Keep a world out of search, however often it announces, or let it back; false if the list has never heard of it. */
  hide(address: string, yes = true) {
    const done = (this.catalog(false)?.run("UPDATE listed SET hidden=? WHERE address=?", Number(yes), address) ?? 0) > 0;
    if (done && !yes) this.grown++;
    return done;
  }
  /** Put a world first in search, or no longer; false if the list has never heard of it. */
  feature(address: string, yes = true) {
    return (this.catalog(false)?.run("UPDATE listed SET featured=? WHERE address=?", Number(yes), address) ?? 0) > 0;
  }
  /** Forget a world until it next announces. */
  remove(address: string) {
    return (this.catalog(false)?.run("DELETE FROM listed WHERE address=? AND hidden=0", address) ?? 0) > 0;
  }
  /** Whether `db` holds bans. Their table is made by the first ban, which the keeper's command may make from another process. */
  private bansIn(db: Catalog): boolean {
    if (this.banning) return true;
    try {
      db.all("SELECT 1 FROM banned LIMIT 1");
      return (this.banning = true);
    } catch {
      return false;
    }
  }
  /** The banned name that `host` is or is under, or "". */
  private bannedOf(db: Catalog | null, host: string): string {
    if (!db || !this.bansIn(db)) return "";
    const names = host.split(".").map((_, i, labels) => labels.slice(i).join("."));
    return db.all<{ host: string }>(`SELECT host FROM banned WHERE host IN (${names.map(() => "?").join(",")}) LIMIT 1`, ...names)[0]?.host ?? "";
  }
  /** The host names the keeper banned. */
  bans(): string[] {
    const db = this.catalog(false);
    return db && this.bansIn(db) ? db.all<{ host: string }>("SELECT host FROM banned ORDER BY host").map((b) => b.host) : [];
  }
  /** Ban a host name and every name under it: its worlds are forgotten, hidden ones too, and none is listed again. False if `raw` is no host name. */
  ban(raw: string): boolean {
    const host = raw.trim().toLowerCase().replace(/\.$/, "");
    // A name with no dot would be every world of a top-level domain.
    if (host.length > 253 || !/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(host)) return false;
    const db = this.catalog(true)!;
    db.run("CREATE TABLE IF NOT EXISTS banned (host TEXT PRIMARY KEY)");
    this.banning = true;
    db.run("INSERT OR IGNORE INTO banned (host) VALUES (?)", host);
    for (const { address } of db.all<{ address: string }>("SELECT address FROM listed")) if (under(new web.URL(address).hostname, host)) db.run("DELETE FROM listed WHERE address=?", address);
    return true;
  }
  /** Lift a ban; false if there was none of that name. */
  unban(raw: string): boolean {
    const db = this.catalog(false);
    return !!db && this.bansIn(db) && db.run("DELETE FROM banned WHERE host=?", raw.trim().toLowerCase().replace(/\.$/, "")) > 0;
  }
  /** Search: every world heard from in the last day and not hidden, featured ones first, with whether it is online. */
  search(now = Date.now()) {
    const db = this.catalog(false);
    return (db?.all<Row>("SELECT * FROM listed WHERE hidden=0 AND seen>? ORDER BY featured DESC,name,address", now - SHOWN_MS) ?? []).flatMap((r) => {
      const online = this.online(r.seen, now);
      if (online || !QUICK.test(r.address)) return [{ ...fromRow(r, hourOf(now)), online }];
      db!.run("DELETE FROM listed WHERE address=?", r.address);
      return [];
    });
  }
  /** The worlds online, as a wiki's maps list them (worlds.json). */
  live(now = Date.now()) {
    return this.search(now).flatMap(({ name, map, mapId, address, players, max, online }) => (online ? [{ name, map, mapId, address, players, max }] : []));
  }
  /** Why a list with catalog `db` has no room for a world it does not hold at `at`, or null if it has. */
  private full(db: Catalog, at: Address, now: number): Announced | null {
    // The one read of the whole table. Hidden worlds hold no place.
    const shown = () => db.all<{ n: number }>("SELECT count(*) AS n FROM listed WHERE hidden=0")[0]!.n;
    let n = shown();
    // A full list forgets the worlds unheard for a week, and looks for them once an hour at most.
    if (n >= MOST_LISTINGS && this.purged <= now - 3_600_000) {
      this.purged = now;
      if (db.run("DELETE FROM listed WHERE seen<? AND hidden=0", now - KEPT_MS)) n = shown();
    }
    if (n >= MOST_LISTINGS) return { status: 507, error: "Directory full." };
    // A host's worlds are the keys from its first address to its last, so they are counted with no look at the rest.
    const from = `https://${at.hostname}/`,
      to = `https://${at.hostname}0`;
    const held = () => db.all<{ n: number }>("SELECT count(*) AS n FROM listed WHERE address>=? AND address<?", from, to)[0]!.n;
    if (held() < MOST_A_HOST) return null;
    db.run("DELETE FROM listed WHERE address>=? AND address<? AND seen<? AND hidden=0", from, to, now - KEPT_MS);
    return held() < MOST_A_HOST ? null : { status: 409, error: `A list takes ${MOST_A_HOST} worlds a host name, and ${at.hostname} has them.` };
  }
  /** Keeps what an address came to for a name of the list, for the 30 s it is not read again. */
  private remember(key: string, now: number, no?: Announced) {
    if (this.read.size >= 4096) for (const [k, r] of this.read) if (r.at <= now - REREAD_MS) this.read.delete(k);
    const said: { at: number; no?: Announced } = no ? { at: now, no } : { at: now };
    this.read.set(key, said);
    return said;
  }
  /**
   * A world at `raw` asks to be listed: read it, and list what it says. `list` is the host name the announcement came
   * to, which the world must name among its lists; "" is the world's own list, which asks nobody.
   */
  async announce(raw: unknown, requester: string, now = Date.now(), list = ""): Promise<Announced> {
    const at = listingAddress(raw),
      address = at.href;
    const mine = this.asked.get(requester);
    if (mine && mine.since >= now - 60_000) {
      if (++mine.count > MOST_ASKED) return { status: 429, error: "Too many announcements. Announce once a minute.", again: this.again };
    } else {
      // A full table lets go of those who last asked over a minute ago, and of no one else: their counts stand.
      if (!mine && this.asked.size >= MOST_REQUESTERS) for (const [who, a] of this.asked) if (a.since < now - 60_000) this.asked.delete(who);
      // One there is still no room for goes uncounted: whoever filled the table has that many requesters to send from anyway.
      if (mine || this.asked.size < MOST_REQUESTERS) this.asked.set(requester, { since: now, count: 1 });
    }
    const had = this.catalog(false);
    // A listed world's last read is its row's `seen`, so a list that lost its memory still reads it once in 30 s.
    const [row] = had?.all<{ seen: number }>("SELECT seen FROM listed WHERE address=?", address) ?? [];
    if (row && row.seen > now - REREAD_MS) return { status: 202, again: this.again };
    // Kept by the list's name too, so an announcement through another name cannot stand in a world's own way.
    const key = `${list} ${address}`;
    // An address read lately is told what that read came to, and one being read is not read twice.
    const last = this.read.get(key);
    if ((last && last.at > now - REREAD_MS) || this.reading.has(key)) return last?.no ?? { status: 202, again: this.again };
    const banned = this.bannedOf(had, at.hostname);
    if (banned) return { status: 403, error: `The keeper of this list has banned ${banned}.` };
    // A world the list holds is read outside the places strangers share, so addresses that never answer cannot keep it out.
    if (row ? this.rereading >= MOST_REREADING : this.reading.size - this.rereading >= MOST_READING) return { status: 429, error: "Directory busy. Try again in a minute.", again: this.again };
    const grown = this.grown;
    const refused = !row && had ? this.full(had, at, now) : null;
    if (refused) {
      this.remember(key, now, refused);
      return refused;
    }
    const said = this.remember(key, now);
    this.reading.add(key);
    if (row) this.rereading++;
    try {
      const w = await this.readFrom(address).catch(() => null);
      if (!w) return (said.no = { status: 422, error: "No world that asks to be listed answers at that address." });
      if (list && !w.lists.includes(list)) return (said.no = { status: 422, error: `This list is ${list}, and the world at ${address} does not ask to be listed there.` });
      const db = this.catalog(true)!;
      // A ban made while the world was read holds too.
      const since = this.bannedOf(db, at.hostname);
      if (since) return (said.no = { status: 403, error: `The keeper of this list has banned ${since}.` });
      // Its peaks are read here and written with the rest, in the one statement. `since` is written only with a new row.
      const [kept] = db.all<Pick<Row, "peaks" | "hour">>("SELECT peaks,hour FROM listed WHERE address=?", address);
      // A new row asks for room again if the list changed while its world was read: others of its host may have been listed.
      const late = !kept && (row || this.grown !== grown) ? this.full(db, at, now) : null;
      if (late) return (said.no = late);
      const { peaks, hour } = peaksAt(kept ? peaksOf(kept.peaks, kept.hour) : null, hourOf(now), w.players);
      db.run(
        "INSERT INTO listed (address,name,map,mapId,version,password,players,max,seen,pve,about,discord,tags,since,peaks,hour) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(address) DO UPDATE SET name=excluded.name,map=excluded.map,mapId=excluded.mapId,version=excluded.version,password=excluded.password,players=excluded.players,max=excluded.max,seen=excluded.seen,pve=excluded.pve,about=excluded.about,discord=excluded.discord,tags=excluded.tags,peaks=excluded.peaks,hour=excluded.hour",
        address, w.name, w.map, w.mapId, w.version, Number(w.password), w.players, w.max, now, Number(w.pve), w.about, w.discord, JSON.stringify(w.tags), now, JSON.stringify(peaks), hour,
      );
      if (!kept) this.grown++;
      return { status: 200, listed: true, again: this.again };
    } finally {
      this.reading.delete(key);
      if (row) this.rereading--;
    }
  }
  /** Answers /directory, and /worlds.json where the request's path ends in it. A fault of the list's own is a 503 in plain words. */
  async answer(req: Asked, requester: string): Promise<Response> {
    const { pathname, hostname } = new web.URL(req.url);
    const early = unasked(req.method, pathname);
    if (early) return early;
    const open = req.method === "GET";
    try {
      if (open) return respond(pathname.endsWith("/worlds.json") ? this.live() : this.search(), 200, true);
      const d = await askedOf(req);
      if (d.action !== "announce") throw new Refused("Unknown directory action.");
      const { status, ...rest } = await this.announce(d.address, requester, Date.now(), hostname);
      return respond(status < 300 ? { ok: true, ...rest } : rest, status);
    } catch (e) {
      return e instanceof Refused ? respond({ error: e.message }, 400, open) : respond({ error: RESTING }, 503, open);
    }
  }
}

type Keep = (list: ServerDirectory, name: string) => boolean;
/** The keeper's verbs, each done to a world of a list by its address, or to a host name: false if the list has no such world or ban. */
export const keeperVerbs: ReadonlyMap<string, Keep> = new Map<string, Keep>([
  ["hide", (list, address) => list.hide(address)],
  ["show", (list, address) => list.hide(address, false)],
  ["remove", (list, address) => list.remove(address)],
  ["feature", (list, address) => list.feature(address)],
  ["unfeature", (list, address) => list.feature(address, false)],
  ["ban", (list, host) => list.ban(host)],
  ["unban", (list, host) => list.unban(host)],
]);
