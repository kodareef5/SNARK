// The server list on a Cloudflare Worker (site/worker): the Worker's own fetch, over a store shaped like a Durable
// Object's, with the keeper's verbs behind a key and the keeper's command sent to a list by its address.

import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { askList } from "../../server/directory.ts";
import { BATCH, FREE, paceOf } from "../../shared/cascade.ts";
import { AGAIN_HEADER } from "../../shared/listing.ts";
import { deployConfig, writeDeploy } from "../../tools/site.ts";
import { keeperKey } from "../../site/worker/main.ts";
import { cloud as fresh, listDay, read, withWorlds } from "../fixtures/list-cloud.ts";

const ROOT = resolve(import.meta.dir, "../..");
const KEY = "a-key-only-the-keeper-has-0123456789";
// A world names the lists it asks to be in: the Worker's as the tests reach it, by name and on this machine.
const reef = { name: "Reef", map: "Miami", mapId: "core:miami", version: "0.0.19", players: 2, max: 10, listed: true, lists: ["list.example", "127.0.0.1"] };
const miami = "https://play.example.org/miami/",
  tampa = "https://play.example.org/tampa/";
const VERBS = ["hide", "show", "remove", "feature", "unfeature"];
const HOUR = 3_600_000;
/** Noon of a day by UTC: a list on a small allowance is on pace there whatever the hour the tests run at. */
const NOON = Date.UTC(2026, 11, 6, 12);

const stops: (() => void)[] = [];
afterAll(() => {
  for (const stop of stops) stop();
});

/** Cloudflare as the tests have it (tests/fixtures/list-cloud.ts), closed when they end. */
function cloud(...args: Parameters<typeof fresh>) {
  const made = fresh(...args);
  stops.push(made.close);
  return made;
}

const said = async (res: Response | Promise<Response>) => [(await res).status, await (await res).json()];
type Row = { address: string; hidden: boolean; featured: boolean };

test("a world that announces to the Worker is read at its address and listed", async () => {
  const { ask, announce, names, pass } = cloud();
  await withWorlds({ [miami]: reef }, async () => {
    expect(await said(ask("GET", "/directory"))).toEqual([200, []]);
    expect([(await announce("https://nothing.example.org/")).status, (await announce("https://10.0.0.5/")).status]).toEqual([422, 400]);
    expect(await said(announce("https://play.example.org/miami"))).toEqual([200, { ok: true, listed: true, again: 900 }]);
    await pass(60_000);
    expect(await said(ask("GET", "/directory"))).toMatchObject([200, [{ address: miami, name: "Reef", version: "0.0.19", online: true, featured: false }]]);
    expect(await said(ask("GET", "/worlds.json"))).toEqual([200, [{ name: "Reef", map: "Miami", mapId: "core:miami", address: miami, players: 2, max: 10 }]]);
  });
  // Any other path is a file of the site that Cloudflare did not find. Every request went to the object of one name.
  expect([(await ask("GET", "/")).status, (await ask("POST", "/directory/more", {})).status, [...names]]).toEqual([404, 404, ["list"]]);
});

test("the Worker's BUDGET sets the list's pace: a plan's name, figures, or the free plan's", async () => {
  await withWorlds({ [miami]: reef }, async () => {
    /** What a list of one world on `BUDGET` tells that world and a reader to wait, in seconds. */
    const paced = async (BUDGET?: string) => {
      const { announce, ask } = cloud(BUDGET === undefined ? {} : { BUDGET }, NOON);
      const { again } = (await (await announce(miami)).json()) as { again: number };
      return [again, Number((await ask("GET", "/directory")).headers.get(AGAIN_HEADER))];
    };
    expect([await paced(), await paced("free"), await paced("paid"), await paced("soon")]).toEqual([[900, 60], [900, 60], [900, 60], [900, 60]]);
    // 500 wake-ups a day are 200 batches, and 50 announcements.
    expect(await paced("wakes=500")).toEqual([1728, 432]);
  });
});

