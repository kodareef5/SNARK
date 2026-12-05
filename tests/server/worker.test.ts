// The server list on a Cloudflare Worker (site/worker): the Worker's own fetch, over a store shaped like a Durable
// Object's, with the keeper's verbs behind a key and the keeper's command sent to a list by its address.

import { afterAll, expect, setSystemTime, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { askList } from "../../server/directory.ts";
import { deployConfig, writeDeploy } from "../../tools/site.ts";
import { ListObject, keeperKey, listWorker, type Env } from "../../site/worker/main.ts";

const ROOT = resolve(import.meta.dir, "../..");
const KEY = "a-key-only-the-keeper-has-0123456789";
// A world names the lists it asks to be in: the Worker's as the tests reach it, by name and on this machine.
const reef = { name: "Reef", map: "Miami", mapId: "core:miami", version: "0.0.19", players: 2, max: 10, listed: true, lists: ["list.example", "127.0.0.1"] };
const miami = "https://play.example.org/miami/",
  tampa = "https://play.example.org/tampa/";
const VERBS = ["hide", "show", "remove", "feature", "unfeature"];

const stops: (() => void)[] = [];
afterAll(() => {
  for (const stop of stops) stop();
});

/** A Worker as Cloudflare runs it: its bindings, the one object of its list over SQLite in memory, and its clock. */
function cloud(vars: { AGAIN?: string; OPERATOR_KEY?: string } = {}) {
  const db = new Database(":memory:");
  stops.push(() => db.close());
  const total = () => (db.query("SELECT total_changes() AS n").get() as { n: number }).n;
  /** sql.exec as a Durable Object has it: a cursor with its rows and how many it wrote, index rows counted too. */
  const exec = (query: string, ...bindings: (string | number)[]) => {
    const before = total(),
      rows = db.query(query).all(...bindings) as Record<string, unknown>[],
      rowsWritten = 2 * (total() - before);
    written += rowsWritten;
    return { toArray: () => rows, rowsWritten };
  };
  let object: ListObject | undefined,
    time = Date.now(),
    written = 0;
  /** Each request the object was woken for, and each name an object was asked for by. */
  const woken: string[] = [],
    names = new Set<unknown>();
  const env: Env = {
    ...vars,
    LIST: {
      idFromName: (name) => (names.add(name), name),
      get: () => ({
        fetch: async (request) => {
          woken.push(`${request.method} ${new URL(request.url).pathname}`);
          return (object ??= new ListObject({ storage: { sql: { exec } } }, env)).fetch(request);
        },
      }),
    },
  };
  const worker = listWorker(() => time);
  const ask = (method: string, path: string, body?: object, headers: Record<string, string> = {}) =>
    worker.fetch(new Request(`https://list.example${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
  return {
    env,
    worker,
    woken,
    names,
    ask,
    db,
    /** The rows the list's store has written so far. */
    written: () => written,
    pass: (ms: number) => void (time += ms),
    announce: (address: string, headers?: Record<string, string>) => ask("POST", "/directory", { action: "announce", address }, headers),
    /** A keeper's verb sent with `key`, or with no key at all. */
    keeper: (key: string | null, action: string, address?: string) => ask("POST", "/directory", { action, address }, key === null ? {} : { authorization: `Bearer ${key}` }),
  };
}

/** While `run` goes, each world of `said` answers at its address as a list reads it, and no other https address answers. */
async function withWorlds<T>(said: Record<string, object>, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://")) return real(input, init);
    const world = url.endsWith("/entry-world.json") ? said[url.slice(0, -"entry-world.json".length)] : undefined;
    return Promise.resolve(world ? Response.json(world) : new Response("not found", { status: 404 }));
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}

const said = async (res: Response | Promise<Response>) => [(await res).status, await (await res).json()];
type Row = { address: string; hidden: boolean; featured: boolean };

test("a world that announces to the Worker is read at its address and listed", async () => {
  const { ask, announce, names, pass } = cloud();
  await withWorlds({ [miami]: reef }, async () => {
    expect(await said(ask("GET", "/directory"))).toEqual([200, []]);
    expect([(await announce("https://nothing.example.org/")).status, (await announce("https://10.0.0.5/")).status]).toEqual([422, 400]);
    expect(await said(announce("https://play.example.org/miami"))).toEqual([200, { ok: true, listed: true, again: 60 }]);
    pass(15_000);
    expect(await said(ask("GET", "/directory"))).toMatchObject([200, [{ address: miami, name: "Reef", version: "0.0.19", online: true, featured: false }]]);
    expect(await said(ask("GET", "/worlds.json"))).toEqual([200, [{ name: "Reef", map: "Miami", mapId: "core:miami", address: miami, players: 2, max: 10 }]]);
  });
  // Any other path is a file of the site that Cloudflare did not find. Every request went to the object of one name.
  expect([(await ask("GET", "/")).status, (await ask("POST", "/directory/more", {})).status, [...names]]).toEqual([404, 404, ["list"]]);
});

test("the Worker's AGAIN says how often a world announces, within what a list may ask", async () => {
  await withWorlds({ [miami]: reef }, async () => {
    const again = async (AGAIN?: string) => ((await (await cloud(AGAIN === undefined ? {} : { AGAIN }).announce(miami)).json()) as { again: number }).again;
    expect([await again("300"), await again("5"), await again("86400"), await again("soon"), await again()]).toEqual([300, 60, 900, 60, 60]);
  });
});

test("the keeper's verbs are done for the Worker's key", async () => {
  const { announce, ask, keeper, pass } = cloud({ OPERATOR_KEY: KEY });
  const shown = async () => ((await (await keeper(KEY, "worlds")).json()) as { worlds: Row[] }).worlds.map((w) => [w.address, w.hidden, w.featured]);
  await withWorlds({ [miami]: reef, [tampa]: { ...reef, name: "Bay" } }, async () => {
    for (const address of [miami, tampa]) expect((await announce(address)).status).toBe(200);
  });
  expect(await said(keeper(KEY, "hide", miami))).toEqual([200, { done: true }]);
  expect(await shown()).toEqual([[miami, true, false], [tampa, false, false]]);
  expect(((await (await ask("GET", "/directory")).json()) as Row[]).map((w) => w.address)).toEqual([tampa]);
  expect(await said(keeper(KEY, "show", miami))).toEqual([200, { done: true }]);
  expect(await said(keeper(KEY, "feature", tampa))).toEqual([200, { done: true }]);
  expect(await shown()).toEqual([[miami, false, false], [tampa, false, true]]);
  pass(15_000);
  expect(((await (await ask("GET", "/directory")).json()) as Row[]).map((w) => [w.address, w.featured])).toEqual([[tampa, true], [miami, false]]);
  expect(await said(keeper(KEY, "unfeature", tampa))).toEqual([200, { done: true }]);
  expect(await said(keeper(KEY, "remove", tampa))).toEqual([200, { done: true }]);
  expect(await shown()).toEqual([[miami, false, false]]);
  // A world the list never heard of is not done, and a verb needs its address.
  expect(await said(keeper(KEY, "hide", tampa))).toEqual([200, { done: false }]);
  expect((await keeper(KEY, "hide")).status).toBe(400);
});

test("every keeper's verb is refused alike with no key set, a wrong key, one of another length and none sent", async () => {
  const refused = [403, { error: "Not the keeper's key." }];
  const cases: [set: string | undefined, sent: string | null][] = [
    [undefined, KEY],
    [undefined, ""],
    [undefined, "undefined"],
    ["", ""],
    [KEY, KEY.replace(/.$/, "x")],
    [KEY, KEY + "9"],
    [KEY, KEY.slice(1)],
    [KEY, ""],
    [KEY, null],
  ];
  for (const [set, sent] of cases) {
    const { announce, ask, keeper } = cloud(set === undefined ? {} : { OPERATOR_KEY: set });
    await withWorlds({ [miami]: reef }, async () => void (await announce(miami)));
    for (const action of ["worlds", ...VERBS]) expect([set, sent, action, ...(await said(keeper(sent, action, miami)))]).toEqual([set, sent, action, ...refused]);
    // The key sent bare, with no Bearer before it, is no key.
    expect(await said(ask("POST", "/directory", { action: "hide", address: miami }, { authorization: KEY }))).toEqual(refused);
    // Nothing was done to the world.
    expect(await said(ask("GET", "/directory"))).toMatchObject([200, [{ address: miami, featured: false }]]);
  }
});

test("the keeper's key is matched whole, and no key set matches nothing", async () => {
  const fits = (key: string | undefined, header: string | null) => keeperKey(key, header);
  // A key set with a line's end after it is the key without it.
  expect(await Promise.all([fits(KEY, `Bearer ${KEY}`), fits(`${KEY}\n`, `Bearer ${KEY}`), fits("k".repeat(16), `Bearer ${"k".repeat(16)}`)])).toEqual([true, true, true]);
  // A key under 16 characters is no key, sent right or not.
  expect(await Promise.all([fits("k", "Bearer k"), fits("k".repeat(15), `Bearer ${"k".repeat(15)}`), fits(" ".repeat(20), `Bearer ${" ".repeat(20)}`)])).toEqual([false, false, false]);
  const none = [fits(KEY, KEY), fits(KEY, `Bearer ${KEY} `), fits(KEY, `bearer ${KEY}`), fits(KEY, "Bearer "), fits(KEY, null), fits(undefined, "Bearer "), fits("", "Bearer "), fits(undefined, null), fits(undefined, "Bearer undefined")];
  expect(await Promise.all(none)).toEqual(none.map(() => false));
});

test("a GET is answered for 15 s from what the list last said, and a POST always goes to the list", async () => {
  const { announce, ask, pass, woken } = cloud();
  await withWorlds({ [miami]: reef }, async () => {
    const first = await ask("GET", "/directory");
    expect([await first.json(), first.headers.get("cache-control"), first.headers.get("access-control-allow-origin")]).toEqual([[], "public, max-age=15", "*"]);
    expect((await announce(miami)).status).toBe(200);
    // Within the 15 s the list is not asked, whatever follows the path, so a visitor sees what it said before.
    pass(14_999);
    const kept = await ask("GET", "/directory?now=1");
    expect([await kept.json(), kept.headers.get("cache-control"), kept.headers.get("access-control-allow-origin")]).toEqual([[], "public, max-age=15", "*"]);
    expect(woken).toEqual(["GET /directory", "POST /directory"]);
    pass(1);
    expect(await said(ask("GET", "/directory"))).toMatchObject([200, [{ address: miami }]]);
    // /worlds.json is kept by itself.
    for (let i = 0; i < 2; i++) expect(await said(ask("GET", "/worlds.json"))).toMatchObject([200, [{ address: miami }]]);
    expect(woken.slice(2)).toEqual(["GET /directory", "GET /worlds.json"]);
    // Two POSTs alike are two requests to the list, and neither answer may be kept by a browser.
    const again = [await announce(miami), await announce(miami)];
    expect(again.map((res) => [res.status, res.headers.get("cache-control")])).toEqual([[202, "no-store"], [202, "no-store"]]);
    expect(woken.slice(4)).toEqual(["POST /directory", "POST /directory"]);
  });
});

test("an announce writes one row however many hours it rolls, and a GET writes none", async () => {
  const { announce, ask, db, keeper, pass, written } = cloud({ OPERATOR_KEY: KEY });
  // The store as an object from before a listing had its peaks left it: that table, with no world in it.
  db.exec(
    "CREATE TABLE listings (address TEXT PRIMARY KEY, name TEXT, map TEXT, mapId TEXT, version TEXT, password INTEGER, players INTEGER, max INTEGER, seen INTEGER, hidden INTEGER NOT NULL DEFAULT 0, featured INTEGER NOT NULL DEFAULT 0, pve INTEGER, about TEXT, discord TEXT, tags TEXT)",
  );
  const HOUR = 3_600_000,
    start = Math.floor(Date.now() / HOUR) * HOUR + 60_000,
    world = { ...reef };
  /** What the list says of its one world once the Worker asks it again, and the rows that asking wrote. */
  const shown = async () => {
    pass(15_000);
    const before = written(),
      [w] = (await (await ask("GET", "/directory")).json()) as { since: number; peaks: number[] }[];
    return [w!.since, w!.peaks, written() - before];
  };
  /** The world announces with `players`: the list's answer, and the rows it wrote. */
  const heard = async (players: number) => {
    world.players = players;
    const before = written();
    return [(await announce(miami)).status, written() - before];
  };
  try {
    await withWorlds({ [miami]: world }, async () => {
      setSystemTime(new Date(start));
      // One row: the fake store counts it twice, for the row and its place in the index.
      expect([await heard(2), await shown()]).toEqual([[200, 2], [start, [2], 0]]);
      // Three hours on, a GET rolls the peaks for its answer alone, and the announce writes them with its one row.
      setSystemTime(new Date(start + 3 * HOUR));
      expect([await shown(), await heard(6), await shown()]).toEqual([[start, [2, -1, -1, -1], 0], [200, 2], [start, [2, -1, -1, 6], 0]]);
      // The keeper's listing has both facts.
      expect(((await (await keeper(KEY, "worlds")).json()) as { worlds: object[] }).worlds).toMatchObject([{ address: miami, since: start, peaks: [2, -1, -1, 6] }]);
    });
  } finally {
    setSystemTime();
  }
  expect(db.query("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([{ name: "listed" }]);
});

test("the requester is the address Cloudflare says connected", async () => {
  const { announce } = cloud();
  await withWorlds({ [miami]: reef }, async () => {
    const statuses = async (from: (i: number) => Record<string, string>) => {
      const got = new Set<number>();
      for (let i = 0; i < 31; i++) got.add((await announce(miami, from(i))).status);
      return [...got];
    };
    expect((await announce(miami, { "cf-connecting-ip": "198.51.100.1" })).status).toBe(200);
    // Thirty-one requesters may each announce. One is turned away at its 31st, whatever it says it was forwarded for.
    expect(await statuses((i) => ({ "cf-connecting-ip": `203.0.113.${i}` }))).toEqual([202]);
    expect(await statuses((i) => ({ "cf-connecting-ip": "203.0.113.200", "x-forwarded-for": `203.0.113.${i}` }))).toEqual([202, 429]);
  });
});

test("the keeper's command reaches a list by its address, with the key from the environment", async () => {
  const { env, worker } = cloud({ OPERATOR_KEY: KEY });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => worker.fetch(request, env) });
  stops.push(() => void server.stop(true));
  const list = `http://127.0.0.1:${server.port}/directory`;
  await withWorlds({ [miami]: reef }, async () => {
    const told = await fetch(list, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "announce", address: miami }) });
    expect(told.status).toBe(200);
  });
  expect(await askList(list, KEY, "feature", miami)).toEqual({ done: true });
  expect((await askList(list, KEY, "worlds")).worlds).toMatchObject([{ address: miami, name: "Reef", featured: true, hidden: false, online: true }]);
  await expect(askList(list, "not the key", "hide", miami)).rejects.toThrow("Not the keeper's key.");
  await expect(askList(`http://127.0.0.1:${server.port}/`, KEY, "worlds")).rejects.toThrow("the list answered 404");
  // The command itself, as the keeper types it.
  const command = async (key: string, ...words: string[]) => {
    const run = Bun.spawn([process.execPath, "server/directory.ts", list, ...words], { cwd: ROOT, env: { ...process.env, SNARK_LIST_KEY: key }, stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
    return [await run.exited, (out + err).trim()];
  };
  expect(await command(KEY, "hide", miami)).toEqual([0, `hide: ${miami}`]);
  expect(await command(KEY)).toEqual([0, `hidden  ${miami}  "Reef"  "Miami"  2/10  featured`]);
  expect(await command("not the key", "show", miami)).toEqual([1, `${list}: Not the keeper's key.`]);
  expect(await command("")).toEqual([1, "Put the list's key in SNARK_LIST_KEY."]);
});

test("the Worker bundles to one module that names the list's object and the Worker", async () => {
  const built = await Bun.build({ entrypoints: [resolve(ROOT, "site/worker/main.ts")], target: "browser", format: "esm" });
  expect([built.success, built.outputs.length]).toEqual([true, 1]);
  const code = await built.outputs[0]!.text();
  // Nothing is left to import, and Cloudflare finds the class its config names and the default it calls.
  const names = /export\s*\{([^}]*)\}\s*;?\s*$/.exec(code)?.[1] ?? "";
  expect([/^\s*import\s/m.test(code), /\bListObject\b/.test(names), /\bas default\b/.test(names)]).toEqual([false, true, true]);
});

