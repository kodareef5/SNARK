// A server list as ARK has one: a world announces its address, and the list reads there what the world says of itself.
// From then on the list reads its worlds again itself, those read longest ago first (cascade.ts).

import { AGAIN, BATCH, OWN, dayAt, nextBatch, paceOf, type Budget, type Pace, type Spent, type Turn } from "./cascade.ts";
import { AGAIN_HEADER, listing, listsOf, type Listed } from "./listing.ts";

/** A SQL store, synchronous: bun:sqlite fits it, and so does a Durable Object's sql.exec. */
export interface Catalog {
  /** Rows changed. */
  run(sql: string, ...values: (string | number)[]): number;
  all<T>(sql: string, ...values: (string | number)[]): T[];
  /** The rows it has read and written so far, where the store counts them. */
  rows?(): { read: number; written: number };
}

/** A listed world: what it says of itself, its public address, when the list last read it, the keeper's mark and its history. */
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
/** What a read gives of a world that answered and does not ask to be listed. */
export const UNLISTED = "unlisted";
/** Reads what a world at an address says of itself: UNLISTED if it answers and does not ask to be listed, null if no world could be read there. */
export type ReadWorld = (address: string) => Promise<Said | typeof UNLISTED | null>;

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
  Response: { new (body: string, init: { status: number; headers: Record<string, string> }): Response; json(data: unknown, init: { status: number; headers: Record<string, string> }): Response };
};

/** The listings one host name may have. */
const MOST_A_HOST = 16;
/** A world unheard for a day is left out of search, and after a week its row is gone. */
const SHOWN_MS = 86_400_000;
const KEPT_MS = 7 * SHOWN_MS;
/** One read of a world per this, however often it or anyone else announces it. */
const REREAD_MS = 30_000;
/** The listings a list holds, hidden ones apart. */
const MOST_LISTINGS = 4096;
/** A world found offline is read again after half the time it has been unreachable, and after this at most. */
const RETRY_MOST = 3_600_000;
/** A list whose store refused a batch rests this long before the next. */
const REST_MS = 300_000;
/** The seconds an address not listed waits before it is announced again. */
const SOON = 60;
/** The requests and wake-ups a list about to sleep writes down, where its store holds that many fewer. */
const KEEP_LEAST = 16;
/** The reads at once, by announcements, of addresses the list does not hold, and of worlds it does. */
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

/** A world as a list keeps it: what it said when last read, and what the list knows of it. */
interface Kept extends Listed {
  address: string;
  /** The host name of the list it asked to be on, or "" on a world's own list. */
  via: string;
  /** Its last good read, and its last read of any kind. */
  seen: number;
  tried: number;
  /** As the list last wrote it. Once found offline it stays so until a read of it is good. */
  online: boolean;
  hidden: boolean;
  featured: boolean;
  since: number;
  peaks: number[];
  /** The hour of the clock its last peak is of. */
  hour: number;
}
/** A page of a list: up to BATCH worlds read in one batch and kept in one row. */
interface Page {
  page: number;
  read: number;
  doubt: boolean;
  worlds: Kept[];
}

const onlineAt = (w: Kept, now: number, tolerance: number) => w.online && w.seen > now - tolerance;
/** Whether a search shows a world: not hidden, heard in the last day, and no quick tunnel gone quiet. */
const shownAt = (w: Kept, now: number, online: boolean) => !w.hidden && w.seen > now - SHOWN_MS && (online || !QUICK.test(w.address));
/**
 * Whether a world is read in its page's batch. One that answers, or failed and still counts as online, always is.
 * One found offline is read after half the time it has been unreachable, an hour at most.
 */