test("the keeper's verbs are done for the Worker's key", async () => {
  const { announce, ask, keeper, pass } = cloud({ OPERATOR_KEY: KEY });
  const shown = async () => ((await (await keeper(KEY, "worlds")).json()) as { worlds: Row[] }).worlds.map((w) => [w.address, w.hidden, w.featured]);
  await withWorlds({ [miami]: reef, [tampa]: { ...reef, name: "Bay" } }, async () => {
    for (const address of [miami, tampa]) expect((await announce(address)).status).toBe(200);
    expect(await said(keeper(KEY, "hide", miami))).toEqual([200, { done: true }]);
    expect(await shown()).toEqual([[miami, true, false], [tampa, false, false]]);
    expect(((await (await ask("GET", "/directory")).json()) as Row[]).map((w) => w.address)).toEqual([tampa]);
    expect(await said(keeper(KEY, "show", miami))).toEqual([200, { done: true }]);
    expect(await said(keeper(KEY, "feature", tampa))).toEqual([200, { done: true }]);
    expect(await shown()).toEqual([[miami, false, false], [tampa, false, true]]);
    // A minute on the Worker asks the list again, and the batch due by then has kept the keeper's marks.
    await pass(60_000);
    expect(((await (await ask("GET", "/directory")).json()) as Row[]).map((w) => [w.address, w.featured])).toEqual([[tampa, true], [miami, false]]);
    expect(await said(keeper(KEY, "unfeature", tampa))).toEqual([200, { done: true }]);
    expect(await said(keeper(KEY, "remove", tampa))).toEqual([200, { done: true }]);
    expect(await shown()).toEqual([[miami, false, false]]);
    // A world the list never heard of is not done, and a verb needs its address.
    expect(await said(keeper(KEY, "hide", tampa))).toEqual([200, { done: false }]);
    expect((await keeper(KEY, "hide")).status).toBe(400);
  });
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

test("a GET is answered from what the list last said for as long as it said, and a POST always goes to the list", async () => {
  const { announce, ask, pass, woken } = cloud();
  await withWorlds({ [miami]: reef }, async () => {
    const first = await ask("GET", "/directory");
    const told = (res: Response) => ["cache-control", AGAIN_HEADER, "access-control-allow-origin", "access-control-expose-headers"].map((name) => res.headers.get(name));
    // A small list says a minute, and says a page of any site may read that it did.
    expect([await first.json(), told(first)]).toEqual([[], ["public, max-age=60", "60", "*", AGAIN_HEADER]]);
    expect((await announce(miami)).status).toBe(200);
    // Within the minute the list is not asked, whatever follows the path, so a visitor sees what it said before, and may keep it for what is left.
    await pass(59_999);
    const kept = await ask("GET", "/directory?now=1");
    expect([await kept.json(), told(kept)]).toEqual([[], ["public, max-age=1", "60", "*", AGAIN_HEADER]]);
    expect(woken).toEqual(["GET /directory", "POST /directory"]);
    await pass(1);
    expect(await said(ask("GET", "/directory"))).toMatchObject([200, [{ address: miami }]]);
    // /worlds.json is kept by itself.
    for (let i = 0; i < 2; i++) expect(await said(ask("GET", "/worlds.json"))).toMatchObject([200, [{ address: miami }]]);
    expect(woken.slice(2)).toEqual(["alarm", "GET /directory", "GET /worlds.json"]);
    // Two POSTs alike are two requests to the list, and neither answer may be kept by a browser.
    const again = [await announce(miami), await announce(miami)];
    expect(again.map((res) => [res.status, res.headers.get("cache-control")])).toEqual([[202, "no-store"], [202, "no-store"]]);
    expect(woken.slice(5)).toEqual(["POST /directory", "POST /directory"]);
  });
  // A list short of its day says longer, and the Worker keeps its answer that long: here 432 s.
  const slow = cloud({ BUDGET: "wakes=500" }, NOON);
  await withWorlds({ [miami]: reef }, async () => {
    expect([(await slow.announce(miami)).status, (await slow.ask("GET", "/directory")).headers.get("cache-control")]).toEqual([200, "public, max-age=432"]);
    const gets = () => slow.woken.filter((why) => why === "GET /directory").length;
    await slow.pass(431_999);
    expect([(await slow.ask("GET", "/directory")).headers.get("cache-control"), gets()]).toEqual(["public, max-age=1", 1]);
    await slow.pass(1);
    expect([(await slow.ask("GET", "/directory")).headers.get("cache-control"), gets()]).toEqual(["public, max-age=432", 2]);
  });
});

test("a new world writes its place and its page, a batch its page and its alarm, and a GET no row", async () => {
  // The start of an hour and a minute, so the hours of the story are the clock's.
  const start = Math.floor(NOON / HOUR) * HOUR + 60_000;
  const { announce, ask, db, keeper, pass, written, woken, alarm } = cloud({ OPERATOR_KEY: KEY }, start);
  // The store as an object from before the list kept its worlds in pages left it: those tables, with no world in them.
  db.exec("CREATE TABLE listings (address TEXT PRIMARY KEY, name TEXT)");
  db.exec("CREATE TABLE listed (address TEXT PRIMARY KEY, name TEXT)");
  const world = { ...reef };
  /** What the list says of its one world once the Worker asks it again, and the rows that asking wrote. */
  const shown = async () => {
    const before = written(),
      [w] = (await (await ask("GET", "/directory")).json()) as { since: number; peaks: number[] }[];
    return [w!.since, w!.peaks, written() - before];
  };
  /** The world says it has `players`, and `ms` go by: the batches that ran, and the rows they wrote. */
  const batches = async (players: number, ms: number) => {
    world.players = players;
    const before = [woken.length, written()];
    await pass(ms);
    return [woken.length - before[0]!, written() - before[1]!];
  };
  await withWorlds({ [miami]: world }, async () => {
    const before = written();
    // Two rows, and the alarm for its first batch. The fake store counts a row twice, for its place in an index.
    expect([(await announce(miami)).status, written() - before, alarm()]).toEqual([200, 5, start + 60_000]);
    // Announced again, it is no row. A batch is its page's row and the next alarm, each minute.
    expect([(await announce(miami)).status, written() - before, await batches(5, 60_000), alarm()]).toEqual([202, 5, [1, 3], start + 120_000]);
    expect(await shown()).toEqual([start, [5], 0]);
    // The rest of the hour and two more: every batch reads the world, and its page has the most of each hour.
    expect([await batches(5, HOUR - 120_000), await batches(1, HOUR), await batches(7, HOUR), await shown()]).toEqual([[58, 174], [60, 180], [60, 180], [start, [5, 5, 7, 7], 0]]);
    // The keeper's listing has both facts, and the list's own count of its day.
    expect(await said(keeper(KEY, "worlds"))).toMatchObject([200, { worlds: [{ address: miami, since: start, peaks: [5, 5, 7, 7] }], bans: [], day: { worlds: 1, pages: 1, batches: 179, reads: 180 } }]);
  });
  expect(db.query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()).toEqual([{ name: "pages" }, { name: "places" }]);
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
  const made = cloud({ OPERATOR_KEY: KEY });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => made.fetch(request) });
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
  // What the list's day has spent, and its pace.
  expect(String((await command(KEY, "day"))[1]).split("\n").map((line) => line.slice(0, 36))).toEqual(["today   1 worlds in 1 pages: 0 batch", "pace    every world in 60 s, batches"]);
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
  const example = { name: "snark-list", main: "main.ts", assets: { directory: "../dist" }, vars: { BUDGET: "free" } };
  expect(deployConfig(example, "mine", ["example.org", "www.example.org"])).toEqual({
    name: "mine", main: "worker.js", assets: { directory: "./dist" }, vars: { BUDGET: "free" },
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
      expect(await said(announce(miami))).toEqual([202, { ok: true, again: 900 }]);
    }
    expect([read.length, written()]).toEqual(before);
  });
});

