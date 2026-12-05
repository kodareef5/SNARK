// A server directory: worlds announce themselves, the directory reads what each says of itself, players search.

import { afterAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ServerDirectory, announcing, listingAddress, openDirectory, plain, privateAddress, readChecked, readWorld, serveDirectory, type Catalog, type ReadWorld } from "../../server/directory.ts";
import { peaksAt, readWorld as readOpen } from "../../shared/directory.ts";
import { discordOf, listing, tagsOf } from "../../shared/listing.ts";
import { listingsOf, mergeListings } from "../../client/core/directories.ts";

const scratch = mkdtempSync(join(tmpdir(), "snark-directory-"));
const stops: (() => void)[] = [];
afterAll(() => {
  for (const stop of stops) stop();
  rmSync(scratch, { recursive: true, force: true });
});

const post = (d: object) =>
  new Request("https://directory.example/directory", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(d) });
const search = async (s: ServerDirectory) => (await (await s.answer(new Request("https://directory.example/directory"), "player")).json()) as Record<string, unknown>[];

/** Worlds as a directory finds them at their addresses, each what its entry-world.json says; the reads it made. */
function worlds(said: Record<string, Record<string, unknown>>) {
  const reads: string[] = [];
  const read: ReadWorld = async (address) => (reads.push(address), said[address] ? listing(said[address]) : null);
  return { read, reads };
}

test("a world that announces is listed with what it says of itself", async () => {
  const file = join(scratch, "directory.sqlite"),
    miami = "https://play.example.org/miami/";
  const { read, reads } = worlds({
    [miami]: { name: "Reef", map: "Miami", mapId: "core:miami", version: "0.0.19", password: true, players: 2, max: 10, pve: true, about: "Tames‮ kept\n safe.", discord: "https://discord.gg/reef", tags: { rates: "3x", region: "eu", slots: 40 } },
  });
  let directory = openDirectory(file, read);
  try {
    // A search finds nothing and makes no file; nor does an announcement it refuses.
    expect(await search(directory)).toEqual([]);
    for (const address of ["http://play.example.org/", "https://play.example.org:8787/", "https://10.0.0.5/", "https://localhost/"])
      expect((await directory.answer(post({ action: "announce", address }), "host")).status).toBe(400);
    expect((await directory.answer(post({ action: "update", address: miami, name: "Stolen" }), "host")).status).toBe(400);
    expect((await directory.answer(post({ action: "announce", address: miami, more: "x".repeat(4096) }), "host")).status).toBe(400);
    // Nor does an address where no world asks to be listed. Asked again soon after, it is told the same and not read again.
    const nowhere = "https://nothing.example.org/";
    for (let i = 0; i < 2; i++) expect((await directory.answer(post({ action: "announce", address: nowhere }), "host")).status).toBe(422);
    expect([existsSync(file), reads]).toEqual([false, [nowhere]]);
    // Only the address is taken from the announcement: the name, map and count are the world's.
    const res = await directory.answer(post({ action: "announce", address: "https://play.example.org/miami", name: "Not this", players: 99 }), "host");
    expect([res.status, await res.json()]).toEqual([200, { ok: true, listed: true, again: 60 }]);
    expect(await search(directory)).toEqual([
      {
        address: miami,
        name: "Reef",
        map: "Miami",
        mapId: "core:miami",
        version: "0.0.19",
        password: true,
        players: 2,
        max: 10,
        pve: true,
        about: "Tames kept safe.",
        discord: "https://discord.gg/reef",
        tags: { rates: "3x", region: "eu", slots: 40 },
        seen: expect.any(Number),
        featured: false,
        since: expect.any(Number),
        peaks: expect.any(Array),
        online: true,
      },
    ]);
    // Announced again soon after, by it or anyone, it is not read again.
    expect((await directory.answer(post({ action: "announce", address: miami }), "someone else")).status).toBe(202);
    expect(reads).toEqual([nowhere, miami]);
    expect(directory.worlds()).toHaveLength(1);
    directory.close();
    directory = openDirectory(file, read);
    expect(await search(directory)).toHaveLength(1);
    // Unheard for three minutes it is offline; after a week it is gone.
    expect(directory.search(Date.now() + 180_001)).toMatchObject([{ address: miami, online: false }]);
    expect(directory.search(Date.now() + 8 * 86_400_000)).toEqual([]);
  } finally {
    directory.close();
  }
});