const dueAt = (w: Kept, now: number) => w.online || now - w.tried >= Math.min(RETRY_MOST, (w.tried - w.seen) / 2);
/** A world as the list gives it at `now`, its peaks rolled to that hour. */
const rowAt = (w: Kept, now: number, online: boolean): Listing & { online: boolean } => ({
  address: w.address, name: w.name, map: w.map, mapId: w.mapId, version: w.version, password: w.password, players: w.players, max: w.max, seen: w.seen,
  featured: w.featured, pve: w.pve, about: w.about, discord: w.discord, tags: w.tags, since: w.since, peaks: peaksAt({ peaks: w.peaks, hour: w.hour }, hourOf(now)).peaks, online,
  ...(w.cluster && w.world ? { cluster: w.cluster, world: w.world } : {}),
});
/** A good read of a world at `now`, written into what the list keeps of it. */
function heard(w: Kept, { lists: _, ...said }: Said, now: number): void {
  const { peaks, hour } = peaksAt({ peaks: w.peaks, hour: w.hour }, hourOf(now), said.players);
  Object.assign(w, { cluster: undefined, world: undefined }, said, { peaks, hour, seen: now, tried: now, online: true });
}
const byAddress = (a: Kept, b: Kept) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0);
const byName = (a: Kept, b: Kept) => Number(b.featured) - Number(a.featured) || (a.name < b.name ? -1 : a.name > b.name ? 1 : byAddress(a, b));

/** Runs `run` on each of `items`, `atOnce` at a time. */
async function each<T>(items: readonly T[], atOnce: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < items.length) await run(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, lane));
}

const OPEN = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET" };
/** An answer in JSON. Only a GET's is open to a page of another site: a world announces from a server, never from a page. */
const respond = (data: unknown, status = 200, open = false) => web.Response.json(data, { status, headers: { "cache-control": "no-store", ...(open ? OPEN : {}) } });

/** What is wrong with a request, said to whoever sent it. Any other throw is a fault of the list. */
export class Refused extends Error {}
/** What a list says when the fault is its own. */
export const RESTING = "The list is resting. Try again later.";

