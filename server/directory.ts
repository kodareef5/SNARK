// The server list on Bun (shared/directory.ts): its file, the DNS check, the keeper's command and a host of its own.
//
//   bun server/directory.ts <file>                                              every world: online, away or hidden
//   bun server/directory.ts <file> hide|show|remove|feature|unfeature <address>
//   bun server/directory.ts <file> ban|unban <host>                             a host name and every name under it
//   bun server/directory.ts <file> day                                          what the day has spent, and the list's pace
//   bun server/directory.ts <file> serve [--port 8790] [--host 127.0.0.1] [--site <folder>]
//
// For a list on a host that takes the keeper's key (site/worker), <file> is the list's https address, and the key is in
// SNARK_LIST_KEY.

import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { resolve } from "node:path";
import type { Budget } from "../shared/cascade.ts";
import { ServerDirectory, againOf, groupsOf, jsonOf, keeperVerbs, readWorld as readOpen, requesterOf, type Catalog, type ReadWorld } from "../shared/directory.ts";
import { serveFile } from "./files.ts";
import { clientAddress } from "./front.ts";
import { stopOnSignals } from "./signals.ts";
import { cut, plain } from "../shared/listing.ts";
export { plain };
export { ServerDirectory, listingAddress, requesterOf, type Catalog, type Listing, type ReadWorld } from "../shared/directory.ts";

/** An IPv4 address no directory reads from: this machine, a private network, link-local, multicast, or a range kept for tests and documents. */
const private4 = (a: number, b: number, c: number): boolean =>
  a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) ||
  (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);

/** An address no directory reads from: one of those as IPv4 or held in an IPv6 address, or the like of them in IPv6. Nonsense is one too. */
export function privateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b, c] = ip.split(".").map(Number) as [number, number, number];
    return private4(a, b, c);
  }
  const g = groupsOf(ip) as [number, number, number, number, number, number, number, number] | null;
  if (!g) return true;
  const held = (high: number, low: number) => private4(high >> 8, high & 255, low >> 8);
  // ::/96 is the unspecified address, this machine, and IPv4 written in a form nobody routes.
  if (g.slice(0, 6).every((n) => n === 0)) return true;
  // IPv4 as IPv6 writes it (::ffff:a.b.c.d), through NAT64 (64:ff9b::/96) and through 6to4 (2002::/16).
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return held(g[6], g[7]);
  if (g[0] === 0x64 && g[1] === 0xff9b) return g.slice(2, 6).some((n) => n !== 0) || held(g[6], g[7]);
  if (g[0] === 0x2002) return held(g[1], g[2]);
  // Unique local (fc00::/7), link-local and site-local (fe80::/9), multicast (ff00::/8), documentation (2001:db8::/32).
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xff80) === 0xfe80 || (g[0] & 0xff00) === 0xff00 || (g[0] === 0x2001 && g[1] === 0xdb8);
}

/** A read of a world as the shared read does it, where its name leads to no private address. `ips` is DNS. */
export const readChecked =
  (ips: (host: string) => Promise<string[]> = async (host) => (await lookup(host, { all: true })).map((ip) => ip.address)): ReadWorld =>
  async (address) => {
    const found = await ips(new URL(address).hostname).catch(() => []);
    return !found.length || found.some(privateAddress) ? null : readOpen(address);
  };
export const readWorld = readChecked();

/** A SQLite file as a list's catalog, opened at the first write or where the file is there: a read never makes it. */
export function fileCatalog(file: string): { store: (make: boolean) => Catalog | null; close(): void } {
  let db: Database | null = null;
  const catalog: Catalog = {
    run: (sql, ...values) => db!.query(sql).run(...values).changes,
    all: <T>(sql: string, ...values: (string | number)[]) => db!.query(sql).all(...values) as T[],
  };
  return {
    store: (make) => (db || make || file === ":memory:" || existsSync(file) ? ((db ??= new Database(file, { create: true })), catalog) : null),
    close: () => db?.close(),
  };
}

/** The list kept in the SQLite file at `file`. It reads its worlds again only where `cascading` runs it. */
export function openDirectory(file: string, readFrom: ReadWorld = readWorld, budget?: Budget): ServerDirectory & { close(): void } {
  const kept = fileCatalog(file);
  return Object.assign(new ServerDirectory(kept.store, readFrom, budget), { close: kept.close });
}

/** Runs `run` after `ms`, unless the function it gives is called first. */
type Later = (run: () => void, ms: number) => () => void;
const timer: Later = (run, ms) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