test("the keeper hides or forgets a world, and too many announcements are turned away", async () => {
  const miami = "https://play.example.org/miami/",
    tampa = "https://play.example.org/tampa/";
  const { read } = worlds({
    [miami]: { name: "Reef", map: "Miami", password: false, players: 0, max: 10 },
    [tampa]: { name: "Bay", map: "Tampa", password: false, players: 0, max: 10 },
  });
  const directory = openDirectory(":memory:", read);
  const now = Date.now();
  await directory.announce(miami, "a", now);
  await directory.announce(tampa, "a", now);
  expect([directory.hide(miami), directory.hide("https://other.example.org/")]).toEqual([true, false]);
  expect(directory.search(now).map((w) => w.address)).toEqual([tampa]);
  // Hidden stays hidden however it announces, and cannot be forgotten into coming back.
  expect((await directory.announce(miami, "a", now + 60_000)).status).toBe(200);
  expect([directory.remove(miami), directory.search(now + 60_000).map((w) => w.address)]).toEqual([false, [tampa]]);
  directory.hide(miami, false);
  expect(directory.search(now + 60_000)).toHaveLength(2);
  expect(directory.remove(tampa)).toBe(true);
  expect(directory.worlds().map((w) => w.address)).toEqual([miami]);
  for (let i = 0; i < 30; i++) await directory.announce(miami, "noisy", now + 120_000);
  expect((await directory.announce(miami, "noisy", now + 120_000)).status).toBe(429);
  expect((await directory.announce(miami, "quiet", now + 120_000)).status).toBe(202);
  directory.close();
});

test("a listed name loses control characters, and no private address is read", () => {
  expect(plain("  Reef‮  ​Bay\n\tMiami  ")).toBe("Reef Bay Miami");
  expect(plain(undefined)).toBe("");
  expect(listingAddress("https://Play.Example.org/miami").href).toBe("https://play.example.org/miami/");
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "nonsense"])
    expect([ip, privateAddress(ip)]).toEqual([ip, true]);
  for (const ip of ["93.184.216.34", "172.32.0.1", "2606:2800:220:1:248:1893:25c8:1946", "::ffff:93.184.216.34"]) expect([ip, privateAddress(ip)]).toEqual([ip, false]);
});

test("the title keeps joinable listings from every directory, each world once", () => {
  const row = (address: string, online: boolean) => ({ address, name: "Reef", map: "Miami", mapId: "core:miami", version: "0.0.19", players: 1, max: 10, password: false, online, featured: true });
  const one = listingsOf([
    row("https://a.example.org/", false),
    row("http://insecure.example.org/", true),
    row("https://port.example.org:8443/", true),
    row("https://10.0.0.5/", true),
    { ...row("https://c.example.org/", true), players: "lots" },
    "nonsense",
  ]);
  expect(one).toMatchObject([{ address: "https://a.example.org/", mapId: "core:miami", version: "0.0.19", featured: true }]);
  const two = listingsOf([row("https://a.example.org/", true), row("https://b.example.org/world/", true)]);
  expect(mergeListings([one, two, null])!.map((w) => [w.address, w.online])).toEqual([
    ["https://a.example.org/", true],
    ["https://b.example.org/world/", true],
  ]);
  expect([listingsOf({}), mergeListings([null, null]), mergeListings([])]).toEqual([[], null, []]);
});

