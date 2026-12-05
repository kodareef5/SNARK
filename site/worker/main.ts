// The server list on a Cloudflare Worker, one worked example of a host (site/README.md). A Durable Object keeps the
// list in its SQLite store and reads its worlds again by its alarm, and Cloudflare serves the site's files before the
// Worker is asked.

import { budgetOf } from "../../shared/cascade.ts";
import { RESTING, Refused, ServerDirectory, askedOf, keeperVerbs, listingAddress, readWorld, requesterOf, unasked, type Catalog } from "../../shared/directory.ts";
import { AGAIN_HEADER, READ_AGAIN } from "../../shared/listing.ts";
import type { DurableObjectNamespace, DurableObjectState } from "./cloudflare.d.ts";

/** The Worker's bindings, as wrangler.jsonc names them. */
export interface Env {
  LIST: DurableObjectNamespace;
  /** The day's allowance the list paces itself by: `free`, `paid`, or figures (shared/cascade.ts budgetOf). */
  BUDGET?: string;
  /** The keeper's key, a secret of 16 characters or more. With none set, no keeper's verb is done. */
  OPERATOR_KEY?: string;
}

/** The shortest key a list takes: nothing slows a guesser but the key's own length. */
const KEY_MIN = 16;

/** How long a Worker waits before it asks a list that did not answer again. */
const RETRY_MS = 15_000;
/** How long the list waits after a batch its store refused. */
const REST_MS = 300_000;
/** An object asked nothing for longer than this may be put to sleep, and wakes with its store alone. */
const AWAKE_MS = 8000;
/** The header by which the Worker tells the list how many requests it has had since it last told it. */
const ASKED_HEADER = "x-list-asked";

const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

/** Whether an `authorization` header carries the keeper's key. With no key set, or one too short, none does. */
export async function keeperKey(set: string | undefined, authorization: string | null): Promise<boolean> {
  // A secret piped in keeps the line's end.
  const key = (set ?? "").trim();
  // Both sides are hashed, so the compare takes as long whatever was sent and however long it is.
  const [want, got] = await Promise.all([digest(`Bearer ${key}`), digest(authorization ?? "")]);
  let differ = 0;
  for (let i = 0; i < want.length; i++) differ |= want[i]! ^ got[i]!;
  return key.length >= KEY_MIN && differ === 0;
}

const told = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
/** What a requester is told when the list or its store fails: never the store's own words. */
const resting = (open = false) => Response.json({ error: RESTING }, { status: 503, headers: { "cache-control": "no-store", ...(open ? { "access-control-allow-origin": "*" } : {}) } });
const NOT_KEEPER = { error: "Not the keeper's key." };

/** The list: one object for every request, with its worlds in the object's SQLite store and its cascade on the object's alarm. */
export class ListObject {
  private readonly directory: ServerDirectory;
  private readonly storage: DurableObjectState["storage"];
  private readonly key: string | undefined;
  private readonly now: () => number;
  /** When the alarm is set for, or null with none. An object that just woke asks its store. */
  private alarmAt: number | null | undefined;
  /** Whether the alarm is running its batch. */
  private ringing = false;
  constructor(state: DurableObjectState, env: Env, now: () => number = Date.now) {
    const { sql } = state.storage;
    const rows = { read: 0, written: 0 };
    /** A statement's rows. A cursor has counted what it read and wrote once it is read to the end. */
    const exec = (query: string, values: (string | number)[]) => {
      const cursor = sql.exec(query, ...values),
        got = cursor.toArray();
      rows.read += cursor.rowsRead;
      rows.written += cursor.rowsWritten;
      return { got, written: cursor.rowsWritten };
    };
    const catalog: Catalog = {
      run: (query, ...values) => exec(query, values).written,
      all: <T>(query: string, ...values: (string | number)[]) => exec(query, values).got as T[],
      rows: () => ({ ...rows }),
    };
    this.directory = new ServerDirectory(() => catalog, readWorld, budgetOf(env.BUDGET));
    this.storage = state.storage;
    this.key = env.OPERATOR_KEY;
    this.now = now;
  }
  /** A throw here, as when the store refuses, reaches the Worker, which words it. */
  async fetch(request: Request): Promise<Response> {
    const now = this.now();
    // The Worker says how many requests this one stands for: those it answered itself count against the day too.
    this.directory.spend({ wakes: 1, asked: Math.min(1e6, Math.max(1, Math.floor(Number(request.headers.get(ASKED_HEADER)) || 1))) });
    const answer = await this.reply(request, now);
    await this.arm(now);
    return answer;
  }
  private async reply(request: Request, now: number): Promise<Response> {
    const requester = requesterOf(request.headers.get("cf-connecting-ip") ?? "");
    if (request.method !== "POST" || new URL(request.url).pathname !== "/directory") return this.directory.answer(request, requester, now);
    // What the POST asks is read from a copy, so the list reads its own and words its own refusals.
    const said = await askedOf(request.clone()).catch(() => null);
    const verb = said ? keeperVerbs.get(said.action) : undefined;
    if (!verb && said?.action !== "worlds") return this.directory.answer(request, requester, now);
    if (!(await keeperKey(this.key, request.headers.get("authorization")))) return told(NOT_KEEPER, 403);
    // The worlds go out as their pages keep them, unparsed: a free plan gives a request 10 ms of processor.
    if (!verb) return new Response(`{"worlds":[${this.directory.worldsText()}],"bans":${JSON.stringify(this.directory.bans())},"day":${JSON.stringify(this.directory.day(now))}}`, { headers: { "content-type": "application/json;charset=utf-8", "cache-control": "no-store" } });
    if (typeof said!.address !== "string") return told({ error: "Name a world's address as the list shows it, or a host name to ban." }, 400);
    return told({ done: verb(this.directory, said!.address, now) });
  }
  /** The alarm: the batch that is due, and the alarm for the next. A list with no world sets none. */
  async alarm(): Promise<void> {
    const now = this.now();
    // The alarm for the next batch is a row written, counted here so the batch's own write holds it.
    this.directory.spend({ wakes: 1, written: 1 });
    this.ringing = true;
    this.alarmAt = null;
    try {
      // A batch the store refused is not run again at once, as an alarm that throws would be: the list rests first.
      const next = await this.directory.cascade(now).catch(() => now + REST_MS);
      if (next !== null) await this.set(next, now);
    } catch (e) {
      // The alarm could not be set. Cloudflare runs this again, and the next request looks for an alarm too.
      this.alarmAt = undefined;
      throw e;
    } finally {
      this.ringing = false;
    }
  }
  private async set(at: number, now: number): Promise<void> {
    const when = Math.max(at, now + 1);
    await this.storage.setAlarm(when);
    this.alarmAt = when;
  }
  /**
   * After a request: sets the alarm where a list with worlds has none, after its first world or an alarm that was
   * lost. A list that will sleep before its next batch writes down what it has counted, which its memory would lose.
   */
  private async arm(now: number): Promise<void> {
    if (this.ringing) return;
    try {
      if (this.alarmAt === undefined) this.alarmAt = await this.storage.getAlarm();
      if (this.alarmAt === null) {
        const due = this.directory.due(now);
        if (due !== null) {
          await this.set(due, now);
          this.directory.spend({ written: 1 });
        }
      }
      if (this.alarmAt === null || this.alarmAt - now > AWAKE_MS) this.directory.keep(now);
    } catch {
      // A store that refuses is asked again at the next request, and the request is answered all the same.
    }
  }
}