test("while one GET asks the list, the rest are answered with what was kept", async () => {
  const { announce, ask, pass, woken } = cloud();
  await withWorlds({ [miami]: reef }, async () => {
    expect(await said(ask("GET", "/directory"))).toEqual([200, []]);
    expect((await announce(miami)).status).toBe(200);
    await pass(60_000);
    woken.length = 0;
    // Fifty at once as the minute ends: one asks the list and has its new answer, and the others have the last.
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
      await pass(60_000);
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
      [200, { ok: true, listed: true, again: 900 }],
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
  const made = cloud({ OPERATOR_KEY: KEY });
  // A list that answers its keeper with what a terminal obeys: CSI and OSC in one character each, and a turned line.
  const hostile = { worlds: [{ address: "https://a.example.org/\u001b[2J", name: "\u009b2J\u009b31mowned\u009d0;title\u009c", map: "‮online", players: 1, max: 2, online: true }, 7, null], bans: ["\u009b31mevil.example", { toString: 1 }] };
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => (new URL(request.url).pathname === "/hostile" ? Response.json(hostile) : made.fetch(request)) });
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

/** A hundred worlds, sixteen to a host name, and the requester each announces from. */
const hundred = (i: number) => `https://h${i >> 4}.example.org/w${i % 16}/`;
const from = (i: number) => ({ "cf-connecting-ip": `198.51.100.${i}` });

test("the list's alarm reads the page longest unread and sets the next, asleep between or not", async () => {
  const c = cloud({}, NOON);
  const worlds = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [hundred(i), { ...reef, name: `World ${i}` }]));
  await withWorlds(worlds, async () => {
    // A list with no world sets no alarm. Its first world sets one, a minute on.
    expect([(await c.ask("GET", "/directory")).status, c.alarm()]).toEqual([200, null]);
    for (let i = 0; i < 100; i++) expect((await c.announce(hundred(i), from(i))).status).toBe(200);
    expect([c.alarm(), c.alarms()]).toEqual([NOON + 60_000, 1]);
    /** The alarm goes off: the first and last world it read and how many, and the seconds from noon it set the next for. */
    const batch = async (asleep = false) => {
      if (asleep) c.sleep();
      read.length = 0;
      await c.pass(c.alarm()! - c.now());
      const got = read.map((url) => Object.keys(worlds).indexOf(url.slice(0, -"entry-world.json".length))).sort((a, b) => a - b);
      return [got[0], got.at(-1), got.length, (c.alarm()! - NOON) / 1000];
    };
    // A hundred worlds are three pages, each read once a minute: a batch each twenty seconds, the page longest unread first.
    expect([await batch(), await batch(), await batch(), await batch()]).toEqual([[0, 44, 45, 80], [45, 89, 45, 100], [90, 99, 10, 120], [0, 44, 45, 140]]);
    // An object that slept wakes for its alarm, and goes on where the store says it was.
    expect([await batch(true), await batch(true)]).toEqual([[45, 89, 45, 160], [90, 99, 10, 180]]);
    expect([c.woken.filter((why) => why === "alarm").length, c.lost()]).toEqual([6, 0]);
    const rows = (await (await c.ask("GET", "/directory")).json()) as { online: boolean; seen: number }[];
    expect([rows.length, rows.every((w) => w.online), Math.min(...rows.map((w) => w.seen)) - NOON]).toEqual([100, true, 120_000]);
  });
});