test("a blurb, a Discord invite and tags are kept to what a list can show", () => {
  expect(tagsOf("rates=3x, Region = eu ,slots=40, rates=10x, bad name=1, noequals, long=" + "x".repeat(41) + ", ratio=1.5, neg=-2")).toEqual({ rates: "3x", region: "eu", slots: 40, ratio: 1.5, neg: -2 });
  expect(Object.keys(tagsOf(Array.from({ length: 20 }, (_, i) => `t${i}=${i}`).join(",")))).toHaveLength(12);
  expect([tagsOf({ toString: "x", "0bad": 1, nested: { a: 1 }, fine: "yes", n: 3 }), tagsOf(["a=b"]), tagsOf(null)]).toEqual([{ fine: "yes", n: 3 }, {}, {}]);
  for (const ok of ["https://discord.gg/reef", "https://discord.com/invite/Reef-42"]) expect(discordOf(ok)).toBe(ok);
  for (const no of ["http://discord.gg/reef", "https://discord.gg.evil.example/reef", "https://evil.example/?discord.gg/x", "javascript:alert(1)", "https://discord.gg/", 42])
    expect([no, discordOf(no)]).toEqual([no, ""]);
  const said = listing({ name: "Reef", map: "Miami", players: 1, max: 10, about: "y".repeat(400) })!;
  expect([said.about.length, said.pve, said.discord, said.tags, said.password]).toEqual([300, false, "", {}, false]);
  expect([listing({ name: "", map: "Miami", players: 1, max: 10 }), listing({ name: "Reef", map: "Miami", players: 11, max: 10 })]).toEqual([null, null]);
});

const reef = { name: "Reef", map: "Miami", mapId: "core:miami", version: "0.0.19", players: 2, max: 10 };
/** The next turn of the loop, by when every promise already settled has been heard. */
const turn = (): Promise<void> => new Promise((go) => setImmediate(go));

test("a listing keeps its map id and release, and drops ones that are not", async () => {
  const good = "https://a.example.org/",
    bad = "https://b.example.org/";
  const { read } = worlds({ [good]: reef, [bad]: { ...reef, mapId: "Miami!", version: "latest" } });
  const directory = openDirectory(":memory:", read);
  await directory.announce(good, "a");
  await directory.announce(bad, "b");
  expect(directory.search().map((w) => [w.address, w.mapId, w.version])).toEqual([
    [good, "core:miami", "0.0.19"],
    [bad, "", ""],
  ]);
  directory.close();
});

test("a list says how often to announce, and a world is online for three times that", async () => {
  const miami = "https://play.example.org/miami/";
  const { read } = worlds({ [miami]: reef });
  const directory = openDirectory(":memory:", read, 120);
  const now = Date.now();
  expect(await directory.announce(miami, "a", now)).toEqual({ status: 200, listed: true, again: 120 });
  // Read lately, it is not read again, and is told the same.
  expect(await directory.announce(miami, "a", now + 1000)).toEqual({ status: 202, again: 120 });
  expect([directory.search(now + 359_999)[0]!.online, directory.search(now + 360_000)[0]!.online]).toEqual([true, false]);
  // A list asks for a minute at least and a quarter of an hour at most.
  expect([5, 86_400].map((s) => openDirectory(":memory:", read, s).again)).toEqual([60, 900]);
  directory.close();
});

