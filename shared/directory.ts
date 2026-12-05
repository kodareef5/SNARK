// A server list as ARK has one: a world announces its address, and the list reads there what the world says of itself.

import { listing, tagsOf, type Listed } from "./listing.ts";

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
/** Reads what a world at an address says of itself, or null if nothing there is a world that asks to be listed. */
export type ReadWorld = (address: string) => Promise<Listed | null>;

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
/** A world unheard for a week is gone. */
const KEPT_MS = 7 * 86_400_000;
/** One read of a world per this, however often it or anyone else announces it. */
const REREAD_MS = 30_000;
const MOST_LISTINGS = 4096;
const MOST_READING = 16;
/** Announcements from one requester in a minute. */
const MOST_ASKED = 30;
const WORLD_BYTES = 65536;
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

const respond = (data: unknown, status = 200) =>
  web.Response.json(data, {
    status,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "cache-control": "no-store",
    },
  });

/** The seconds a world waits before it announces again, from a list's reply: 60 to 900, and 60 where it gives none. */
export const againOf = (raw: unknown) => Math.min(900, Math.max(60, Math.round(Number(raw)) || 0));

/** A world's address as a list takes it: HTTPS on the standard port, a domain name, a path ending in a slash. */
export function listingAddress(raw: unknown): Address {
  const u = new web.URL(String(raw));
  if (u.protocol !== "https:" || u.port || u.username || u.password || u.search || u.hash || !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) || u.href.length > 512)
    throw Error("A listed world needs its public HTTPS address on the standard port (443), by domain name.");
  u.pathname = u.pathname.replace(/\/?$/, "/");
  return u;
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