test("a store that takes no row leaves GETs answered, and the cascade goes on once it does", async () => {
  const c = cloud({}, NOON);
  await withWorlds({ [miami]: reef, [tampa]: { ...reef, name: "Bay" }, "https://new.example.org/": reef }, async () => {
    for (const address of [miami, tampa]) expect((await c.announce(address)).status).toBe(200);
    expect(await said(c.ask("GET", "/directory"))).toMatchObject([200, [{ address: tampa }, { address: miami }]]);
    // Its day's rows are written. The batch reads its worlds and can write neither them nor the alarm for after its rest.
    c.fill();
    await c.pass(60_000);
    expect([read.slice(-2).length, c.lost(), c.alarm()]).toEqual([2, 1, null]);
    // The list answers a GET with what it has, and a listed world as ever. A new world cannot be taken.
    const res = await c.ask("GET", "/directory");
    expect([res.status, ((await res.json()) as object[]).length, res.headers.get(AGAIN_HEADER)]).toEqual([200, 2, "60"]);
    expect([await said(c.announce(miami)), await said(c.announce("https://new.example.org/"))]).toEqual([[202, { ok: true, again: 900 }], RESTING]);
    // The store takes rows again. The next request finds no alarm and sets one, for five minutes after the batch that failed.
    c.fill(false);
    expect([(await c.announce(miami)).status, c.alarm()]).toEqual([202, NOON + 360_000]);
    await c.pass(300_000);
    expect([c.alarm(), await said(c.ask("GET", "/directory"))]).toMatchObject([NOON + 420_000, [200, [{ address: tampa, online: true, seen: NOON + 360_000 }, { address: miami, online: true, seen: NOON + 360_000 }]]]);
  });
});