test("a world announces to each list as often as that list last said", async () => {
  const replies: Record<string, unknown[]> = { slow: [{ ok: true, again: 300 }, { ok: true, again: 5 }], plain: [{ ok: true }], far: [{ ok: true, again: 86_400 }], down: [] };
  const asked: string[] = [],
    waits: { run: () => void; ms: number }[] = [],
    said: string[] = [];
  let cancelled = 0;
  const list = (name: string) => async () => {
    asked.push(name);
    if (!replies[name]!.length) throw Error("no answer");
    return replies[name]!.shift();
  };
  const stop = announcing(Object.fromEntries(Object.keys(replies).map((name) => [name, list(name)])), (run, ms) => (waits.push({ run, ms }), () => void cancelled++), (line) => said.push(line));
  await turn();
  // Each is asked at once. One that says nothing, or does not answer, is asked in a minute; none sooner, none past 15.
  expect([asked, waits.map((w) => w.ms)]).toEqual([["slow", "plain", "far", "down"], [300_000, 60_000, 900_000, 60_000]]);
  waits[0]!.run();
  await turn();
  expect([asked.at(-1), waits.at(-1)!.ms, waits.length]).toEqual(["slow", 60_000, 5]);
  // A list that refuses the world is named once, however often it says the same.
  replies.plain!.push({ error: "Directory\n full." }, { error: "Directory full." });
  for (const at of [1, 5]) {
    waits[at]!.run();
    await turn();
  }
  expect(said).toEqual(["directory: plain does not list this world: Directory full."]);
  // Stopped, its waits are called off, and one that fires anyway leads to no more.
  stop();
  expect(cancelled).toBe(4);
  waits[2]!.run();
  await turn();
  expect([asked.length, waits.length]).toEqual([8, 7]);
});

test("a host name has room for sixteen listings, and the next is told there is none", async () => {
  const at = (n: number) => `https://play.example.org/w${n}/`,
    other = "https://other.example.org/",
    none = { status: 409, error: "A list takes 16 worlds a host name, and play.example.org has them." };
  const { read, reads } = worlds(Object.fromEntries([...Array.from({ length: 18 }, (_, n) => at(n)), other].map((a) => [a, reef])));
  const directory = openDirectory(":memory:", read);
  const now = Date.now();
  for (let n = 0; n < 15; n++) expect((await directory.announce(at(n), `host ${n}`, now)).status).toBe(200);
  // Two come at once for the last place, and one gets it.
  expect(await Promise.all([15, 16].map((n) => directory.announce(at(n), `host ${n}`, now)))).toEqual([{ status: 200, listed: true, again: 60 }, none]);
  // The next is not read. Another host's world is listed, and one of the sixteen announces as before.
  expect([await directory.announce(at(17), "host 17", now), reads.includes(at(17))]).toEqual([none, false]);
  expect([(await directory.announce(other, "elsewhere", now)).status, (await directory.announce(at(0), "host 0", now + 60_000)).status]).toEqual([200, 200]);
  // One forgotten makes room.
  directory.remove(at(1));
  expect((await directory.announce(at(17), "host 17", now + 60_000)).status).toBe(200);
  expect(directory.worlds()).toHaveLength(17);
  directory.close();
});

test("a quiet quick tunnel is forgotten, and any other world is only offline", async () => {
  const named = "https://play.example.org/",
    alike = "https://play.example.org/x.trycloudflare.com/",
    tunnel = "https://red-fox-sky.trycloudflare.com/";
  const { read } = worlds({ [named]: reef, [alike]: reef, [tunnel]: reef });
  const directory = openDirectory(":memory:", read);
  const now = Date.now();
  for (const a of [named, alike, tunnel]) await directory.announce(a, a, now);
  expect(directory.search(now + 179_999).map((w) => [w.address, w.online])).toEqual([[named, true], [alike, true], [tunnel, true]]);
  expect(directory.search(now + 180_000).map((w) => [w.address, w.online])).toEqual([[named, false], [alike, false]]);
  expect(directory.worlds().map((w) => w.address)).toEqual([named, alike]);
  directory.close();
});