/** Reads a world's entry-world.json: no redirect followed, at most 64 KB, five seconds for headers and body together. */
export const readWorld: ReadWorld = async (address) => {
  const stop = new web.AbortController();
  let timer: unknown;
  // The timer ends the wait itself too, for a runtime where an abort does not end a body's read.
  const late = new Promise<null>((done) => (timer = web.setTimeout(() => done(null), 5000)));
  const read = async (): Promise<Listed | null> => {
    const res = await web.fetch(new web.URL("entry-world.json", address).href, { redirect: "manual", signal: stop.signal, headers: { accept: "application/json" } });
    if (res.status !== 200 || Number(res.headers.get("content-length") ?? 0) > WORLD_BYTES) return null;
    const w = (await jsonOf(res.body, WORLD_BYTES)) as Record<string, unknown> | null;
    return w && typeof w === "object" && w.listed === true ? listing(w) : null;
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

type Announced = { status: number; error?: string; listed?: boolean; again?: number };

export class ServerDirectory {
  /** The seconds between a world's announcements that the list asks for. A world unheard for three of them is offline. */
  readonly again: number;
  private made = false;
  private readonly reading = new Set<string>();
  /** When each address was last read, and the refusal that read came to. */
  private readonly read = new Map<string, { at: number; no?: Announced }>();
  private readonly asked = new Map<string, { since: number; count: number }>();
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
    return (this.catalog(false)?.run("UPDATE listed SET hidden=? WHERE address=?", Number(yes), address) ?? 0) > 0;
  }
  /** Put a world first in search, or no longer; false if the list has never heard of it. */
  feature(address: string, yes = true) {
    return (this.catalog(false)?.run("UPDATE listed SET featured=? WHERE address=?", Number(yes), address) ?? 0) > 0;
  }
  /** Forget a world until it next announces. */
  remove(address: string) {
    return (this.catalog(false)?.run("DELETE FROM listed WHERE address=? AND hidden=0", address) ?? 0) > 0;
  }
  /** Search: every world heard from in the last week and not hidden, featured ones first, with whether it is online. */
  search(now = Date.now()) {
    const db = this.catalog(false);
    return (db?.all<Row>("SELECT * FROM listed WHERE hidden=0 AND seen>? ORDER BY featured DESC,name,address", now - KEPT_MS) ?? []).flatMap((r) => {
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
  /** Why a list with catalog `db` has no room for a world at `at`, or null if it has or lists it already. */
  private full(db: Catalog, at: Address, now: number): Announced | null {
    if (db.all("SELECT 1 FROM listed WHERE address=?", at.href).length) return null;
    const count = (where = "", ...values: (string | number)[]) => db.all<{ n: number }>(`SELECT count(*) AS n FROM listed${where}`, ...values)[0]!.n;
    const host = `https://${at.hostname}/`;
    const why = (): Announced | null =>
      count() >= MOST_LISTINGS
        ? { status: 507, error: "Directory full." }
        : count(" WHERE substr(address,1,?)=?", host.length, host) >= MOST_A_HOST
          ? { status: 409, error: `A list takes ${MOST_A_HOST} worlds a host name, and ${at.hostname} has them.` }
          : null;
    if (why()) db.run("DELETE FROM listed WHERE seen<? AND hidden=0", now - KEPT_MS);
    return why();
  }
  /** A world at `raw` asks to be listed: read it, and list what it says. */
  async announce(raw: unknown, requester: string, now = Date.now()): Promise<Announced> {
    const at = listingAddress(raw),
      address = at.href;
    const mine = this.asked.get(requester);
    if (!mine || mine.since < now - 60_000) {
      if (this.asked.size >= 4096) this.asked.clear();
      this.asked.set(requester, { since: now, count: 1 });
    } else if (++mine.count > MOST_ASKED) return { status: 429, error: "Too many announcements. Announce once a minute." };
    // A world read lately is not read again, and is told what that read came to; one being read is not read twice.
    const last = this.read.get(address);
    if ((last && last.at > now - REREAD_MS) || this.reading.has(address)) return last?.no ?? { status: 202, again: this.again };
    if (this.reading.size >= MOST_READING) return { status: 429, error: "Directory busy. Try again in a minute." };
    const had = this.catalog(false);
    const refused = had && this.full(had, at, now);
    if (refused) return refused;
    if (this.read.size >= 4096) for (const [a, r] of this.read) if (r.at <= now - REREAD_MS) this.read.delete(a);
    const said: { at: number; no?: Announced } = { at: now };
    this.reading.add(address);
    this.read.set(address, said);
    try {
      const w = await this.readFrom(address).catch(() => null);
      if (!w) return (said.no = { status: 422, error: "No world that asks to be listed answers at that address." });
      const db = this.catalog(true)!;
      // Asked again, since others of its host may have been listed while it was read.
      const late = this.full(db, at, now);
      if (late) return (said.no = late);
      // Its peaks are read here and written with the rest, in the one statement. `since` is written only with a new row.
      const [had] = db.all<Pick<Row, "peaks" | "hour">>("SELECT peaks,hour FROM listed WHERE address=?", address);
      const { peaks, hour } = peaksAt(had ? peaksOf(had.peaks, had.hour) : null, hourOf(now), w.players);
      db.run(
        "INSERT INTO listed (address,name,map,mapId,version,password,players,max,seen,pve,about,discord,tags,since,peaks,hour) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(address) DO UPDATE SET name=excluded.name,map=excluded.map,mapId=excluded.mapId,version=excluded.version,password=excluded.password,players=excluded.players,max=excluded.max,seen=excluded.seen,pve=excluded.pve,about=excluded.about,discord=excluded.discord,tags=excluded.tags,peaks=excluded.peaks,hour=excluded.hour",
        address, w.name, w.map, w.mapId, w.version, Number(w.password), w.players, w.max, now, Number(w.pve), w.about, w.discord, JSON.stringify(w.tags), now, JSON.stringify(peaks), hour,
      );
      return { status: 200, listed: true, again: this.again };
    } finally {
      this.reading.delete(address);
    }
  }
  /** Answers /directory, and /worlds.json where the request's path ends in it. */
  async answer(req: Asked, requester: string): Promise<Response> {
    try {
      if (req.method === "OPTIONS") return respond({});
      if (new web.URL(req.url).pathname.endsWith("/worlds.json")) return req.method === "GET" ? respond(this.live()) : respond({ error: "Use GET." }, 405);
      if (req.method === "GET") return respond(this.search());
      if (req.method !== "POST") return respond({ error: "Use GET or POST." }, 405);
      if (!req.headers.get("content-type")?.startsWith("application/json")) throw Error("Expected JSON");
      const d = (await jsonOf(req.body, 4096)) as Record<string, unknown> | null;
      if (d?.action !== "announce") return respond({ error: "Unknown directory action." }, 400);
      const { status, ...rest } = await this.announce(d.address, requester);
      return respond(status < 300 ? { ok: true, ...rest } : rest, status);
    } catch (e) {
      return respond({ error: e instanceof Error ? e.message : "Invalid directory request." }, 400);
    }
  }
}

type Keep = (list: ServerDirectory, address: string) => boolean;
/** The keeper's verbs, each done to a world of a list by its address: false if the list has no such world. */
export const keeperVerbs: ReadonlyMap<string, Keep> = new Map<string, Keep>([
  ["hide", (list, address) => list.hide(address)],
  ["show", (list, address) => list.hide(address, false)],
  ["remove", (list, address) => list.remove(address)],
  ["feature", (list, address) => list.feature(address)],
  ["unfeature", (list, address) => list.feature(address, false)],
]);
