// The server list on a Cloudflare Worker, one worked example of a host (site/README.md). A Durable Object keeps the
// list in its SQLite store, and Cloudflare serves the site's files before the Worker is asked.

import { RESTING, Refused, ServerDirectory, askedOf, keeperVerbs, listingAddress, readWorld, requesterOf, unasked, type Catalog } from "../../shared/directory.ts";
import type { DurableObjectNamespace, DurableObjectState } from "./cloudflare.d.ts";

/** The Worker's bindings, as wrangler.jsonc names them. */
export interface Env {
  LIST: DurableObjectNamespace;
  /** The seconds between a world's announcements that the list asks for. */
  AGAIN?: string;
  /** The keeper's key, a secret of 16 characters or more. With none set, no keeper's verb is done. */
  OPERATOR_KEY?: string;
}

/** The shortest key a list takes: nothing slows a guesser but the key's own length. */
const KEY_MIN = 16;

/** How long a Worker answers a GET with what the list last said. */
const KEEP_MS = 15_000;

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

/** The list: one object for every request, with its worlds in the object's SQLite store. */
export class ListObject {
  private readonly directory: ServerDirectory;
  private readonly key: string | undefined;
  constructor(state: DurableObjectState, env: Env) {
    const { sql } = state.storage;
    const catalog: Catalog = {
      run(query, ...values) {
        const cursor = sql.exec(query, ...values);
        // A cursor has counted its rows written once it is read to the end.
        cursor.toArray();
        return cursor.rowsWritten;
      },
      all: <T>(query: string, ...values: (string | number)[]) => sql.exec(query, ...values).toArray() as T[],
    };
    this.directory = new ServerDirectory(() => catalog, readWorld, Number(env.AGAIN));
    this.key = env.OPERATOR_KEY;
  }
  /** A throw here, as when the store refuses, reaches the Worker, which words it. */
  async fetch(request: Request): Promise<Response> {
    const requester = requesterOf(request.headers.get("cf-connecting-ip") ?? "");
    if (request.method !== "POST" || new URL(request.url).pathname !== "/directory") return this.directory.answer(request, requester);
    // What the POST asks is read from a copy, so the list reads its own and words its own refusals.
    const said = await askedOf(request.clone()).catch(() => null);
    const verb = said ? keeperVerbs.get(said.action) : undefined;
    if (!verb && said?.action !== "worlds") return this.directory.answer(request, requester);
    if (!(await keeperKey(this.key, request.headers.get("authorization")))) return told(NOT_KEEPER, 403);
    if (!verb) return told({ worlds: this.directory.worlds(), bans: this.directory.bans() });
    if (typeof said!.address !== "string") return told({ error: "Name a world's address as the list shows it, or a host name to ban." }, 400);
    return told({ done: verb(this.directory, said!.address) });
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
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const { pathname } = new URL(request.url);
      // Cloudflare has looked for a file of the site by now, and found none.
      if (pathname !== "/directory" && pathname !== "/worlds.json") return new Response("not found", { status: 404 });
      // What needs no list is answered here, and costs the list's object none of its day.
      const early = unasked(request.method, pathname) ?? (request.method === "POST" ? await unfit(request, env.OPERATOR_KEY) : null);
      if (early) return early;
      const list = env.LIST.get(env.LIST.idFromName("list"));
      const had = kept.get(pathname);
      const last = () => (had?.body === undefined ? resting(true) : new Response(had.body, { headers: had.headers! }));
      try {
        if (request.method !== "GET") return await list.fetch(request);
        if (had && had.until > now()) return last();
        // Set before the list is asked, so whoever comes meanwhile is answered with what was kept and a crowd is one request.
        if (had) had.until = now() + KEEP_MS;
        const res = await list.fetch(request);
        if (res.status === 200) {
          const headers = new Headers(res.headers);
          headers.set("cache-control", `public, max-age=${KEEP_MS / 1000}`);
          const fresh = { until: now() + KEEP_MS, body: await res.text(), headers };
          kept.set(pathname, fresh);
          return new Response(fresh.body, { headers });
        }
      } catch {
        // The object could not be reached, which is told as the list's own failure is.
        if (request.method !== "GET") return resting();
      }
      // The list did not answer: its last answer goes on, and with none the next GETs do not ask it either.
      if (!had) kept.set(pathname, { until: now() + KEEP_MS });
      return last();
    },
  };
}

export default listWorker();