test("the keeper features a world, and search puts it first with the mark", async () => {
  const alpha = "https://a.example.org/",
    bravo = "https://b.example.org/";
  const { read } = worlds({ [alpha]: { ...reef, name: "Alpha" }, [bravo]: { ...reef, name: "Bravo" } });
  const directory = openDirectory(":memory:", read);
  const now = Date.now();
  await directory.announce(alpha, "a", now);
  await directory.announce(bravo, "b", now);
  expect([directory.feature(bravo), directory.feature("https://other.example.org/")]).toEqual([true, false]);
  expect(directory.search(now).map((w) => [w.address, w.featured])).toEqual([[bravo, true], [alpha, false]]);
  // The mark stays as the world announces again, until the keeper takes it off.
  await directory.announce(bravo, "b", now + 60_000);
  expect(directory.search(now + 60_000)[0]).toMatchObject({ address: bravo, featured: true });
  directory.feature(bravo, false);
  expect(directory.search(now + 60_000).map((w) => [w.address, w.featured])).toEqual([[alpha, false], [bravo, false]]);
  directory.close();
});

test("/worlds.json gives the worlds online and not hidden, as a wiki's maps read them", async () => {
  const on = "https://a.example.org/",
    hid = "https://b.example.org/",
    away = "https://c.example.org/";
  const { read } = worlds({ [on]: reef, [hid]: reef, [away]: reef });
  const directory = openDirectory(":memory:", read);
  const now = Date.now();
  await directory.announce(on, "a", now);
  await directory.announce(hid, "b", now);
  await directory.announce(away, "c", now - 240_000);
  directory.hide(hid);
  const res = await directory.answer(new Request("https://list.example/worlds.json"), "player");
  expect(await res.json()).toEqual([{ name: "Reef", map: "Miami", mapId: "core:miami", address: on, players: 2, max: 10 }]);
  expect((await directory.answer(new Request("https://list.example/worlds.json", { method: "POST" }), "player")).status).toBe(405);
  directory.close();
});

test("a list's own host answers the list, the worlds online and a page of its site", async () => {
  const file = join(scratch, "served.sqlite"),
    site = join(scratch, "site"),
    miami = "https://play.example.org/miami/";
  mkdirSync(join(site, "wiki"), { recursive: true });
  writeFileSync(join(site, "index.html"), "<!doctype html><title>the list</title>");
  writeFileSync(join(site, "wiki/index.html"), "<!doctype html><title>the wiki</title>");
  const served = serveDirectory(file, { port: 0, site, readFrom: worlds({ [miami]: reef }).read });
  stops.push(served.stop);
  const at = `http://127.0.0.1:${served.port}`;
  const get = (path: string) => fetch(at + path, { redirect: "manual", signal: AbortSignal.timeout(5000) });
  const announce = (from: Record<string, string> = {}) =>
    fetch(`${at}/directory`, { method: "POST", headers: { "content-type": "application/json", ...from }, body: JSON.stringify({ action: "announce", address: miami }), signal: AbortSignal.timeout(5000) });
  // The file is made as the host starts, and holds nothing yet.
  expect([existsSync(file), await (await get("/directory")).json()]).toEqual([true, []]);
  const told = await announce();
  expect([told.status, await told.json()]).toEqual([200, { ok: true, listed: true, again: 60 }]);
  expect(await (await get("/directory")).json()).toMatchObject([{ address: miami, name: "Reef", online: true, featured: false }]);
  expect(await (await get("/worlds.json")).json()).toEqual([{ name: "Reef", map: "Miami", mapId: "core:miami", address: miami, players: 2, max: 10 }]);
  expect([await (await get("/")).text(), await (await get("/wiki/")).text(), (await get("/nothing.html")).status]).toEqual(["<!doctype html><title>the list</title>", "<!doctype html><title>the wiki</title>", 404]);
  // A proxy on this machine says who asks: thirty-one requesters may each announce, where one is turned away at its 31st.
  const statuses = async (from: (i: number) => Record<string, string>) => {
    const got = new Set<number>();
    for (let i = 0; i < 31; i++) got.add((await announce(from(i))).status);
    return [...got];
  };
  expect([await statuses((i) => ({ "x-forwarded-for": `203.0.113.${i}` })), await statuses(() => ({}))]).toEqual([[202], [202, 429]]);
  // With no site, any other path is not found.
  const bare = serveDirectory(":memory:", { port: 0 });
  stops.push(bare.stop);
  expect([(await fetch(`http://127.0.0.1:${bare.port}/directory`)).status, (await fetch(`http://127.0.0.1:${bare.port}/`)).status]).toEqual([200, 404]);
});