/** Why a POST need not reach the list, in the words the list would use; null for one the list must see. */
async function unfit(request: Request, key: string | undefined): Promise<Response | null> {
  try {
    const said = await askedOf(request.clone());
    if (said.action === "announce") {
      listingAddress(said.address);
      return null;
    }
    if (said.action !== "worlds" && !keeperVerbs.has(said.action)) throw new Refused("Unknown directory action.");
    return (await keeperKey(key, request.headers.get("authorization"))) ? null : told(NOT_KEEPER, 403);
  } catch (e) {
    return told({ error: e instanceof Refused ? e.message : "Invalid directory request." }, 400);
  }
}

/** The Worker: /directory and /worlds.json from the one list, by the clock `now`. */
export function listWorker(now: () => number = Date.now) {
  /** What the list last answered a GET of each path, and until when it is not asked again. One with no body is a list that did not answer. */
  const kept = new Map<string, { until: number; body?: string; headers?: Headers }>();
  /** The requests this Worker has had since it last told the list. */
  let unsaid = 0;
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      unsaid++;
      const { pathname } = new URL(request.url);
      // Cloudflare has looked for a file of the site by now, and found none.
      if (pathname !== "/directory" && pathname !== "/worlds.json") return new Response("not found", { status: 404 });
      // What needs no list is answered here, and costs the list's object none of its day.
      const early = unasked(request.method, pathname) ?? (request.method === "POST" ? await unfit(request, env.OPERATOR_KEY) : null);
      if (early) return early;
      const list = env.LIST.get(env.LIST.idFromName("list"));
      /** Asks the list, and tells it of the requests it did not see. A list that could not be reached is told next time. */
      const ask = async (): Promise<Response> => {
        const told = unsaid,
          headers = new Headers(request.headers);
        headers.set(ASKED_HEADER, String(told));
        unsaid = 0;
        return list.fetch(new Request(request, { headers })).catch((e: unknown) => {
          unsaid += told;
          throw e;
        });
      };
      const had = kept.get(pathname);
      /** What was kept, which a browser may keep for as long as the Worker still does. */
      const last = (): Response => {
        if (had?.body === undefined) return resting(true);
        const headers = new Headers(had.headers);
        headers.set("cache-control", `public, max-age=${Math.max(0, Math.ceil((had.until - now()) / 1000))}`);
        return new Response(had.body, { headers });
      };
      try {
        if (request.method !== "GET") return await ask();
        if (had && had.until > now()) return last();
        // Set before the list is asked, so whoever comes meanwhile is answered with what was kept and a crowd is one request.
        if (had) had.until = now() + RETRY_MS;
        const res = await ask();
        if (res.status === 200) {
          // The answer is kept for as long as the list tells a reader to wait.
          const again = Math.min(READ_AGAIN.most, Math.max(READ_AGAIN.least, Number(res.headers.get(AGAIN_HEADER)) || 0));
          const fresh = { until: now() + again * 1000, body: await res.text(), headers: new Headers(res.headers) };
          kept.set(pathname, fresh);
          return new Response(fresh.body, { headers: fresh.headers });
        }
      } catch {
        // The object could not be reached, which is told as the list's own failure is.
        if (request.method !== "GET") return resting();
      }
      // The list did not answer: its last answer goes on, and with none the next GETs do not ask it either.
      if (!had) kept.set(pathname, { until: now() + RETRY_MS });
      return last();
    },
  };
}

export default listWorker();