test("the Worker tells the list of requests it answered itself, and a day short of them slows all", async () => {
  // A thousand requests a day, at noon.
  const c = cloud({ BUDGET: "requests=1000", OPERATOR_KEY: KEY }, NOON);
  const day = async () => ((await (await c.keeper(KEY, "worlds")).json()) as { day: { asked: number; slow: number } }).day;
  await withWorlds({ [miami]: reef }, async () => {
    expect([(await c.announce(miami)).status, (await c.ask("GET", "/directory")).headers.get(AGAIN_HEADER)]).toEqual([200, "60"]);
    // 747 more inside the minute are answered by the Worker. The next to reach the list tells it of them: 750 by noon is twice the pace.
    for (let i = 0; i < 747; i++) await c.ask("GET", "/directory");
    const worlds = await c.ask("GET", "/worlds.json");
    expect([[...c.woken], worlds.headers.get(AGAIN_HEADER), worlds.headers.get("cache-control"), (await day()).asked]).toEqual([["POST /directory", "GET /directory", "GET /worlds.json"], "120", "public, max-age=120", 751]);
    // A listed world is told to wait twice as long too: its share of a thousand requests is 864 s between two.
    await c.pass(31_000);
    expect(await said(c.announce(miami))).toEqual([202, { ok: true, again: 1741 }]);
    // The rest of the day's requests are spent. Readers are told a quarter of an hour, which the Worker keeps the answer for, and worlds six hours.
    for (let i = 0; i < 300; i++) await c.ask("GET", "/worlds.json");
    await c.pass(29_000);
    const spent = await c.ask("GET", "/directory");
    expect([spent.status, ((await spent.json()) as object[]).length, spent.headers.get(AGAIN_HEADER), spent.headers.get("cache-control"), (await day()).slow]).toEqual([200, 1, "900", "public, max-age=900", null]);
    expect(await said(c.announce(miami))).toEqual([202, { ok: true, again: 21_600 }]);
    // No batch runs until the next day, which starts a new count.
    await c.pass(120_000);
    expect(c.alarm()).toBe(NOON + 12 * HOUR);
    const alarms = c.woken.filter((why) => why === "alarm").length;
    // At midnight, and a minute after it.
    await c.pass(12 * HOUR - 180_000 + 90_000);
    expect([c.woken.filter((why) => why === "alarm").length - alarms, (await c.ask("GET", "/directory")).headers.get(AGAIN_HEADER), (await day()).asked]).toEqual([2, "60", 2]);
  });
});