test("a world is read to 64 KB, past no redirect, and only if it asks to be listed", async () => {
  const world = { ...reef, listed: true };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const said: Record<string, () => Response> = {
        ok: () => Response.json(world),
        quiet: () => Response.json({ ...world, listed: false }),
        moved: () => new Response(null, { status: 302, headers: { location: "/ok/entry-world.json" } }),
        long: () => Response.json({ ...world, about: "x".repeat(70_000) }),
        endless: () => new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(16_384).fill(32)) })),
      };
      const [, name, rest] = new URL(req.url).pathname.split("/");
      return (rest === "entry-world.json" && said[name!]?.()) || new Response("not found", { status: 404 });
    },
  });
  stops.push(() => void server.stop(true));
  const at = `http://127.0.0.1:${server.port}`;
  expect(await readOpen(`${at}/ok/`)).toMatchObject({ name: "Reef", mapId: "core:miami", version: "0.0.19", players: 2, max: 10 });
  for (const name of ["quiet", "moved", "long", "endless", "nowhere"]) expect([name, await readOpen(`${at}/${name}/`)]).toEqual([name, null]);
  // The server's read is that one, for a name that leads to no private address.
  const reads = [["93.184.216.34"], ["93.184.216.34", "10.0.0.5"], []].map((ips) => readChecked(async () => ips)(`${at}/ok/`));
  expect(await Promise.all([...reads, readWorld(`${at}/ok/`)])).toEqual([expect.objectContaining({ name: "Reef", version: "0.0.19" }), null, null, null]);
});

test("the list keeps its worlds in any store shaped like a Durable Object's sql.exec", async () => {
  const db = new Database(":memory:");
  const total = () => (db.query("SELECT total_changes() AS n").get() as { n: number }).n;
  /** sql.exec as a Durable Object has it: a cursor with its rows and how many it wrote, index rows counted too. */
  const exec = (query: string, ...bindings: (string | number)[]) => {
    const before = total(),
      rows = db.query(query).all(...bindings);
    return { toArray: () => rows, rowsWritten: 2 * (total() - before) };
  };
  const catalog: Catalog = { run: (sql, ...values) => exec(sql, ...values).rowsWritten, all: <T>(sql: string, ...values: (string | number)[]) => exec(sql, ...values).toArray() as T[] };
  let made = false;
  const alpha = "https://a.example.org/",
    bravo = "https://b.example.org/",
    tunnel = "https://red-fox-sky.trycloudflare.com/";
  const said = { [alpha]: { ...reef, name: "Alpha" }, [bravo]: { ...reef, name: "Bravo", password: true, tags: { rates: "3x" } }, [tunnel]: reef };
  // The start of an hour, so the story stays within one.
  const now = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  /** What a list shows as worlds come, are marked, hidden and forgotten. */
  const story = async (directory: ServerDirectory) => {
    const before = directory.search(now);
    for (const a of [alpha, bravo, tunnel]) await directory.announce(a, a, now);
    const marks = [directory.feature(bravo), directory.hide(alpha), directory.hide("https://other.example.org/"), directory.remove(alpha)];
    await directory.announce(bravo, bravo, now + 150_000);
    // By then the tunnel has been quiet for three minutes, and the search forgets it.
    const later = now + 200_000;
    return { before, marks, search: directory.search(later), worlds: directory.worlds(later), live: directory.live(later) };
  };
  const own = new ServerDirectory((make) => ((made ||= make) ? catalog : null), worlds(said).read);
  // A search before any world is listed asks for no store.
  expect([own.search(now), made]).toEqual([[], false]);
  const told = await story(own);
  expect(told).toMatchObject({
    before: [],
    marks: [true, true, false, false],
    search: [{ address: bravo, name: "Bravo", password: true, tags: { rates: "3x" }, seen: now + 150_000, featured: true, since: now, peaks: [2], online: true }],
    worlds: [{ address: alpha, hidden: true }, { address: bravo, hidden: false }],
    live: [{ name: "Bravo", map: "Miami", mapId: "core:miami", address: bravo, players: 2, max: 10 }],
  });
  // The same over Bun's own SQLite.
  const kept = openDirectory(":memory:", worlds(said).read);
  expect(await story(kept)).toEqual(told);
  kept.close();
  db.close();
});