/** The seconds a world waits before it announces again, from a list's reply: a minute to six hours, and a minute where it gives none. */
export const againOf = (raw: unknown) => Math.min(AGAIN.most, Math.max(SOON, Math.round(typeof raw === "number" || typeof raw === "string" ? Number(raw) : 0) || 0));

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
  const read = async (): Promise<Said | typeof UNLISTED | null> => {
    const res = await web.fetch(new web.URL("entry-world.json", address).href, { redirect: "manual", signal: stop.signal, headers: { accept: "application/json" } });
    if (res.status !== 200 || Number(res.headers.get("content-length") ?? 0) > WORLD_BYTES) return null;
    const w = (await jsonOf(res.body, WORLD_BYTES)) as Record<string, unknown> | null;
    if (!w || typeof w !== "object" || Array.isArray(w)) return null;
    if (w.listed !== true) return UNLISTED;
    const said = listing(w);
    return said && { ...said, lists: listsOf(w.lists) };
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
  /** The day's allowance the list paces itself by. */
  readonly budget: Budget;
  private made = false;
  /** The reads an announcement started, each by the list's name and the address, and how many of them are of worlds the list holds. */
  private readonly reading = new Set<string>();
  private rereading = 0;
  /** When each address was last read for a name of the list, and the refusal that came to. */
  private readonly read = new Map<string, { at: number; no?: Announced }>();
  private readonly asked = new Map<string, { since: number; count: number }>();
  /** The rows added or shown so far: a list that grew while a world was read is asked again for room. */
  private grown = 0;
  private banning = false;
  /** What the day has spent, what a host added since it was last counted, and the store's count of rows when it was. */
  private spent: Spent | null = null;
  private readonly added = { asked: 0, wakes: 0, written: 0, read: 0 };
  private counted = { read: 0, written: 0 };
  /** The requests and wake-ups the ledger in the store holds, and the rows a write counted before it ran. */
  private saved = 0;
  private ahead = 0;
  /** The list's size as an announcement last saw it, kept half a minute. */
  private glance: { at: number; worlds: number; pages: number } | null = null;
  /** Whether a batch is being read, and when the store last refused one. */
  private batching = false;
  private refused = -Infinity;
  private readonly store: (make: boolean) => Catalog | null;
  private readonly readFrom: ReadWorld;
  /** `store` gives the catalog, or null where there is none yet and `make` is false: a read never makes one. */
  constructor(store: (make: boolean) => Catalog | null, readFrom: ReadWorld = readWorld, budget: Budget = OWN) {
    this.store = store;
    this.readFrom = readFrom;
    this.budget = budget;
  }
  private catalog(make: boolean): Catalog | null {
    const c = this.store(make);
    if (c && !this.made) {
      // A catalog from before the list kept its worlds in pages starts again: a table of another shape has another name.
      for (const old of ["worlds", "listings", "listed"]) c.run(`DROP TABLE IF EXISTS ${old}`);
      // A page is one row: its public rows as text (featured ones in `top`), its worlds as kept, and the day's ledger as it was when written.
      c.run(
        "CREATE TABLE IF NOT EXISTS pages (page INTEGER PRIMARY KEY, read INTEGER NOT NULL, held INTEGER NOT NULL, open INTEGER NOT NULL, doubt INTEGER NOT NULL, top TEXT NOT NULL, rest TEXT NOT NULL, live TEXT NOT NULL, worlds TEXT NOT NULL, ledger TEXT NOT NULL)",
      );
      // Where each address is, written before its page: an address with no place is in no page.
      c.run("CREATE TABLE IF NOT EXISTS places (address TEXT PRIMARY KEY, page INTEGER NOT NULL) WITHOUT ROWID");
      this.made = true;
    }
    return c;
  }

  /** Adds what a host saw the list cost: requests at its front, wake-ups, rows it wrote or read for the list. */
  spend(part: Partial<Pick<Spent, "asked" | "wakes" | "written" | "read">>): void {
    for (const name of ["asked", "wakes", "written", "read"] as const) this.added[name] += part[name] ?? 0;
  }
  /** The day's ledger at `now`, with what was added since. A list that woke finds it in its newest page. */
  private ledger(db: Catalog | null, now: number): Spent {
    if (!this.spent && db)
      for (const { ledger } of db.all<{ ledger: string }>("SELECT ledger FROM pages")) {
        const kept = JSON.parse(ledger) as Spent;
        if (!this.spent || kept.at > this.spent.at) this.spent = kept;
        this.saved = this.spent.asked + this.spent.wakes;
      }
    if (this.spent?.day !== dayAt(now)) {
      this.spent = { day: dayAt(now), at: now, asked: 0, wakes: 0, written: 0, read: 0, reads: 0, batches: 0 };
      this.saved = 0;
    }
    const spent = this.spent,
      rows = db?.rows?.() ?? this.counted;
    spent.asked += this.added.asked;
    spent.wakes += this.added.wakes;
    spent.written += this.added.written + rows.written - this.counted.written - this.ahead;
    this.ahead = 0;
    spent.read += this.added.read + rows.read - this.counted.read;
    this.added.asked = this.added.wakes = this.added.written = this.added.read = 0;
    this.counted = rows;
    spent.at = Math.max(spent.at, now);
    return spent;
  }
  /** The pages that hold a world, as the cascade takes its turns by them. */
  private turns(db: Catalog | null): (Turn & { open: number })[] {
    return (db?.all<{ page: number; read: number; held: number; open: number; doubt: number }>("SELECT page,read,held,open,doubt FROM pages WHERE held>0") ?? []).map((t) => ({ ...t, doubt: !!t.doubt }));
  }
  private pace(db: Catalog | null, now: number, turns: readonly Turn[] = this.turns(db)): Pace {
    return paceOf(turns.reduce((n, t) => n + t.held, 0), this.budget, this.ledger(db, now), now, turns.length);
  }
  /** The day so far and the pace it gives the list, for its keeper. */
  day(now = Date.now()) {
    const db = this.catalog(false),
      turns = this.turns(db);
    return { ...this.ledger(db, now), worlds: turns.reduce((n, t) => n + t.held, 0), pages: turns.length, ...this.pace(db, now, turns) };
  }

  private page(db: Catalog, page: number): Page | null {
    const [row] = db.all<{ read: number; doubt: number; worlds: string }>("SELECT read,doubt,worlds FROM pages WHERE page=?", page);
    return row ? { page, read: row.read, doubt: !!row.doubt, worlds: JSON.parse(row.worlds) as Kept[] } : null;
  }
  /** Writes pages in one statement, each with its rows as a GET gives them at `now`; a page left with no world is then let go. */
  private put(db: Catalog, pages: readonly Page[], now: number, { tolerance }: Pace): void {
    const spent = this.ledger(db, now);
    // The rows this write is are counted before it: a host that sleeps after it would never count them.
    if (db.rows) spent.written += this.ahead = pages.length;
    const ledger = JSON.stringify(spent),
      holds = spent.asked + spent.wakes;
    const values = pages.flatMap((p) => {
      const top: string[] = [],
        rest: string[] = [],
        live: string[] = [];
      for (const w of [...p.worlds].sort(byName)) {
        w.online = onlineAt(w, now, tolerance);
        if (!shownAt(w, now, w.online)) continue;
        (w.featured ? top : rest).push(JSON.stringify(rowAt(w, now, w.online)));
        if (w.online) live.push(JSON.stringify({ name: w.name, map: w.map, mapId: w.mapId, address: w.address, players: w.players, max: w.max }));
      }
      return [p.page, p.read, p.worlds.length, p.worlds.filter((w) => !w.hidden).length, Number(p.doubt), top.join(","), rest.join(","), live.join(","), JSON.stringify(p.worlds.sort(byAddress)), ledger];
    });
    db.run(
      `INSERT INTO pages (page,read,held,open,doubt,top,rest,live,worlds,ledger) VALUES ${pages.map(() => "(?,?,?,?,?,?,?,?,?,?)").join(",")} ON CONFLICT(page) DO UPDATE SET read=excluded.read,held=excluded.held,open=excluded.open,doubt=excluded.doubt,top=excluded.top,rest=excluded.rest,live=excluded.live,worlds=excluded.worlds,ledger=excluded.ledger`,
      ...values,
    );
    this.saved = holds;
    if (pages.some((p) => !p.worlds.length)) db.run("DELETE FROM pages WHERE held=0");
  }
  /**
   * Writes the day's ledger down where it holds KEEP_LEAST requests and wake-ups the store does not: for a host about
   * to sleep, whose memory goes with it. One row, and none for a count too small to matter.
   */
  keep(now = Date.now()): boolean {
    const db = this.catalog(false);
    if (!db) return false;
    const spent = this.ledger(db, now),
      holds = spent.asked + spent.wakes;
    if (holds - this.saved < KEEP_LEAST) return false;
    if (db.rows) spent.written += this.ahead = 1;
    db.run("UPDATE pages SET ledger=? WHERE page=(SELECT min(page) FROM pages)", JSON.stringify(spent));
    this.saved = holds;
    return true;
  }
  /** The page that holds the world at `address`, and the world. */
  private find(db: Catalog, address: string): { p: Page; w: Kept } | null {
    const [place] = db.all<{ page: number }>("SELECT page FROM places WHERE address=?", address);
    if (!place) return null;
    const at = (p: Page | null) => {
      const w = p?.worlds.find((w) => w.address === address);
      return p && w ? { p, w } : null;
    };
    const found = at(this.page(db, place.page));
    if (found) return found;
    // A place left behind by a write the store refused: the pages say where the world is, if anywhere.
    const [row] = db.all<{ page: number }>("SELECT page FROM pages WHERE instr(worlds, ?)>0", `"address":${JSON.stringify(address)}`);
    const moved = row ? at(this.page(db, row.page)) : null;
    if (moved) db.run("UPDATE places SET page=? WHERE address=?", moved.p.page, address);
    else db.run("DELETE FROM places WHERE address=?", address);
    return moved;
  }
  /** Takes a world out of its page. */
  private drop(db: Catalog, { p, w }: { p: Page; w: Kept }, now: number): void {
    p.worlds.splice(p.worlds.indexOf(w), 1);
    this.put(db, [p], now, this.pace(db, now));
    db.run("DELETE FROM places WHERE address=?", w.address);
  }
  /** Changes what the list keeps of the world at `address`; false if it holds none there, or `how` says nothing changed. */
  private change(address: string, now: number, how: (w: Kept) => boolean): boolean {
    const db = this.catalog(false),
      found = db && this.find(db, address);
    if (!db || !found || !how(found.w)) return false;
    this.put(db, [found.p], now, this.pace(db, now));
    return true;
  }
  private kept(db: Catalog): Kept[] {
    return db.all<{ worlds: string }>("SELECT worlds FROM pages").flatMap((row) => JSON.parse(row.worlds) as Kept[]);
  }
  /** Every world, hidden ones too, for the keeper. */
  worlds(now = Date.now()) {
    const db = this.catalog(false);
    if (!db) return [];
    const { tolerance } = this.pace(db, now);
    return this.kept(db)
      .sort(byAddress)
      .map((w) => ({ ...rowAt(w, now, onlineAt(w, now, tolerance)), hidden: w.hidden }));
  }
  /**
   * Every world as its page keeps it, as the text of a JSON list's inside, with nothing parsed: for a keeper far
   * away, where the list has little time to answer. `online` and `peaks` are as the page was last written.
   */
  worldsText(): string {
    const pages = this.catalog(false)?.all<{ worlds: string }>("SELECT worlds FROM pages ORDER BY page") ?? [];
    return pages.flatMap(({ worlds }) => (worlds.length > 2 ? [worlds.slice(1, -1)] : [])).join(",");
  }
  /** Keep a world out of search, however it is read, or let it back; false if the list has never heard of it. */
  hide(address: string, yes = true, now = Date.now()) {
    const done = this.change(address, now, (w) => ((w.hidden = yes), true));
    if (done && !yes) this.grown++;
    return done;
  }
  /** Put a world first in search, or no longer; false if the list has never heard of it. */
  feature(address: string, yes = true, now = Date.now()) {
    return this.change(address, now, (w) => ((w.featured = yes), true));
  }
  /** Forget a world until it next announces. */
  remove(address: string, now = Date.now()) {
    const db = this.catalog(false),
      found = db && this.find(db, address);
    if (!db || !found || found.w.hidden) return false;
    this.drop(db, found, now);
    return true;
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
  ban(raw: string, now = Date.now()): boolean {
    const host = raw.trim().toLowerCase().replace(/\.$/, "");
    // A name with no dot would be every world of a top-level domain.
    if (host.length > 253 || !/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(host)) return false;
    const db = this.catalog(true)!;
    db.run("CREATE TABLE IF NOT EXISTS banned (host TEXT PRIMARY KEY)");
    this.banning = true;
    db.run("INSERT OR IGNORE INTO banned (host) VALUES (?)", host);
    const its = (address: string) => under(new web.URL(address).hostname, host);
    const hit = db.all<{ address: string; page: number }>("SELECT address,page FROM places").filter((place) => its(place.address));
    const pages = [...new Set(hit.map((place) => place.page))].flatMap((n) => this.page(db, n) ?? []);
    for (const p of pages) p.worlds = p.worlds.filter((w) => !its(w.address));
    if (pages.length) this.put(db, pages, now, this.pace(db, now));
    for (const { address } of hit) db.run("DELETE FROM places WHERE address=?", address);
    return true;
  }
  /** Lift a ban; false if there was none of that name. */
  unban(raw: string): boolean {
    const db = this.catalog(false);
    return !!db && this.bansIn(db) && db.run("DELETE FROM banned WHERE host=?", raw.trim().toLowerCase().replace(/\.$/, "")) > 0;
  }
  /** Search at `now`: every world heard from in the last day and not hidden, featured ones first, with whether it is online. */
  search(now = Date.now()) {
    const db = this.catalog(false);
    if (!db) return [];
    const { tolerance } = this.pace(db, now);
    return this.kept(db)
      .sort(byName)
      .flatMap((w) => {
        const online = onlineAt(w, now, tolerance);
        return shownAt(w, now, online) ? [rowAt(w, now, online)] : [];
      });
  }
  /** The worlds online, as a wiki's maps list them (worlds.json). */
  live(now = Date.now()) {
    return this.search(now).flatMap(({ name, map, mapId, address, players, max, online }) => (online ? [{ name, map, mapId, address, players, max }] : []));
  }
  /**
   * What a GET is answered: the pages' rows as they were last written, joined, with no world parsed, and how long
   * a reader waits before it asks again. A page's rows are as old as its last batch, which is a cycle at most.
   */
  private told(live: boolean, now: number): Response {
    const db = this.catalog(false);
    const rows = db?.all<{ held: number; top: string; rest: string }>(live ? "SELECT held,live AS top,'' AS rest FROM pages ORDER BY page" : "SELECT held,top,rest FROM pages ORDER BY page") ?? [];
    const { reader } = paceOf(rows.reduce((n, r) => n + r.held, 0), this.budget, this.ledger(db, now), now, rows.length);
    const body = `[${[...rows.map((r) => r.top), ...rows.map((r) => r.rest)].filter((text) => text !== "").join(",")}]`;
    const headers = { "content-type": "application/json;charset=utf-8", "cache-control": `public, max-age=${reader}`, [AGAIN_HEADER]: String(reader), "access-control-expose-headers": AGAIN_HEADER, ...OPEN };
    return new web.Response(body, { status: 200, headers });
  }
  /** Why a list with catalog `db` has no room for a world it does not hold at `at`, or null if it has. */
  private full(db: Catalog, at: Address): Announced | null {
    // Hidden worlds hold no place. One row a page is read, not one a world.
    const open = db.all<{ n: number | null }>("SELECT sum(open) AS n FROM pages")[0]?.n ?? 0;
    if (open >= MOST_LISTINGS) return { status: 507, error: "Directory full." };
    // A host's worlds are the keys from its first address to its last, so they are counted with no look at the rest.
    const held = db.all<{ n: number }>("SELECT count(*) AS n FROM places WHERE address>=? AND address<?", `https://${at.hostname}/`, `https://${at.hostname}0`)[0]!.n;
    return held < MOST_A_HOST ? null : { status: 409, error: `A list takes ${MOST_A_HOST} worlds a host name, and ${at.hostname} has them.` };
  }
  /** Keeps what an address came to for a name of the list, for the 30 s it is not read again. */
  private remember(key: string, now: number, no?: Announced) {
    if (this.read.size >= 4096) for (const [k, r] of this.read) if (r.at <= now - REREAD_MS) this.read.delete(k);
    const said: { at: number; no?: Announced } = no ? { at: now, no } : { at: now };
    this.read.set(key, said);
    return said;
  }
  /** The list's pace as an announcement needs it: by its size as it was half a minute ago at most. */
  private glanced(db: Catalog | null, now: number): Pace {
    if (!this.glance || now < this.glance.at || now >= this.glance.at + REREAD_MS) {
      const turns = this.turns(db);
      this.glance = { at: now, worlds: turns.reduce((n, t) => n + t.held, 0), pages: turns.length };
    }
    return paceOf(this.glance.worlds, this.budget, this.ledger(db, now), now, this.glance.pages);
  }
  /**
   * A world at `raw` asks to be listed: read it, and list what it says. `list` is the host name the announcement came
   * to, which the world must name among its lists; "" is the world's own list, which asks nobody. A world the list
   * holds and found online lately is read by the cascade, not here.
   */
  async announce(raw: unknown, requester: string, now = Date.now(), list = ""): Promise<Announced> {
    const at = listingAddress(raw),
      address = at.href;
    const mine = this.asked.get(requester);
    if (mine && mine.since >= now - 60_000) {
      if (++mine.count > MOST_ASKED) return { status: 429, error: "Too many announcements. Announce once a minute.", again: SOON };
    } else {
      // A full table lets go of those who last asked over a minute ago, and of no one else: their counts stand.
      if (!mine && this.asked.size >= MOST_REQUESTERS) for (const [who, a] of this.asked) if (a.since < now - 60_000) this.asked.delete(who);
      // One there is still no room for goes uncounted: whoever filled the table has that many requesters to send from anyway.
      if (mine || this.asked.size < MOST_REQUESTERS) this.asked.set(requester, { since: now, count: 1 });
    }
    const had = this.catalog(false);
    const held = had && this.find(had, address);
    const pace = this.glanced(had, now);
    // A listed world found online lately costs no read and no row: it is told when to say so again.
    if (held && held.w.via === list && onlineAt(held.w, now, pace.tolerance)) return { status: 202, again: pace.again };
    // Its last read is in its row, so a list that lost its memory still reads it once in 30 s.
    if (held && held.w.tried > now - REREAD_MS) return { status: 202, again: SOON };
    // Kept by the list's name too, so an announcement through another name cannot stand in a world's own way.
    const key = `${list} ${address}`;
    // An address read lately is told what that read came to, and one being read is not read twice.
    const last = this.read.get(key);
    if ((last && last.at > now - REREAD_MS) || this.reading.has(key)) return last?.no ?? { status: 202, again: SOON };
    const banned = this.bannedOf(had, at.hostname);
    if (banned) return { status: 403, error: `The keeper of this list has banned ${banned}.` };
    // A world the list holds is read outside the places strangers share, so addresses that never answer cannot keep it out.
    if (held ? this.rereading >= MOST_REREADING : this.reading.size - this.rereading >= MOST_READING) return { status: 429, error: "Directory busy. Try again in a minute.", again: SOON };
    const grown = this.grown;
    const refused = !held && had ? this.full(had, at) : null;
    if (refused) {
      this.remember(key, now, refused);
      return refused;
    }
    const said = this.remember(key, now);
    this.reading.add(key);
    if (held) this.rereading++;
    try {
      const w = await this.readFrom(address).catch(() => null);
      const named = w && w !== UNLISTED && (!list || w.lists.includes(list)) ? w : null;
      // The read took its time: the store is asked again for what it holds now.
      const db = named ? this.catalog(true)! : this.catalog(false);
      this.ledger(db, now).reads++;
      const now_ = db && this.find(db, address);
      if (!named) {
        // A world the list holds that answers and no longer asks to be on it leaves at once.
        if (now_ && w && (w === UNLISTED || (now_.w.via !== "" && !w.lists.includes(now_.w.via)))) this.drop(db!, now_, now);
        if (!w || w === UNLISTED) return (said.no = { status: 422, error: "No world that asks to be listed answers at that address." });
        return (said.no = { status: 422, error: `This list is ${list}, and the world at ${address} does not ask to be listed there.` });
      }
      // A ban made while the world was read holds too.
      const since = this.bannedOf(db, at.hostname);
      if (since) return (said.no = { status: 403, error: `The keeper of this list has banned ${since}.` });
      const turns = this.turns(db);
      let paced = this.pace(db, now, turns);
      if (now_) {
        heard(now_.w, named, now);
        now_.w.via = list;
        this.put(db!, [now_.p], now, paced);
      } else {
        // A new world asks for room again if the list changed while it was read: others of its host may have been listed.
        const late = held || this.grown !== grown ? this.full(db!, at) : null;
        if (late) return (said.no = late);
        const { lists: _, ...told } = named;
        const fresh: Kept = { address, via: list, ...told, seen: now, tried: now, online: true, hidden: false, featured: false, since: now, ...peaksAt(null, hourOf(now), named.players) };
        // The fullest page with room takes it, so pages fill and the cascade has few of them.
        const [room] = turns.filter((t) => t.held < BATCH).sort((a, b) => b.held - a.held || a.page - b.page);
        // A new page takes its turn after the page read last: its one world was read just now.
        const read = turns.length ? Math.max(...turns.map((t) => t.read)) : now;
        const p = (room && this.page(db!, room.page)) || { page: (db!.all<{ n: number | null }>("SELECT max(page) AS n FROM pages")[0]?.n ?? 0) + 1, read, doubt: false, worlds: [] };
        p.worlds.push(fresh);
        // The world is told the pace of the list with it on.
        if (room) room.held++;
        else turns.push({ page: p.page, read, held: 1, open: 1, doubt: false });
        paced = this.pace(db, now, turns);
        db!.run("INSERT OR REPLACE INTO places (address,page) VALUES (?,?)", address, p.page);
        this.put(db!, [p], now, paced);
        this.grown++;
      }
      return { status: 200, listed: true, again: paced.again };
    } finally {
      this.reading.delete(key);
      if (held) this.rereading--;
    }
  }

  /** When the next batch is due, in milliseconds since 1970, or null for a list with no world. */
  due(now = Date.now()): number | null {
    const db = this.catalog(false),
      turns = this.turns(db);
    const next = nextBatch(turns, this.pace(db, now, turns));
    return next && Math.max(next.at, this.refused + REST_MS);
  }
  /**
   * Runs the batch that is due at `now`: reads the worlds of the page read longest ago and writes the page again.
   * Gives when to call next, or null for a list with no world. A throw is the store's refusal: the list rests, and
   * whoever called calls again later.
   */
  async cascade(now = Date.now()): Promise<number | null> {
    const db = this.catalog(false),
      turns = this.turns(db),
      pace = this.pace(db, now, turns);
    const next = nextBatch(turns, pace);
    if (!db || !next) return null;
    const at = Math.max(next.at, this.refused + REST_MS);
    if (at > now) return at;
    // One batch at a time: a second caller is told to come back.
    if (this.batching) return now + 1000;
    this.batching = true;
    try {
      const due = next.pages.flatMap((n) => this.page(db, n)?.worlds ?? []).filter((w) => dueAt(w, now));
      const got = new Map<string, Said | typeof UNLISTED | null>();
      await each(due, this.budget.atOnce, async (w) => void got.set(w.address, await this.readFrom(w.address).catch(() => null)));
      const written = this.settle(db, next.pages, got, now, pace);
      // The turns as they stand with the batch's pages now one, with no second look at the store.
      const after = [...turns.filter((t) => !next.pages.includes(t.page)), ...(written ? [written] : [])];
      return nextBatch(after, pace)?.at ?? null;
    } catch (e) {
      this.refused = now;
      throw e;
    } finally {
      this.batching = false;
    }
  }
  /** Writes what a batch read into its pages as they are now, as one page: the keeper or an announcement may have changed them meanwhile. */
  private settle(db: Catalog, pages: readonly number[], got: ReadonlyMap<string, Said | typeof UNLISTED | null>, now: number, pace: Pace): Turn | null {
    const held = pages.flatMap((n) => this.page(db, n) ?? []);
    const [into, ...rest] = held;
    if (!into) return null;
    const kept: Kept[] = [],
      gone: string[] = [];
    let doubt = false;
    for (const p of held)
      for (const w of p.worlds) {
        const said = got.get(w.address);
        // A world that answers and no longer asks to be on this list leaves at once.
        const left = said === UNLISTED || (!!said && w.via !== "" && !said.lists.includes(w.via));
        if (said && said !== UNLISTED && !left) heard(w, said, now);
        else if (said === null) {
          // A first failed read brings the page round again in half a cycle.
          doubt ||= w.tried <= w.seen;
          w.tried = now;
        }
        w.online = onlineAt(w, now, pace.tolerance);
        // So does one unheard for a week, and a quick tunnel found offline, whose address never comes back.
        if (left || w.seen <= now - KEPT_MS || (!w.online && QUICK.test(w.address))) gone.push(w.address);
        else {
          kept.push(w);
          if (p !== into) db.run("UPDATE places SET page=? WHERE address=?", into.page, w.address);
        }
      }
    const spent = this.ledger(db, now);
    spent.batches++;
    spent.reads += got.size;
    this.put(db, [{ page: into.page, read: now, doubt, worlds: kept }, ...rest.map((p) => ({ ...p, worlds: [] }))], now, pace);
    for (const address of gone) db.run("DELETE FROM places WHERE address=?", address);
    return kept.length ? { page: into.page, read: now, held: kept.length, doubt } : null;
  }

  /** Answers /directory, and /worlds.json where the request's path ends in it. A fault of the list's own is a 503 in plain words. */
  async answer(req: Asked, requester: string, now = Date.now()): Promise<Response> {
    const { pathname, hostname } = new web.URL(req.url);
    const early = unasked(req.method, pathname);
    if (early) return early;
    const open = req.method === "GET";
    try {
      if (open) return this.told(pathname.endsWith("/worlds.json"), now);
      const d = await askedOf(req);
      if (d.action !== "announce") throw new Refused("Unknown directory action.");
      const { status, ...rest } = await this.announce(d.address, requester, now, hostname);
      return respond(status < 300 ? { ok: true, ...rest } : rest, status);
    } catch (e) {
      return e instanceof Refused ? respond({ error: e.message }, 400, open) : respond({ error: RESTING }, 503, open);
    }
  }
}

type Keep = (list: ServerDirectory, name: string, now?: number) => boolean;
/** The keeper's verbs, each done to a world of a list by its address, or to a host name: false if the list has no such world or ban. */
export const keeperVerbs: ReadonlyMap<string, Keep> = new Map<string, Keep>([
  ["hide", (list, address, now) => list.hide(address, true, now)],
  ["show", (list, address, now) => list.hide(address, false, now)],
  ["remove", (list, address, now) => list.remove(address, now)],
  ["feature", (list, address, now) => list.feature(address, true, now)],
  ["unfeature", (list, address, now) => list.feature(address, false, now)],
  ["ban", (list, host, now) => list.ban(host, now)],
  ["unban", (list, host) => list.unban(host)],
]);