test("2,000 worlds: a batch is three rows written and a GET a row a page read, with no world parsed", async () => {
  const pages = Math.ceil(2000 / BATCH),
    pace = paceOf(2000, FREE);
  const got = await listDay({
    worlds: 2000,
    ms: HOUR / 2,
    look: async (c) => {
      // One batch: the wake-up, its rows, and the reads of worlds the Worker's fifty a request leave room for.
      let before = [c.woken.length, c.written(), c.read(), read.length];
      await c.pass(c.alarm()! - c.now());
      const batch = [c.woken.length, c.written(), c.read(), read.length].map((n, i) => n - before[i]!);
      expect([batch[0], batch[1], batch[2]! <= pages + 3, batch[3]! > 0 && batch[3]! <= BATCH]).toEqual([1, 3, true, true]);
      // A GET the list itself answers, once the Worker's kept one has run out.
      await c.pass(900_000);
      const parse = JSON.parse,
        stringify = JSON.stringify;
      let parsed = 0,
        written = 0;
      before = [c.woken.length, c.written(), c.read()];
      JSON.parse = ((...args: Parameters<typeof JSON.parse>) => (parsed++, parse(...args))) as typeof JSON.parse;
      JSON.stringify = ((...args: Parameters<typeof stringify>) => (written++, stringify(...args))) as typeof JSON.stringify;
      let res: Response;
      try {
        res = await c.ask("GET", "/directory");
      } finally {
        JSON.parse = parse;
        JSON.stringify = stringify;
      }
      const text = await res.text();
      expect([c.woken.length - before[0]!, c.written() - before[1]!, c.read() - before[2]!, parsed, written]).toEqual([1, 0, pages, 0, 0]);
      expect([(JSON.parse(text) as object[]).length, text.length > 800_000, Number(res.headers.get(AGAIN_HEADER)) >= 292]).toEqual([2000, true, true]);
    },
  });
  // Half an hour from midnight: every world listed and online, and none unread for much over a cycle of five minutes.
  expect([got.listed, got.online, Math.round(pace.cycle / 1000), got.longest < 1.3 * pace.cycle]).toEqual([2000, 2000, 292, true]);
  // The worlds came at once, which is rows ahead of the day, so the list went a little slower than its 6.48 s a batch.
  expect([got.alarms > 220 && got.alarms <= 278, got.written <= 4 * 2000 + 3 * got.alarms + 3, got.reads <= 2000 + BATCH * got.alarms, got.day.slow! >= 1 && got.day.slow! < 1.2]).toEqual([true, true, true, true]);
});

test("a list that sleeps between its batches keeps the count of its day in its store", async () => {
  const c = cloud({ OPERATOR_KEY: KEY }, NOON);
  const day = async () => ((await (await c.keeper(KEY, "worlds")).json()) as { day: Record<string, number> }).day;
  await withWorlds({ [miami]: reef }, async () => {
    expect([(await c.announce(miami)).status, (await c.ask("GET", "/directory")).status]).toEqual([200, 200]);
    // A hundred GETs the Worker answers, then one that tells the list of them. Its batch is a minute off, so it writes the count down: one row.
    for (let i = 0; i < 100; i++) await c.ask("GET", "/directory");
    const before = c.written();
    expect([(await c.ask("GET", "/worlds.json")).status, c.written() - before]).toEqual([200, 2]);
    c.sleep();
    expect((await day()).asked).toBe(104);
    // A request or two are not worth a row, and go with its memory: the keeper's own look just now is not in the count.
    c.sleep();
    const was = await day();
    expect(was.asked).toBe(104);
    // Three batches, the list asleep before each: every one counts its wake-up, its page's row and its alarm.
    for (let i = 0; i < 3; i++) {
      c.sleep();
      await c.pass(60_000);
    }
    c.sleep();
    const after = await day();
    expect(["batches", "reads", "wakes", "written", "asked"].map((name) => after[name]! - was[name]!)).toEqual([3, 3, 3, 6, 0]);
  });
});