/** A world's announcement of `address` to the list at `to`: the list's reply, read to 4096 bytes, with no redirect followed. */
export const announceTo = (to: string, address: string): Promise<unknown> =>
  fetch(to, { method: "POST", redirect: "error", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "announce", address }), signal: AbortSignal.timeout(8000) }).then((r) => jsonOf(r.body, 4096));

/** The longest a list's cascade sleeps: a list that changed under it, or a first world, is seen within this. */
const CASCADE_LOOK_MS = 15_000;

/** A list's cascade on a timer: each batch as it falls due (shared/cascade.ts). Gives the stop. */
export function cascading(list: ServerDirectory, later: Later = timer, now: () => number = Date.now): () => void {
  let stopped = false,
    cancel = (): void => {};
  const wait = (at: number | null): void => {
    if (!stopped) cancel = later(turn, Math.min(CASCADE_LOOK_MS, Math.max(0, (at ?? Infinity) - now())));
  };
  // A batch the store refused is tried again as any other is: the list itself rests first.
  const turn = (): void => void (stopped || list.cascade(now()).then(wait, () => wait(null)));
  cancel = later(turn, 0);
  return () => {
    stopped = true;
    cancel();
  };
}

/** The longest a world waits, in seconds, to ask a list that goes on refusing it and names no longer wait. */
const REFUSED_MOST = 3600;

/**
 * A world's announcing: each list, by name, asked now and again when its last reply says (againOf). A list that
 * goes on refusing is asked after a minute, then two, doubling to an hour, or later if it says so. Gives the stop.
 */
export function announcing(lists: Readonly<Record<string, () => Promise<unknown>>>, later: Later = timer, say: (line: string) => void = console.log): () => void {
  let stopped = false;
  const waits = new Map<string, () => void>(),
    refused = new Map<string, string>(),
    refusals = new Map<string, number>();
  const ask = (name: string): void =>
    void Promise.resolve()
      .then(lists[name])
      .then((reply) => reply as { again?: unknown; error?: unknown } | null, () => null)
      .then((reply) => {
        if (stopped) return;
        let wait = 60;
        try {
          wait = againOf(reply?.again);
          // A list's refusal is said once, and again if it changes.
          const error = cut(plain(reply?.error), 200);
          if (error && error !== refused.get(name)) say(`directory: ${name} does not list this world: ${error}`);
          refused.set(name, error);
          const times = error ? (refusals.get(name) ?? 0) + 1 : 0;
          refusals.set(name, times);
          if (times) wait = Math.max(wait, Math.min(REFUSED_MOST, 60 * 2 ** Math.min(times - 1, 10)));
        } finally {
          // Whatever the reply was, the list is asked again.
          waits.set(name, later(() => ask(name), wait * 1000));
        }
      });
  for (const name of Object.keys(lists)) ask(name);
  return () => {
    stopped = true;
    for (const cancel of waits.values()) cancel();
  };
}

/** A list's own host: /directory and /worlds.json from the list in `file`, made if there is none, the rest from `site`. Its worlds are read again on a timer. */
export function serveDirectory(file: string, opts: { port?: number; hostname?: string; site?: string; readFrom?: ReadWorld; budget?: Budget; later?: Later; now?: () => number } = {}): { port: number; stop(): void } {
  const kept = fileCatalog(file);
  kept.store(true);
  const directory = new ServerDirectory(kept.store, opts.readFrom ?? readWorld, opts.budget);
  // Read now, so a file that cannot hold the list stops the host as it starts.
  directory.worlds();
  const stopCascade = cascading(directory, opts.later, opts.now);
  const site = opts.site ? resolve(opts.site) : "";
  const server = Bun.serve({
    port: opts.port ?? 8790,
    hostname: opts.hostname ?? "127.0.0.1",
    maxRequestBodySize: 65536,
    fetch(req, srv) {
      const { pathname } = new URL(req.url);
      if (pathname === "/directory" || pathname === "/worlds.json") return directory.answer(req, requesterOf(clientAddress(srv.requestIP(req)?.address ?? "", req.headers.get("x-forwarded-for"))));
      if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
      return site ? serveFile(site, req, pathname) : new Response("not found", { status: 404 });
    },
  });
  return { port: server.port ?? 0, stop: () => (stopCascade(), void server.stop(true), kept.close()) };
}

/** A world of a list as the keeper's command prints it. A list elsewhere may send anything, so its words go through `plain` and JSON. */
export function keptLine(row: unknown): string {
  const r = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
  const count = (n: unknown) => (typeof n === "number" ? n : NaN);
  return `${r.hidden ? "hidden" : r.online ? "online" : "away  "}  ${plain(r.address)}  ${JSON.stringify(plain(r.name))}  ${JSON.stringify(plain(r.map))}  ${count(r.players)}/${count(r.max)}${r.featured ? "  featured" : ""}`;
}