test("a deploy folder holds the site, the Worker in one file and a config with its own name and domains", async () => {
  const example = { name: "snark-list", main: "main.ts", assets: { directory: "../dist" }, vars: { AGAIN: "60" } };
  expect(deployConfig(example, "mine", ["example.org", "www.example.org"])).toEqual({
    name: "mine", main: "worker.js", assets: { directory: "./dist" }, vars: { AGAIN: "60" },
    routes: [{ pattern: "example.org", custom_domain: true }, { pattern: "www.example.org", custom_domain: true }],
  });
  expect(deployConfig(example)).toEqual({ ...example, main: "worker.js", assets: { directory: "./dist" } });
  expect(() => deployConfig(example, "Mine!")).toThrow("a Worker's name");
  expect(() => deployConfig(example, "mine", ["https://example.org/"])).toThrow("a domain is a host name alone");

  const scratch = mkdtempSync(join(tmpdir(), "snark-deploy-"));
  try {
    const dist = join(scratch, "dist"), folder = join(scratch, "repo");
    mkdirSync(join(dist, "host"), { recursive: true });
    writeFileSync(join(dist, "index.html"), "<!doctype html>the site");
    mkdirSync(join(folder, ".git"), { recursive: true });
    writeFileSync(join(folder, ".git/HEAD"), "ref: refs/heads/main");
    expect(await writeDeploy(folder, dist, "mine", ["example.org"])).toContain("for the Worker mine at example.org");
    const config = Bun.JSONC.parse(readFileSync(join(folder, "wrangler.jsonc"), "utf8")) as Record<string, unknown>;
    // The config is the example's but for where its files are, its name and its domain.
    expect(config).toMatchObject({ name: "mine", main: "worker.js", assets: { directory: "./dist" }, routes: [{ pattern: "example.org", custom_domain: true }], compatibility_flags: ["global_fetch_strictly_public"] });
    expect(config.durable_objects).toEqual({ bindings: [{ name: "LIST", class_name: "ListObject" }] });
    expect([readFileSync(join(folder, "dist/index.html"), "utf8"), readFileSync(join(folder, "worker.js"), "utf8").includes("ListObject"), readFileSync(join(folder, ".gitignore"), "utf8").includes(".dev.vars")]).toEqual(["<!doctype html>the site", true, true]);
    // A second writing replaces what the first wrote and keeps the repository; a folder of anything else is refused.
    writeFileSync(join(dist, "index.html"), "<!doctype html>the site, later");
    writeFileSync(join(folder, "dist/gone.html"), "from before");
    await writeDeploy(folder, dist);
    expect([readFileSync(join(folder, "dist/index.html"), "utf8"), existsSync(join(folder, "dist/gone.html")), existsSync(join(folder, ".git/HEAD"))]).toEqual(["<!doctype html>the site, later", false, true]);
    writeFileSync(join(scratch, "notes.txt"), "kept");
    await expect(writeDeploy(scratch, dist)).rejects.toThrow("holds other files");
    expect(existsSync(join(scratch, "notes.txt"))).toBe(true);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
