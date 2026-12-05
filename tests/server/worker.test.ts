// The server list on a Cloudflare Worker (site/worker): the Worker's own fetch, over a store shaped like a Durable
// Object's, with the keeper's verbs behind a key and the keeper's command sent to a list by its address.

import { afterAll, expect, setSystemTime, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
    if (spent) throw Error(SPENT);
    const before = total(),
      rows = db.query(query).all(...bindings) as Record<string, unknown>[],
      rowsWritten = 2 * (total() - before);
    written += rowsWritten;
    return { toArray: () => rows, rowsWritten };
  };
  let object: ListObject | undefined,
    time = Date.now(),
    written = 0,
    spent = false,
    down = false;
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
          if (down) throw Error(DOWN);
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
    /** The object sleeps: its memory is gone, and its store is not. */
    sleep: () => void (object = undefined),
    /** The store's day is spent, and it refuses every statement from here on. */
    spend: () => void (spent = true),
    /** The object cannot be reached from here on. */
    fall: () => void (down = true),
    /** A request as it comes, with whatever method, headers and body. */
    raw: (method: string, path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://list.example${path}`, { method, ...init }), env),
    announce: (address: string, headers?: Record<string, string>) => ask("POST", "/directory", { action: "announce", address }, headers),
    /** A keeper's verb sent with `key`, or with no key at all. */
    keeper: (key: string | null, action: string, address?: string) => ask("POST", "/directory", { action, address }, key === null ? {} : { authorization: `Bearer ${key}` }),
  };
}

/** What a store and an object say of themselves when they fail: words no requester should be shown. */
const SPENT = "Exceeded allowed rows read in Durable Objects free tier: the store's own words",
  DOWN = "Durable Object is overloaded: the object's own words";
/** Each address a list read a world at, in order. */
const read: string[] = [];