/** What the keeper's command says when a verb did nothing. */
const undone = (verb: string, name: string) =>
  verb === "ban" ? `${name} is not a host name: name one as example.org` : verb === "unban" ? `no ban of ${name}` : `no world at ${name}${verb === "remove" ? " that is not hidden" : ""}`;

/** A list's day as the keeper's command prints it: what it has spent, as far as it sees, and the pace that gives. */
export function dayLine(day: unknown): string {
  const d = (day && typeof day === "object" ? day : {}) as Record<string, unknown>;
  const n = (name: string) => (typeof d[name] === "number" ? Math.round(d[name]) : NaN);
  return [
    `today   ${n("worlds")} worlds in ${n("pages")} pages: ${n("batches")} batches, ${n("reads")} reads of worlds, ${n("wakes")} wake-ups, ${n("asked")} requests, ${n("written")} rows written, ${n("read")} rows read`,
    `pace    every world in ${n("cycle") / 1000} s, batches ${n("every") / 1000} s apart at least, online for ${n("tolerance") / 1000} s; a world announces each ${n("again")} s, a reader asks each ${n("reader")} s; slowed ${typeof d.slow === "number" ? d.slow.toFixed(2) : NaN} times`,
  ].join("\n");
}

/** Asks the list at `url` for a keeper's verb, with its key: what it answered, or a throw with why it did not. */
export async function askList(url: string, key: string, action: string, address?: string): Promise<{ worlds?: unknown[]; bans?: string[]; done?: boolean; day?: unknown }> {
  // No redirect is followed, so the key goes to the address the keeper typed and no other.
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ action, address }),
    signal: AbortSignal.timeout(10_000),
  });
  const said = (await res.json().catch(() => null)) as { error?: unknown; worlds?: unknown; bans?: unknown; done?: unknown; day?: unknown } | null;
  if (!res.ok || !said || typeof said !== "object") throw Error(cut(plain(said?.error), 200) || `the list answered ${res.status}`);
  return { ...(Array.isArray(said.worlds) ? { worlds: said.worlds } : {}), ...(Array.isArray(said.bans) ? { bans: said.bans.map(plain) } : {}), ...(said.done === undefined ? {} : { done: said.done === true }), ...(said.day && typeof said.day === "object" ? { day: said.day } : {}) };
}

if (import.meta.main) {
  const [file, verb, ...rest] = process.argv.slice(2);
  const stop = (why: string) => (console.error(why), process.exit(1));
  if (verb === "serve") {
    const value = (name: string): string | undefined => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
    const site = value("--site");
    if (site && !existsSync(site)) stop(`--site ${site}: no such folder`);
    const running = serveDirectory(file!, { port: Number(value("--port") ?? 8790), ...(value("--host") ? { hostname: value("--host")! } : {}), ...(site ? { site } : {}) });
    console.log(`SNARK server list on http://${value("--host") ?? "127.0.0.1"}:${running.port}/directory, kept in ${resolve(file!)}`);
    stopOnSignals(() => running.stop());
  } else {
    const far = /^https:\/\/|^http:\/\/127\.0\.0\.1[:/]/.test(file ?? "");
    if (!far && (!file || !existsSync(file))) stop("Name a directory file: <save>.directory.sqlite, or directory.sqlite in a cluster's folder; or a list's https address.");
    const key = process.env.SNARK_LIST_KEY ?? "";
    if (far && !key) stop("Put the list's key in SNARK_LIST_KEY.");
    const address = rest[0];
    if (verb && verb !== "day" && (!keeperVerbs.has(verb) || !address)) stop("Use hide, show, remove, feature or unfeature and a world's address as the list shows it, ban or unban and a host name, day, or serve.");
    const directory = far ? null : openDirectory(file!);
    try {
      if (verb === "day") console.log(dayLine(directory ? directory.day() : (await askList(file!, key, "worlds")).day));
      else if (!verb) {
        const far = directory ? null : await askList(file!, key, "worlds");
        const rows: unknown[] = directory ? directory.worlds() : (far!.worlds ?? []);
        if (!rows.length) console.log("No worlds.");
        for (const r of rows) console.log(keptLine(r));
        for (const host of directory ? directory.bans() : (far!.bans ?? [])) console.log(`banned  ${plain(host)}`);
      } else {
        const done = directory ? keeperVerbs.get(verb)!(directory, address!) : (await askList(file!, key, verb, address)).done;
        console.log(done ? `${verb}: ${address}` : undone(verb, address!));
      }
    } catch (e) {
      stop(`${file}: ${e instanceof Error ? e.message : e}`);
    }
    directory?.close();
  }
}
