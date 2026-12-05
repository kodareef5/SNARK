// Cloudflare as the server list's tests need it: the Worker's own fetch, the one Durable Object of its list over SQLite
// in memory, the object's alarm and one clock for all of them. It counts what a free plan meters: the requests, the
// object's wake-ups, the rows its store read and wrote, and the reads of worlds.

import { Database } from "bun:sqlite";
import { ListObject, listWorker, type Env } from "../../site/worker/main.ts";

/** What a store and an object say of themselves when they fail: words no requester should be shown. */
export const SPENT = "Exceeded allowed rows written in Durable Objects free tier: the store's own words",
  DOWN = "Durable Object is overloaded: the object's own words";

/** A Worker as Cloudflare runs it: its bindings, the one object of its list, its store and alarm, and its clock from `start`. */
export function cloud(vars: { BUDGET?: string; OPERATOR_KEY?: string } = {}, start = Date.now()) {
  const db = new Database(":memory:");
  const total = () => (db.query("SELECT total_changes() AS n").get() as { n: number }).n;
  /** The tables each statement reads whole, by SQLite's own plan. */
  const plans = new Map<string, string[]>();
  const scansOf = (query: string, bindings: (string | number)[]): string[] => {
    // A statement that makes or drops a table reads none of the list's rows, and its plan would hold the table.
    if (!/^\s*(SELECT|INSERT|UPDATE|DELETE)\b/i.test(query)) return [];
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${query}`);
    try {
      return (plan.all(...bindings) as { detail: string }[]).flatMap((step) => /^SCAN (?:TABLE )?(\w+)/.exec(step.detail)?.[1] ?? []);
    } catch {
      return [];
    } finally {
      plan.finalize();
    }
  };
  let object: ListObject | undefined,
    time = start,
    alarm: number | null = null,
    written = 0,
    read = 0,
    alarms = 0,
    lost = 0,
    asked = 0,
    spent = false,
    full = false,
    down = false;
  /**
   * sql.exec as a Durable Object has it: a cursor with its rows and how many it read and wrote. A row written counts
   * twice, for its place in an index. A statement that reads a table whole read all its rows, and any other the rows it gave or changed.
   */
  const exec = (query: string, ...bindings: (string | number)[]) => {
    if (spent || (full && /^\s*(INSERT|UPDATE|DELETE)\b/i.test(query))) throw Error(SPENT);
    let scans = plans.get(query);
    if (!scans) plans.set(query, (scans = scansOf(query, bindings)));
    const before = total(),
      rows = db.query(query).all(...bindings) as Record<string, unknown>[],
      changed = total() - before,
      rowsWritten = 2 * changed;
    const rowsRead = scans.length ? scans.reduce((n, table) => n + (db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n, 0) : Math.max(rows.length, changed);
    written += rowsWritten;
    read += rowsRead;
    return { toArray: () => rows, rowsRead, rowsWritten };
  };
  const storage = {
    sql: { exec },
    getAlarm: async () => alarm,
    /** An alarm set is a row written. */
    setAlarm: async (at: number) => {
      if (spent || full) throw Error(SPENT);
      alarm = at;
      written++;
      alarms++;
    },
  };
  /** Each time the object was woken, for a request by its method and path or for its alarm, and when. */
  const woken: string[] = [],
    wokenAt: number[] = [],
    names = new Set<unknown>();
  const wake = (why: string) => {
    woken.push(why);
    wokenAt.push(time);
    return (object ??= new ListObject({ storage }, env, () => time));
  };
  const env: Env = {
    ...vars,
    LIST: {
      idFromName: (name) => (names.add(name), name),
      get: () => ({
        fetch: async (request) => {
          const list = wake(`${request.method} ${new URL(request.url).pathname}`);
          if (down) throw Error(DOWN);
          return list.fetch(request);
        },
      }),
    },
  };
  const worker = listWorker(() => time);
  const fetch = (request: Request) => (asked++, worker.fetch(request, env));
  const ask = (method: string, path: string, body?: object, headers: Record<string, string> = {}) =>
    fetch(new Request(`https://list.example${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }));
  return {
    env,
    /** The Worker's fetch, as a server in front of it calls it. */
    fetch,
    woken,
    wokenAt,
    names,
    ask,
    db,
    now: () => time,
    /** The requests the Worker has had, the rows the store has written and read, and the alarms set and lost so far. */
    asked: () => asked,
    written: () => written,
    read: () => read,
    alarms: () => alarms,
    lost: () => lost,
    /** When the alarm is set for, or null. */
    alarm: () => alarm,
    /**
     * Time passes, and each alarm that falls due in it wakes the object. One that throws is lost here, where
     * Cloudflare would run it again: the next request finds no alarm.
     */
    async pass(ms: number): Promise<void> {
      const until = time + ms;
      while (alarm !== null && alarm <= until && !down) {
        time = Math.max(time, alarm);
        alarm = null;
        await wake("alarm")
          .alarm()
          .catch(() => void lost++);
      }
      time = until;
    },
    /** The object sleeps: its memory is gone, and its store and alarm are not. */
    sleep: () => void (object = undefined),
    /** The store's day is spent, and it refuses every statement from here on. */
    spend: () => void (spent = true),
    /** The store refuses every row written and every alarm, and reads as before, until told otherwise. */
    fill: (yes = true) => void (full = yes),
    /** The object cannot be reached from here on. */
    fall: () => void (down = true),
    /** A request as it comes, with whatever method, headers and body. */
    raw: (method: string, path: string, init: RequestInit = {}) => fetch(new Request(`https://list.example${path}`, { method, ...init })),
    announce: (address: string, headers?: Record<string, string>) => ask("POST", "/directory", { action: "announce", address }, headers),
    /** A keeper's verb sent with `key`, or with no key at all. */
    keeper: (key: string | null, action: string, address?: string) => ask("POST", "/directory", { action, address }, key === null ? {} : { authorization: `Bearer ${key}` }),
    close: () => db.close(),
  };
}

/** Each address a list read a world at, in order. */
export const read: string[] = [];

/**
 * While `run` goes, each world answers at its address as a list reads it, and no other https address answers. `said`
 * is the worlds by address, or says what the world at an address answers: nothing is a world that cannot be reached.
 */
export async function withWorlds<T>(said: Record<string, object> | ((address: string) => object | undefined), run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  const at = typeof said === "function" ? said : (address: string) => said[address];
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://")) return real(input, init);
    read.push(url);
    const world = url.endsWith("/entry-world.json") ? at(url.slice(0, -"entry-world.json".length)) : undefined;
    return Promise.resolve(world ? Response.json(world) : new Response("not found", { status: 404 }));
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}

/** The memory a Durable Object is charged for while it is awake, in gigabytes, and the seconds it stays awake after a wake-up and for a batch. */
const AWAKE_GB = 0.128,
  LINGER_S = 10,
  BATCH_S = 2;

/** What a stretch of a list's day came to, each as Cloudflare would count it. */
export interface DayCounts {
  /** Requests to the Worker, wake-ups of the object, the alarms among them, rows written and read, and reads of worlds. */
  asked: number;
  wakes: number;
  alarms: number;
  written: number;
  read: number;
  reads: number;
  /** Gigabyte-seconds, estimated: the object is taken as awake from each wake-up until LINGER_S after it (BATCH_S more for an alarm), counted once where those overlap. */
  duration: number;
  /** The longest any world that answered throughout went between two reads, in milliseconds. */
  longest: number;
  /** The worlds listed at the end, those of them online, and the list's own account of its day. */
  listed: number;
  online: number;
  day: Record<string, number>;
}

export type Cloud = ReturnType<typeof cloud>;

/**
 * A list of `worlds` worlds on the fake Cloudflare for `ms` from a midnight by UTC. Each world announces when the
 * list's last reply said, and `readers` readers ask when the list's header said. With `outages`, every tenth world
 * cannot be reached for half an hour of each six. `look` has the list as the stretch ends, before it is counted.
 */
export async function listDay({ worlds: count, ms, budget = "free", readers = 20, outages = false, look }: { worlds: number; ms: number; budget?: string; readers?: number; outages?: boolean; look?: (c: Cloud) => Promise<void> }): Promise<DayCounts> {
  const start = Date.UTC(2026, 11, 6),
    key = "a-key-only-the-keeper-has-0123456789";
  const c = cloud({ BUDGET: budget, OPERATOR_KEY: key }, start);
  const address = (i: number) => `https://h${Math.floor(i / 16)}.example.org/w${i % 16}/`;
  const index = new Map(Array.from({ length: count }, (_, i) => [address(i), i]));
  const down = (i: number, now: number) => outages && i % 10 === 0 && (now - start + i * 60_000) % 21_600_000 < 1_800_000;
  const lastRead = new Float64Array(count).fill(-1);
  let longest = 0,
    reads = 0;
  const gap = (i: number, now: number) => {
    if (lastRead[i]! >= 0 && !(outages && i % 10 === 0)) longest = Math.max(longest, now - lastRead[i]!);
    lastRead[i] = now;
  };
  const said = (at: string) => {
    const i = index.get(at);
    if (i === undefined) return undefined;
    reads++;
    gap(i, c.now());
    if (down(i, c.now())) return undefined;
    const players = (i * 7 + Math.floor(c.now() / 3_600_000)) % 41;
    return { listed: true, lists: ["list.example"], name: `World ${i}`, map: "Miami Beach", mapId: "core:miami", version: "0.0.19", players, max: 40, pve: i % 3 === 0, about: `A world of the simulated day, number ${i}, with a line about itself as long as most worlds write one.`, discord: "https://discord.gg/world", tags: { rates: "3x", region: "eu", slots: 40 } };
  };
  /** When each world next announces and each reader next asks. The worlds first come over ten minutes, or at once in a shorter run. */
  const announces = Float64Array.from({ length: count }, (_, i) => start + (ms > 3_600_000 ? i * 300 : 0)),
    asks = Float64Array.from({ length: readers }, (_, r) => start + 1000 * r);
  const end = start + ms;
  const first = (times: Float64Array) => times.reduce((best, t, i) => (t < times[best]! ? i : best), 0);
  await withWorlds(said, async () => {
    for (;;) {
      const w = first(announces),
        r = readers ? first(asks) : -1;
      const next = Math.min(announces[w]!, r < 0 ? Infinity : asks[r]!);
      if (next >= end) break;
      await c.pass(next - c.now());
      if (r >= 0 && asks[r]! <= announces[w]!) {
        // One reader in ten reads the worlds online, as a wiki does.
        const res = await c.ask("GET", r % 10 === 9 ? "/worlds.json" : "/directory");
        await res.text();
        asks[r] = c.now() + 1000 * (Number(res.headers.get("x-list-again")) || 60);
      } else {
        const res = await c.announce(address(w), { "cf-connecting-ip": `198.51.${w >> 8}.${w & 255}` });
        announces[w] = c.now() + 1000 * (((await res.json()) as { again?: number }).again ?? 60);
      }
    }
    // The list's own account is asked for a moment before the end, which may be the day's.
    await c.pass(end - 1 - c.now());
  });
  const counts = { asked: c.asked(), wakes: c.woken.length, alarms: c.woken.filter((why) => why === "alarm").length, written: c.written(), read: c.read(), reads };
  const kept = (await (await c.keeper(key, "worlds")).json()) as { worlds: { online: boolean }[]; day: Record<string, number> };
  if (look) await withWorlds(said, () => look(c));
  for (let i = 0; i < count; i++) gap(i, end);
  // The seconds awake: each wake-up's stretch, counted once where two overlap.
  let awake = 0,
    until = -Infinity;
  c.wokenAt.forEach((at, i) => {
    const to = at + 1000 * (LINGER_S + (c.woken[i] === "alarm" ? BATCH_S : 0));
    awake += Math.max(0, to - Math.max(at, until));
    until = Math.max(until, to);
  });
  c.close();
  return { ...counts, duration: (AWAKE_GB * awake) / 1000, longest, listed: kept.worlds.length, online: kept.worlds.filter((w) => w.online).length, day: kept.day };
}
