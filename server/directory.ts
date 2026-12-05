// The server list on Bun (shared/directory.ts): its file, the DNS check, the keeper's command and a host of its own.
//
//   bun server/directory.ts <file>                                              every world: online, away or hidden
//   bun server/directory.ts <file> hide|show|remove|feature|unfeature <address>
//   bun server/directory.ts <file> serve [--port 8790] [--host 127.0.0.1] [--site <folder>]

import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { ServerDirectory, againOf, readWorld as readOpen, type Catalog, type ReadWorld } from "../shared/directory.ts";
import { serveFile } from "./files.ts";
import { clientAddress } from "./front.ts";
import { stopOnSignals } from "./signals.ts";
import { plain } from "../shared/listing.ts";
export { plain };
export { ServerDirectory, listingAddress, type Catalog, type Listing, type ReadWorld } from "../shared/directory.ts";

/** An address no directory reads from: this machine, a private network, link-local, multicast or unspecified. */
export function privateAddress(ip: string): boolean {
  const v4 = isIP(ip) === 4 ? ip : /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4) {
    const [a, b] = v4.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168);
  }
  const s = ip.toLowerCase();
  return s === "::" || s === "::1" || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s) || isIP(s) !== 6;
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

/** The list kept in the SQLite file at `file`. */
export function openDirectory(file: string, readFrom: ReadWorld = readWorld, again?: number): ServerDirectory & { close(): void } {
  const kept = fileCatalog(file);
  return Object.assign(new ServerDirectory(kept.store, readFrom, again), { close: kept.close });
}

/** Runs `run` after `ms`, unless the function it gives is called first. */
type Later = (run: () => void, ms: number) => () => void;
const timer: Later = (run, ms) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

/** A world's announcing: each list, by name, asked now and again when its last reply says (againOf). Gives the stop. */
export function announcing(lists: Readonly<Record<string, () => Promise<unknown>>>, later: Later = timer, say: (line: string) => void = console.log): () => void {
  let stopped = false;
  const waits = new Map<string, () => void>(),
    refused = new Map<string, string>();
  const ask = (name: string): void =>
    void Promise.resolve()
      .then(lists[name])
      .then((reply) => reply as { again?: unknown; error?: unknown } | null, () => null)
      .then((reply) => {
        if (stopped) return;
        // A list's refusal is said once, and again if it changes.
        const error = plain(reply?.error).slice(0, 200);
        if (error && error !== refused.get(name)) say(`directory: ${name} does not list this world: ${error}`);
        refused.set(name, error);
        waits.set(name, later(() => ask(name), againOf(reply?.again) * 1000));
      });
  for (const name of Object.keys(lists)) ask(name);
  return () => {
    stopped = true;
    for (const cancel of waits.values()) cancel();
  };
}

/** A list's own host: /directory and /worlds.json from the list in `file`, made if there is none, the rest from `site`. */
export function serveDirectory(file: string, opts: { port?: number; hostname?: string; site?: string; readFrom?: ReadWorld } = {}): { port: number; stop(): void } {
  const kept = fileCatalog(file);
  kept.store(true);
  const directory = new ServerDirectory(kept.store, opts.readFrom ?? readWorld);
  // Read now, so a file that cannot hold the list stops the host as it starts.
  directory.worlds();
  const site = opts.site ? resolve(opts.site) : "";
  const server = Bun.serve({
    port: opts.port ?? 8790,
    hostname: opts.hostname ?? "127.0.0.1",
    maxRequestBodySize: 65536,
    fetch(req, srv) {
      const { pathname } = new URL(req.url);
      if (pathname === "/directory" || pathname === "/worlds.json") return directory.answer(req, clientAddress(srv.requestIP(req)?.address ?? "", req.headers.get("x-forwarded-for")));
      if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
      return site ? serveFile(site, req, pathname) : new Response("not found", { status: 404 });
    },
  });
  return { port: server.port ?? 0, stop: () => (void server.stop(true), kept.close()) };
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
    if (!file || !existsSync(file)) stop("Name a directory file: <save>.directory.sqlite, or directory.sqlite in a cluster's folder.");
    const directory = openDirectory(file!);
    if (!verb) {
      const rows = directory.worlds();
      if (!rows.length) console.log("No worlds.");
      for (const r of rows)
        console.log(`${r.hidden ? "hidden" : r.online ? "online" : "away  "}  ${r.address}  ${JSON.stringify(r.name)}  ${JSON.stringify(r.map)}  ${r.players}/${r.max}${r.featured ? "  featured" : ""}`);
    } else {
      const act = new Map([
        ["hide", (a: string) => directory.hide(a)],
        ["show", (a: string) => directory.hide(a, false)],
        ["remove", (a: string) => directory.remove(a)],
        ["feature", (a: string) => directory.feature(a)],
        ["unfeature", (a: string) => directory.feature(a, false)],
      ]).get(verb);
      const address = rest[0];
      if (!act || !address) stop("Use hide, show, remove, feature or unfeature, and a world's address as the list shows it; or serve.");
      console.log(act!(address!) ? `${verb}: ${address}` : `no world at ${address}${verb === "remove" ? " that is not hidden" : ""}`);
    }
    directory.close();
  }
}