test("a directory file from before a listing had its peaks starts again", async () => {
  const file = join(scratch, "old.sqlite"),
    miami = "https://play.example.org/miami/";
  const old = new Database(file, { create: true });
  old.exec("CREATE TABLE worlds (address TEXT PRIMARY KEY, name TEXT, map TEXT, password INTEGER, players INTEGER, max INTEGER, seen INTEGER, hidden INTEGER NOT NULL DEFAULT 0)");
  old.query("INSERT INTO worlds (address,name,map,password,players,max,seen) VALUES (?,?,?,?,?,?,?)").run("https://old.example.org/", "Old", "Miami", 0, 0, 10, Date.now());
  // The table a list had before this one, with a world in it.
  old.exec(
    "CREATE TABLE listings (address TEXT PRIMARY KEY, name TEXT, map TEXT, mapId TEXT, version TEXT, password INTEGER, players INTEGER, max INTEGER, seen INTEGER, hidden INTEGER NOT NULL DEFAULT 0, featured INTEGER NOT NULL DEFAULT 0, pve INTEGER, about TEXT, discord TEXT, tags TEXT)",
  );
  old.query("INSERT INTO listings (address,name,map,players,max,seen) VALUES (?,?,?,?,?,?)").run("https://older.example.org/", "Older", "Miami", 0, 10, Date.now());
  old.close();
  const directory = openDirectory(file, worlds({ [miami]: reef }).read);
  expect(directory.worlds()).toEqual([]);
  expect((await directory.announce(miami, "host")).status).toBe(200);
  expect(directory.search().map((w) => w.address)).toEqual([miami]);
  directory.close();
  const after = new Database(file);
  expect(after.query("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([{ name: "listed" }]);
  after.close();
});

test("peaks roll to the hour asked for, with -1 for an hour unheard, and keep a day", () => {
  const at = (peaks: number[], hour: number) => ({ peaks, hour });
  // A first hearing starts them. Within an hour the most players stays as they leave.
  expect(peaksAt(null, 100, 3)).toEqual(at([3], 100));
  expect(peaksAt(at([3], 100), 100, 5)).toEqual(at([5], 100));
  expect(peaksAt(at([5], 100), 100, 2)).toEqual(at([5], 100));
  // The next hour has its own, and the hours between two hearings are unheard.
  expect(peaksAt(at([5], 100), 101, 1)).toEqual(at([5, 1], 101));
  const had = at([5, 1], 101);
  expect(peaksAt(had, 104, 2)).toEqual(at([5, 1, -1, -1, 2], 104));
  // Asked with no players, as a read asks, the hours since are unheard and what was given is left as it was.
  expect([peaksAt(had, 101).peaks, peaksAt(had, 103).peaks, peaksAt(null, 100).peaks, had]).toEqual([[5, 1], [5, 1, -1, -1], [-1], at([5, 1], 101)]);
  // A day is kept. A world unheard for a day or more, however long, has only the hour it is heard in.
  const day = Array.from({ length: 24 }, (_, i) => i),
    unheard = (hours: number) => Array.from({ length: hours }, () => -1);
  expect(peaksAt(at(day, 200), 201, 7).peaks).toEqual([...day.slice(1), 7]);
  expect(peaksAt(at(day, 200), 223, 7).peaks).toEqual([23, ...unheard(22), 7]);
  for (const later of [224, 225, 1e9]) expect([later, peaksAt(at(day, 200), later, 7)]).toEqual([later, at([...unheard(23), 7], later)]);
  // A clock that went back counts into the last hour it reached, and the peaks roll on from there.
  const back = peaksAt(had, 99, 4);
  expect([back, peaksAt(had, 99).peaks, peaksAt(at(day, 200), -1e9, 30).peaks]).toEqual([at([5, 4], 101), [5, 1], [...day.slice(0, 23), 30]]);
  expect(peaksAt(back, 102, 0)).toEqual(at([5, 4, 0], 102));
});

test("a listing says when it was first listed and the most players of each hour since", async () => {
  const miami = "https://play.example.org/miami/",
    tunnel = "https://red-fox-sky.trycloudflare.com/";
  const said: Record<string, Record<string, unknown>> = { [miami]: { ...reef }, [tunnel]: reef };
  const directory = openDirectory(":memory:", worlds(said).read);
  const HOUR = 3_600_000,
    MINUTE = 60_000,
    unheard = (hours: number) => Array.from({ length: hours }, () => -1);
  // Five minutes into an hour of the clock.
  const start = Math.floor(Date.now() / HOUR) * HOUR + 5 * MINUTE;
  const row = (address: string, at: number, rows = directory.search(at)) => rows.flatMap((w) => (w.address === address ? [[w.players, w.since, w.peaks]] : []));
  /** Miami announces with `players` at `at`: what the list then says of it. */
  const heard = async (players: number, at: number) => {
    said[miami]!.players = players;
    expect((await directory.announce(miami, "host", at)).status).toBe(200);
    return row(miami, at);
  };
  await directory.announce(tunnel, "tunnel", start);
  expect([await heard(2, start), row(tunnel, start)]).toEqual([[[2, start, [2]]], [[2, start, [2]]]]);
  // Within the hour the most players stays as they leave, and the next hour has its own.
  expect(await heard(5, start + 10 * MINUTE)).toEqual([[5, start, [5]]]);
  expect(await heard(1, start + 20 * MINUTE)).toEqual([[1, start, [5]]]);
  expect(await heard(3, start + HOUR)).toEqual([[3, start, [5, 3]]]);
  // Unheard for three hours, it ends in three of -1 for a search and for the keeper, and neither kept them.
  const quiet = start + 4 * HOUR;
  expect([row(miami, quiet), row(miami, quiet, directory.worlds(quiet)), row(miami, start + HOUR)]).toEqual([[[3, start, [5, 3, -1, -1, -1]]], [[3, start, [5, 3, -1, -1, -1]]], [[3, start, [5, 3]]]]);
  expect(await heard(4, quiet)).toEqual([[4, start, [5, 3, -1, -1, 4]]]);
  // That search forgot the quiet tunnel, so it starts again.
  await directory.announce(tunnel, "tunnel", quiet);
  expect(row(tunnel, quiet)).toEqual([[2, quiet, [2]]]);
  // Past a day the oldest hours go, and a title takes the row as the list sends it.
  const next = start + 30 * HOUR;
  expect(await heard(6, next)).toEqual([[6, start, [...unheard(23), 6]]]);
  expect(listingsOf(JSON.parse(JSON.stringify(directory.search(next))))).toMatchObject([{ address: miami, since: start, peaks: [...unheard(23), 6] }]);
  // Hidden, it is heard as before, and shown again it has the hour it was hidden in. Removed, it starts again.
  directory.hide(miami);
  await directory.announce(miami, "host", next + HOUR);
  directory.hide(miami, false);
  expect(row(miami, next + HOUR)).toEqual([[6, start, [...unheard(22), 6, 6]]]);
  directory.remove(miami);
  expect(await heard(2, next + 2 * HOUR)).toEqual([[2, next + 2 * HOUR, [2]]]);
  directory.close();
});