/** While `run` goes, each world of `said` answers at its address as a list reads it, and no other https address answers. */
async function withWorlds<T>(said: Record<string, object>, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://")) return real(input, init);
    read.push(url);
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

const RESTING = [503, { error: "The list is resting. Try again later." }];
const NOT_KEEPER = [403, { error: "Not the keeper's key." }];

test("an IPv6 requester is the /64 Cloudflare says it connected from", async () => {
  const { announce } = cloud();
  await withWorlds({ [miami]: reef }, async () => {
    const statuses = async (from: (i: number) => string) => {
      const got = new Set<number>();
      for (let i = 0; i < 31; i++) got.add((await announce(miami, { "cf-connecting-ip": from(i) })).status);
      return [...got];
    };
    expect((await announce(miami, { "cf-connecting-ip": "2001:db8:9::1" })).status).toBe(200);
    // Thirty-one /64s may each announce. Thirty-one addresses of one /64 are one requester, turned away at its 31st.
    expect([await statuses((i) => `2001:db8:1:${i.toString(16)}::1`), await statuses((i) => `2001:db8:2:2::${i.toString(16)}`)]).toEqual([[202], [202, 429]]);
  });
});

test("an object that slept reads a listed world no sooner, and writes no row for it", async () => {
  const { announce, sleep, written } = cloud();
  await withWorlds({ [miami]: reef }, async () => {
    expect((await announce(miami)).status).toBe(200);
    const before = [read.length, written()];
    // Five more inside its 30 s, the object asleep before each.
    for (let i = 0; i < 5; i++) {
      sleep();
      expect(await said(announce(miami))).toEqual([202, { ok: true, again: 60 }]);
    }
    expect([read.length, written()]).toEqual(before);
  });
});

test("while one GET asks the list, the rest are answered with what was kept", async () => {
  const { announce, ask, pass, woken } = cloud();
  await withWorlds({ [miami]: reef }, async () => {
    expect(await said(ask("GET", "/directory"))).toEqual([200, []]);
    expect((await announce(miami)).status).toBe(200);
    pass(15_000);
    woken.length = 0;
    // Fifty at once as the 15 s end: one asks the list and has its new answer, and the others have the last.
    const crowd = await Promise.all(Array.from({ length: 50 }, (_, i) => ask("GET", `/directory?${i}`)));
    const shown = await Promise.all(crowd.map(async (res) => `${res.status} ${((await res.json()) as unknown[]).length}`));
    expect([woken, shown.filter((s) => s === "200 1").length, shown.filter((s) => s === "200 0").length]).toEqual([["GET /directory"], 1, 49]);
    expect([await said(ask("GET", "/directory")), woken.length]).toMatchObject([[200, [{ address: miami }]], 1]);
  });
});

test("when the store refuses or the object falls, a GET has the last answer or a 503", async () => {
  for (const fail of ["spend", "fall"] as const) {
    const made = cloud({ OPERATOR_KEY: KEY }),
      { announce, ask, keeper, pass, woken } = made;
    await withWorlds({ [miami]: reef }, async () => {
      expect((await announce(miami)).status).toBe(200);
      expect(await said(ask("GET", "/directory"))).toMatchObject([200, [{ address: miami }]]);
      made[fail]();
      pass(15_000);
      woken.length = 0;
      // The last answer goes on, and the list is asked once in the 15 s, not at each GET.
      for (let i = 0; i < 3; i++) expect(await said(ask("GET", "/directory"))).toMatchObject([200, [{ address: miami }]]);
      // A path with no answer kept has a 503 in plain words, and it too is not asked for again at once.
      for (let i = 0; i < 2; i++) {
        const res = await ask("GET", "/worlds.json");
        expect([await said(res), res.headers.get("cache-control")]).toEqual([RESTING, "no-store"]);
      }
      expect(woken).toEqual(["GET /directory", "GET /worlds.json"]);
      // An announcement and a keeper's verb are told the same, and a fault of the request is still the request's.
      expect([await said(announce("https://new.example.org/")), await said(keeper(KEY, "worlds")), await said(keeper(KEY, "hide", miami))]).toEqual([RESTING, RESTING, RESTING]);
      expect((await announce("https://10.0.0.5/")).status).toBe(400);
    });
  }
});

test("the Worker answers what needs no list, and the object is not woken", async () => {
  const { announce, ask, keeper, raw, woken } = cloud({ OPERATOR_KEY: KEY });
  const json = { "content-type": "application/json" };
  const sends: [name: string, send: () => Promise<Response>, status: number][] = [
    ["a preflight", () => raw("OPTIONS", "/directory"), 200],
    ["HEAD", () => raw("HEAD", "/directory"), 405],
    ["DELETE", () => raw("DELETE", "/worlds.json"), 405],
    ["PUT", () => raw("PUT", "/directory", { headers: json, body: "{}" }), 405],
    ["a POST to the worlds online", () => ask("POST", "/worlds.json", { action: "announce", address: miami }), 405],
    ["a POST with no body", () => raw("POST", "/directory"), 400],
    ["a POST of text", () => raw("POST", "/directory", { headers: { "content-type": "text/plain" }, body: JSON.stringify({ action: "announce", address: miami }) }), 400],
    ["a POST of 4,097 bytes", () => raw("POST", "/directory", { headers: json, body: JSON.stringify({ action: "announce", address: miami }).padEnd(4097) }), 400],
    ["a POST of 1 MB", () => ask("POST", "/directory", { action: "announce", address: miami, pad: "x".repeat(1 << 20) }), 400],
    ["a POST that says it is 1 MB", () => raw("POST", "/directory", { headers: { ...json, "content-length": "1048576" }, body: "{}" }), 400],
    ["a POST that is not JSON", () => raw("POST", "/directory", { headers: json, body: "{" }), 400],
    ["a POST of a list", () => ask("POST", "/directory", ["announce"]), 400],
    ["a POST with no action", () => ask("POST", "/directory", { address: miami }), 400],
    ["a POST whose action is no string", () => ask("POST", "/directory", { action: 7, address: miami }), 400],
    ["an unknown action", () => ask("POST", "/directory", { action: "update", address: miami }), 400],
    ["an address no list takes", () => announce("https://10.0.0.5/"), 400],
    ["a verb with no key", () => keeper(null, "hide", miami), 403],
    ["a verb with a wrong key", () => keeper(KEY + "9", "worlds"), 403],
  ];
  for (const [name, send, status] of sends) expect([name, (await send()).status, woken]).toEqual([name, status, []]);
  // A POST the list must see reaches it as it was sent: the announcement is read back and listed, and the verb is done.
  await withWorlds({ [miami]: reef }, async () => {
    expect([await said(raw("POST", "/directory", { headers: json, body: JSON.stringify({ action: "announce", address: miami }).padEnd(4096) })), await said(keeper(KEY, "feature", miami))]).toEqual([
      [200, { ok: true, listed: true, again: 60 }],
      [200, { done: true }],
    ]);
  });
  expect(woken).toEqual(["POST /directory", "POST /directory"]);
});

test("only a GET's answer is open to a page of another site", async () => {
  const { ask, raw } = cloud();
  const from = { origin: "https://any-site.example" };
  const open = (res: Response) => ["origin", "methods", "headers"].map((name) => res.headers.get(`access-control-allow-${name}`));
  // The preflight a page's JSON POST needs is not granted: GET alone, and no content type.
  const pre = await raw("OPTIONS", "/directory", { headers: { ...from, "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
  expect([pre.status, open(pre)]).toEqual([200, ["*", "GET", null]]);
  await withWorlds({ [miami]: reef }, async () => {
    // Neither the list's answer to an announcement nor the Worker's own refusal says a page may read it.
    for (const [body, status] of [[{ action: "announce", address: miami }, 200], [{ action: "announce", address: "https://10.0.0.5/" }, 400], [{ action: "update" }, 400]] as const) {
      const res = await ask("POST", "/directory", body, from);
      expect([res.status, open(res)]).toEqual([status, [null, null, null]]);
    }
    for (const path of ["/directory", "/worlds.json"]) {
      const res = await ask("GET", path, undefined, from);
      expect([res.status, open(res)[0]]).toEqual([200, "*"]);
    }
  });
});

test("the Worker lists a world only where the world asked to be", async () => {
  const { announce, ask } = cloud();
  const { lists: _, ...unnamed } = reef;
  await withWorlds({ [miami]: { ...reef, lists: ["lists.example.net"] }, [tampa]: unnamed }, async () => {
    expect(await said(announce(miami))).toEqual([422, { error: "This list is list.example, and the world at https://play.example.org/miami/ does not ask to be listed there." }]);
    expect([(await announce(tampa)).status, await said(ask("GET", "/directory"))]).toEqual([422, [200, []]]);
  });
});

test("the keeper bans a host through the Worker, and the ban outlasts its sleep", async () => {
  const { announce, keeper, sleep } = cloud({ OPERATOR_KEY: KEY });
  const evil = (n: number) => `https://w${n}.evil.example/`,
    banned = [403, { error: "The keeper of this list has banned evil.example." }];
  await withWorlds({ [miami]: reef, [evil(1)]: reef, [evil(2)]: reef, [evil(3)]: reef }, async () => {
    for (const address of [miami, evil(1)]) expect((await announce(address)).status).toBe(200);
    expect([await said(keeper(KEY + "9", "ban", "evil.example")), await said(keeper(KEY, "ban", "example")), await said(keeper(KEY, "ban", "evil.example"))]).toEqual([NOT_KEEPER, [200, { done: false }], [200, { done: true }]]);
    // The keeper's listing has the ban and no world of the host.
    expect(await said(keeper(KEY, "worlds"))).toMatchObject([200, { worlds: [{ address: miami }], bans: ["evil.example"] }]);
    const reads = read.length;
    expect(await said(announce(evil(2)))).toEqual(banned);
    sleep();
    expect([await said(announce(evil(3))), read.length]).toEqual([banned, reads]);
    expect([await said(keeper(KEY, "unban", "evil.example")), await said(keeper(KEY, "unban", "evil.example")), (await announce(evil(3))).status]).toEqual([[200, { done: true }], [200, { done: false }], 200]);
  });
});

test("the keeper's command bans by a list's address and prints no far words raw", async () => {
  const { env, worker } = cloud({ OPERATOR_KEY: KEY });
  // A list that answers its keeper with what a terminal obeys: CSI and OSC in one character each, and a turned line.
  const hostile = { worlds: [{ address: "https://a.example.org/\u001b[2J", name: "\u009b2J\u009b31mowned\u009d0;title\u009c", map: "‮online", players: 1, max: 2, online: true }, 7, null], bans: ["\u009b31mevil.example", { toString: 1 }] };
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => (new URL(request.url).pathname === "/hostile" ? Response.json(hostile) : worker.fetch(request, env)) });
  stops.push(() => void server.stop(true));
  const command = async (list: string, ...words: string[]) => {
    const run = Bun.spawn([process.execPath, "server/directory.ts", `http://127.0.0.1:${server.port}/${list}`, ...words], { cwd: ROOT, env: { ...process.env, SNARK_LIST_KEY: KEY }, stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
    return [await run.exited, (out + err).trim()];
  };
  expect(await command("directory", "ban", "evil.example")).toEqual([0, "ban: evil.example"]);
  expect(await command("directory")).toEqual([0, "No worlds.\nbanned  evil.example"]);
  expect(await command("directory", "unban", "other.example")).toEqual([0, "no ban of other.example"]);
  const [code, printed] = await command("hostile");
  expect([code, printed, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f‮]/.test(String(printed))]).toEqual([0, 'online  https://a.example.org/[2J  "2J31mowned0;title"  "online"  1/2\naway      ""  ""  NaN/NaN\naway      ""  ""  NaN/NaN\nbanned  31mevil.example\nbanned', false]);
  // The same by askList: rows as they came, bans as plain words, and a list that sends no rows has none.
  expect((await askList(`http://127.0.0.1:${server.port}/hostile`, KEY, "worlds")).bans).toEqual(["31mevil.example", ""]);
});

test("a deploy folder keeps its keeper's files, through a writing that fails too", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "snark-deploy-"));
  const bad = join(scratch, "bad/wiki/z.html");
  try {
    const dist = join(scratch, "dist"), folder = join(scratch, "repo"), fresh = join(scratch, "fresh");
    mkdirSync(dist);
    writeFileSync(join(dist, "index.html"), "<!doctype html>the site");
    await writeDeploy(folder, dist, "mine");
    // What wrangler, a repository and its keeper leave beside the files of a deploy.
    const theirs: Record<string, string> = { ".dev.vars": "OPERATOR_KEY=the-keepers-key", ".wrangler/state/list.sqlite": "a local list", ".github/workflows/deploy.yml": "on: push", "README.md": "how this deploys", "package.json": "{}" };
    for (const [file, text] of Object.entries(theirs)) {
      mkdirSync(dirname(join(folder, file)), { recursive: true });
      writeFileSync(join(folder, file), text);
    }
    writeFileSync(join(folder, ".gitignore"), "my-own-line\n.wrangler/\n");
    writeFileSync(join(folder, "dist/gone.html"), "from before");
    await writeDeploy(folder, dist, "mine");
    expect(Object.keys(theirs).map((file) => readFileSync(join(folder, file), "utf8"))).toEqual(Object.values(theirs));
    expect([readFileSync(join(folder, ".gitignore"), "utf8"), existsSync(join(folder, "dist/gone.html")), readFileSync(join(folder, "dist/index.html"), "utf8")]).toEqual(["my-own-line\n.wrangler/\n.dev.vars*\nnode_modules/\n", false, "<!doctype html>the site"]);
    // The folder's own copy of the site is no place to copy the site from.
    await expect(writeDeploy(folder, join(folder, "dist"))).rejects.toThrow("the folder's own copy");
    expect(readFileSync(join(folder, "dist/index.html"), "utf8")).toBe("<!doctype html>the site");
    // A site with a file that cannot be read stops the copy part way. The config was written first, so the next writing is taken.
    mkdirSync(dirname(bad), { recursive: true });
    writeFileSync(join(scratch, "bad/a.html"), "a");
    writeFileSync(bad, "z");
    chmodSync(bad, 0o000);
    await expect(writeDeploy(fresh, join(scratch, "bad"))).rejects.toThrow();
    expect(readFileSync(join(fresh, "wrangler.jsonc"), "utf8")).toStartWith("// Written by bun run site");
    await writeDeploy(fresh, dist);
    expect(readFileSync(join(fresh, "dist/index.html"), "utf8")).toBe("<!doctype html>the site");
  } finally {
    if (existsSync(bad)) chmodSync(bad, 0o644);
    rmSync(scratch, { recursive: true, force: true });
  }
});
