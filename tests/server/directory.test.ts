// A server directory: worlds announce themselves, the directory reads what each says of itself, players search.

import { afterAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ServerDirectory, announceTo, announcing, cascading, dayLine, keptLine, listingAddress, openDirectory, plain, privateAddress, readChecked, readWorld, requesterOf, serveDirectory, type Catalog, type ReadWorld } from "../../server/directory.ts";
import { BATCH, FREE, OWN, PAID, budgetOf, dayOf, nextBatch, paceOf, slowOf, type Spent, type Turn } from "../../shared/cascade.ts";
import { UNLISTED, keeperVerbs, peaksAt, readWorld as readOpen } from "../../shared/directory.ts";
import { AGAIN_HEADER, discordOf, listing, listsOf, tagsOf } from "../../shared/listing.ts";
import { listingsOf, mergeListings } from "../../client/core/directories.ts";

const ROOT = resolve(import.meta.dir, "../..");
const scratch = mkdtempSync(join(tmpdir(), "snark-directory-"));
const stops: (() => void)[] = [];
afterAll(() => {
  for (const stop of stops) stop();
  rmSync(scratch, { recursive: true, force: true });
});

const post = (d: object) =>
  new Request("https://directory.example/directory", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(d) });
const search = async (s: ServerDirectory) => (await (await s.answer(new Request("https://directory.example/directory"), "player")).json()) as Record<string, unknown>[];

/** Worlds as a directory finds them at their addresses, each what its entry-world.json says, with the `lists` it names; the reads it made. */
function worlds(said: Record<string, Record<string, unknown>>, lists: readonly string[] = ["directory.example", "127.0.0.1"]) {
  const reads: string[] = [];
  const read: ReadWorld = async (address) => {
    reads.push(address);
    const world = said[address] ? listing(said[address]) : null;
    return world && { ...world, lists };
  };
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
    expect([res.status, await res.json()]).toEqual([200, { ok: true, listed: true, again: 900 }]);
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
    // Announced again while it is online, by it or anyone, it is not read again.
    expect((await directory.answer(post({ action: "announce", address: miami }), "someone else")).status).toBe(202);
    expect(reads).toEqual([nowhere, miami]);
    expect(directory.worlds()).toHaveLength(1);
    directory.close();
    directory = openDirectory(file, read);
    expect(await search(directory)).toHaveLength(1);
    // Unread for three minutes it is offline, and after a day it is out of search.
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
  // Hidden stays hidden however it announces or is read, and cannot be forgotten into coming back.
  expect([(await directory.announce(miami, "a", now + 60_000)).status, await directory.cascade(now + 60_000)]).toEqual([202, now + 120_000]);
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
  // A map of a cluster says which, and the cluster's name; a bad id or no name says nothing.
  const map = { name: "Reef", map: "Miami", players: 1, max: 10 };
  expect(listing({ ...map, cluster: "gulf", world: " Gulf  Coast " })).toMatchObject({ cluster: "gulf", world: "Gulf Coast" });
  for (const bad of [{ cluster: "gulf/../x", world: "Gulf" }, { cluster: "gulf", world: "" }, { cluster: 7, world: "Gulf" }]) expect(Object.keys(listing({ ...map, ...bad })!)).not.toContain("cluster");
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

test("a listed map of a cluster keeps the cluster and its name, which a title groups by", async () => {
  const [miami, vegas] = ["https://play.example.org/miami/", "https://play.example.org/vegas/"];
  const { read } = worlds({ [miami]: { ...reef, cluster: "gulf", world: "Gulf Coast" }, [vegas]: reef });
  const directory = openDirectory(":memory:", read);
  await directory.announce(miami, "a");
  await directory.announce(vegas, "b");
  expect(directory.search().map((w) => [w.address, w.cluster ?? "", w.world ?? ""])).toEqual([
    [miami, "gulf", "Gulf Coast"],
    [vegas, "", ""],
  ]);
  directory.close();
});

test("a list says when a listed world announces again, and a world is online for three cycles", async () => {
  const miami = "https://play.example.org/miami/";
  const { read } = worlds({ [miami]: reef });
  const directory = openDirectory(":memory:", read);
  const now = Date.now();
  expect(await directory.announce(miami, "a", now)).toEqual({ status: 200, listed: true, again: 900 });
  // Online, it is not read again, and is told the same.
  expect(await directory.announce(miami, "a", now + 1000)).toEqual({ status: 202, again: 900 });
  // A small list is read through once a minute, so a world is online for three minutes after its last good read.
  expect([directory.search(now + 179_999)[0]!.online, directory.search(now + 180_000)[0]!.online]).toEqual([true, false]);
  // On a free plan's figures the wait grows with the list, to six hours at most.
  expect([10, 200, 2000, 4096].map((n) => paceOf(n, FREE).again)).toEqual([900, 1728, 17_280, 21_600]);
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
  // Each is asked at once. One that says nothing, or does not answer, is asked in a minute; none sooner, none past six hours.
  expect([asked, waits.map((w) => w.ms)]).toEqual([["slow", "plain", "far", "down"], [300_000, 60_000, 21_600_000, 60_000]]);
  waits[0]!.run();
  await turn();
  expect([asked.at(-1), waits.at(-1)!.ms, waits.length]).toEqual(["slow", 60_000, 5]);
  // A list that refuses the world is named once, however often it says the same, and is asked less often: a minute on, then two.
  replies.plain!.push({ error: "Directory\n full." }, { error: "Directory full." }, { error: "Directory full.", again: 7200 }, { ok: true });
  for (const at of [1, 5, 6, 7]) {
    waits[at]!.run();
    await turn();
  }
  expect([said, waits.slice(5).map((w) => w.ms)]).toEqual([["directory: plain does not list this world: Directory full."], [60_000, 120_000, 7_200_000, 60_000]]);
  // Stopped, its waits are called off, and one that fires anyway leads to no more.
  stop();
  expect(cancelled).toBe(4);
  waits[2]!.run();
  await turn();
  expect([asked.length, waits.length]).toEqual([10, 9]);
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
  expect(await Promise.all([15, 16].map((n) => directory.announce(at(n), `host ${n}`, now)))).toEqual([{ status: 200, listed: true, again: 900 }, none]);
  // The next is not read. Another host's world is listed, and one of the sixteen announces as before.
  expect([await directory.announce(at(17), "host 17", now), reads.includes(at(17))]).toEqual([none, false]);
  expect([(await directory.announce(other, "elsewhere", now)).status, (await directory.announce(at(0), "host 0", now + 60_000)).status]).toEqual([200, 202]);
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
  const said: Record<string, Record<string, unknown>> = { [named]: reef, [alike]: reef, [tunnel]: reef };
  const directory = openDirectory(":memory:", worlds(said).read);
  const now = Date.now();
  for (const a of [named, alike, tunnel]) await directory.announce(a, a, now);
  // None of them answers from here on. Offline, the tunnel is out of search at once, and the batch that finds it so forgets it.
  for (const a of [named, alike, tunnel]) delete said[a];
  expect(directory.search(now + 179_999).map((w) => [w.address, w.online])).toEqual([[named, true], [alike, true], [tunnel, true]]);
  expect(directory.search(now + 180_000).map((w) => [w.address, w.online])).toEqual([[named, false], [alike, false]]);
  expect(directory.worlds().map((w) => w.address)).toEqual([named, alike, tunnel]);
  await directory.cascade(now + 180_000);
  expect(directory.worlds(now + 180_000).map((w) => [w.address, w.online])).toEqual([[named, false], [alike, false]]);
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
  // The mark stays as the world is read again, until the keeper takes it off.
  await directory.cascade(now + 60_000);
  expect(directory.search(now + 60_000)[0]).toMatchObject({ address: bravo, featured: true, seen: now + 60_000 });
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
  expect([told.status, await told.json()]).toEqual([200, { ok: true, listed: true, again: 900 }]);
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
  for (const name of ["moved", "long", "endless", "nowhere"]) expect([name, await readOpen(`${at}/${name}/`)]).toEqual([name, null]);
  // A world that answers and does not ask to be listed is told apart from one that cannot be read.
  expect(await readOpen(`${at}/quiet/`)).toBe(UNLISTED);
  // The server's read is that one, for a name that leads to no private address.
  const reads = [["93.184.216.34"], ["93.184.216.34", "10.0.0.5"], []].map((ips) => readChecked(async () => ips)(`${at}/ok/`));
  expect(await Promise.all([...reads, readWorld(`${at}/ok/`)])).toEqual([expect.objectContaining({ name: "Reef", version: "0.0.19" }), null, null, null]);
});

test("the list keeps its worlds in any store shaped like a Durable Object's sql.exec", async () => {
  const db = new Database(":memory:");
  const total = () => (db.query("SELECT total_changes() AS n").get() as { n: number }).n;
  const later = (now: number) => now + 180_000;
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
  const all = { [alpha]: { ...reef, name: "Alpha" }, [bravo]: { ...reef, name: "Bravo", password: true, tags: { rates: "3x" } }, [tunnel]: reef };
  // The start of an hour, so the story stays within one.
  const now = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  /** What a list shows as worlds come, are marked, hidden, read again and forgotten. `said` is the worlds its reads find. */
  const story = async (directory: ServerDirectory, said: Record<string, Record<string, unknown>>) => {
    const before = directory.search(now);
    for (const a of [alpha, bravo, tunnel]) await directory.announce(a, a, now);
    const marks = [directory.feature(bravo, true, now), directory.hide(alpha, true, now), directory.hide("https://other.example.org/"), directory.remove(alpha)];
    // The tunnel stops, and two batches go by: the second finds it three minutes quiet, and forgets it.
    delete said[tunnel];
    const due = [await directory.cascade(now + 60_000), await directory.cascade(now + 90_000)];
    const later = now + 180_000;
    await directory.cascade(later);
    return { before, marks, due, search: directory.search(later), worlds: directory.worlds(later), live: directory.live(later) };
  };
  const mine = { ...all };
  const own = new ServerDirectory((make) => ((made ||= make) ? catalog : null), worlds(mine).read);
  // A search before any world is listed asks for no store.
  expect([own.search(now), made]).toEqual([[], false]);
  const told = await story(own, mine);
  expect(told).toMatchObject({
    before: [],
    marks: [true, true, false, false],
    // The tunnel's first failed read brings its page round again in half a minute.
    due: [now + 90_000, now + 150_000],
    search: [{ address: bravo, name: "Bravo", password: true, tags: { rates: "3x" }, seen: later(now), featured: true, since: now, peaks: [2], online: true }],
    worlds: [{ address: alpha, hidden: true }, { address: bravo, hidden: false }],
    live: [{ name: "Bravo", map: "Miami", mapId: "core:miami", address: bravo, players: 2, max: 10 }],
  });
  // The same over Bun's own SQLite.
  const theirs = { ...all };
  const kept = openDirectory(":memory:", worlds(theirs).read);
  expect(await story(kept, theirs)).toEqual(told);
  kept.close();
  db.close();
});

test("a directory file from before the list kept its worlds in pages starts again", async () => {
  const file = join(scratch, "old.sqlite"),
    miami = "https://play.example.org/miami/";
  const old = new Database(file, { create: true });
  old.exec("CREATE TABLE worlds (address TEXT PRIMARY KEY, name TEXT, map TEXT, password INTEGER, players INTEGER, max INTEGER, seen INTEGER, hidden INTEGER NOT NULL DEFAULT 0)");
  old.query("INSERT INTO worlds (address,name,map,password,players,max,seen) VALUES (?,?,?,?,?,?,?)").run("https://old.example.org/", "Old", "Miami", 0, 0, 10, Date.now());
  // The tables a list had before this one, each with a world in it.
  old.exec(
    "CREATE TABLE listings (address TEXT PRIMARY KEY, name TEXT, map TEXT, mapId TEXT, version TEXT, password INTEGER, players INTEGER, max INTEGER, seen INTEGER, hidden INTEGER NOT NULL DEFAULT 0, featured INTEGER NOT NULL DEFAULT 0, pve INTEGER, about TEXT, discord TEXT, tags TEXT)",
  );
  old.query("INSERT INTO listings (address,name,map,players,max,seen) VALUES (?,?,?,?,?,?)").run("https://older.example.org/", "Older", "Miami", 0, 10, Date.now());
  old.exec(
    "CREATE TABLE listed (address TEXT PRIMARY KEY, name TEXT, map TEXT, mapId TEXT, version TEXT, password INTEGER, players INTEGER, max INTEGER, seen INTEGER, hidden INTEGER NOT NULL DEFAULT 0, featured INTEGER NOT NULL DEFAULT 0, pve INTEGER, about TEXT, discord TEXT, tags TEXT, since INTEGER, peaks TEXT, hour INTEGER)",
  );
  old.query("INSERT INTO listed (address,name,map,players,max,seen) VALUES (?,?,?,?,?,?)").run("https://last.example.org/", "Last", "Miami", 0, 10, Date.now());
  old.close();
  const directory = openDirectory(file, worlds({ [miami]: reef }).read);
  expect(directory.worlds()).toEqual([]);
  expect((await directory.announce(miami, "host")).status).toBe(200);
  expect(directory.search().map((w) => w.address)).toEqual([miami]);
  directory.close();
  const after = new Database(file);
  expect(after.query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()).toEqual([{ name: "pages" }, { name: "places" }]);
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
  /** Miami, long unread and so offline, announces with `players` at `at` and is read: what the list then says of it. */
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
  // The batch then due finds the tunnel gone and forgets it, so it starts again. A read rolls the peaks as an announcement does.
  const tunnelled = said[tunnel]!;
  delete said[tunnel];
  said[miami]!.players = 2;
  await directory.cascade(quiet);
  said[tunnel] = tunnelled;
  await directory.announce(tunnel, "tunnel", quiet);
  expect([row(tunnel, quiet), row(miami, quiet)]).toEqual([[[2, quiet, [2]]], [[2, start, [5, 3, -1, -1, 4]]]]);
  // Past a day the oldest hours go, and a title takes the row as the list sends it.
  const next = start + 30 * HOUR;
  expect(await heard(6, next)).toEqual([[6, start, [...unheard(23), 6]]]);
  expect(listingsOf(JSON.parse(JSON.stringify(directory.search(next))))).toMatchObject([{ address: miami, since: start, peaks: [...unheard(23), 6] }]);
  // Hidden, it is read as before, and shown again it has the hour it was hidden in. Removed, it starts again.
  directory.hide(miami);
  await directory.cascade(next + HOUR);
  directory.hide(miami, false);
  expect(row(miami, next + HOUR)).toEqual([[6, start, [...unheard(22), 6, 6]]]);
  directory.remove(miami);
  expect(await heard(2, next + 2 * HOUR)).toEqual([[2, next + 2 * HOUR, [2]]]);
  directory.close();
});

/** A catalog over SQLite in memory that keeps the statements it ran, and knows which of them read a whole table. */
function traced() {
  const db = new Database(":memory:");
  const ran: { sql: string; values: (string | number)[] }[] = [];
  const catalog: Catalog = {
    run: (sql, ...values) => (ran.push({ sql, values }), db.query(sql).run(...values).changes),
    all: <T>(sql: string, ...values: (string | number)[]) => (ran.push({ sql, values }), db.query(sql).all(...values) as T[]),
  };
  /** By SQLite's own plan. A statement it cannot plan, as one of a table not there, reads nothing. */
  const scan = ({ sql, values }: (typeof ran)[number]): boolean => {
    try {
      return (db.query(`EXPLAIN QUERY PLAN ${sql}`).all(...values) as { detail: string }[]).some((step) => step.detail.startsWith("SCAN"));
    } catch {
      return false;
    }
  };
  return {
    db,
    catalog,
    /** The statements run since the last asking, and those of them that read a whole table. */
    took: () => ran.splice(0).map((q) => q.sql),
    scans: () => ran.splice(0).filter(scan).map((q) => q.sql),
    /** The rows written so far. */
    changes: () => (db.query("SELECT total_changes() AS n").get() as { n: number }).n,
  };
}
const miami = "https://play.example.org/miami/";
const poison: unknown = JSON.parse('{"toString":1}');

test("an IPv6 requester is its /64 and an IPv4 one its address, on a list's host too", async () => {
  const one = ["2001:db8:1:2::1", "2001:DB8:1:2:ffff:ffff:ffff:ffff", "[2001:db8:1:2::9]", "2001:db8:1:2:0:0:0:7%eth0"];
  expect(one.map(requesterOf)).toEqual(one.map(() => "2001:db8:1:2::/64"));
  expect(["2001:db8:1:3::1", "203.0.113.7", "::ffff:203.0.113.7", "::ffff:cb00:7107", "this world", ""].map(requesterOf)).toEqual(["2001:db8:1:3::/64", "203.0.113.7", "203.0.113.7", "203.0.113.7", "this world", ""]);
  const served = serveDirectory(":memory:", { port: 0, readFrom: worlds({}).read });
  stops.push(served.stop);
  /** The statuses of 31 announcements, each said by a proxy on this machine to come from `from(i)`. */
  const statuses = async (from: (i: number) => string) => {
    const got = new Set<number>();
    for (let i = 0; i < 31; i++) {
      const res = await fetch(`http://127.0.0.1:${served.port}/directory`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": from(i) }, body: JSON.stringify({ action: "announce", address: "https://nothing.example.org/" }), signal: AbortSignal.timeout(5000) });
      got.add(res.status);
    }
    return [...got];
  };
  // Thirty-one addresses of one /64 are one requester, turned away at its 31st. Thirty-one /64s are thirty-one.
  expect([await statuses((i) => `2001:db8:1:2::${i.toString(16)}`), await statuses((i) => `2001:db8:2:${i.toString(16)}::1`)]).toEqual([[422, 429], [422]]);
});

test("a full table of requesters forgets only those unheard for a minute", async () => {
  const list = new ServerDirectory(() => null, worlds({}).read);
  const nowhere = "https://nothing.example.org/",
    now = Date.now();
  /** How many of `times` announcements by `who` are turned away for being too many. */
  const turned = async (who: string, times: number, at: number) => {
    let n = 0;
    for (let i = 0; i < times; i++) if ((await list.announce(nowhere, who, at)).status === 429) n++;
    return n;
  };
  expect(await turned("noisy", 30, now)).toBe(0);
  // 4,096 others announce in the same minute, and the noisy one's count stands.
  for (let i = 0; i < 4096; i++) await list.announce(nowhere, `other ${i}`, now);
  expect(await turned("noisy", 1, now)).toBe(1);
  // One there is no room to count goes uncounted until there is.
  expect([await turned("late", 31, now), await turned("late", 31, now + 60_001), await turned("noisy", 30, now + 60_001)]).toEqual([0, 1, 0]);
});

test("the keeper bans a host name and every name under it, and the file keeps it", async () => {
  const file = join(scratch, "banned.sqlite");
  const one = "https://w1.evil.example/",
    root = "https://evil.example/a/",
    next = "https://w2.evil.example/",
    alike = "https://notevil.example/",
    path = "https://good.example.org/evil.example/";
  const { read, reads } = worlds(Object.fromEntries([one, root, next, alike, path].map((a) => [a, reef])));
  // The running list, and the keeper's own look at its file.
  const list = openDirectory(file, read),
    keeper = openDirectory(file, read);
  const verb = (name: string, host: string) => keeperVerbs.get(name)!(keeper, host);
  const command = async (...words: string[]) => {
    const run = Bun.spawn([process.execPath, "server/directory.ts", file, ...words], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
    return [await run.exited, (out + err).trim()];
  };
  const refused = { status: 403, error: "The keeper of this list has banned evil.example." };
  try {
    const now = Date.now();
    for (const a of [one, root, alike, path]) expect((await list.announce(a, a, now)).status).toBe(200);
    list.hide(root);
    // A name with no dot, and an address, are no host name to ban.
    expect([verb("ban", "example"), verb("ban", one), keeper.bans()]).toEqual([false, false, []]);
    expect(await command("ban", "Evil.Example")).toEqual([0, "ban: Evil.Example"]);
    // Its worlds are gone, the hidden one too. A name that only ends alike, and a path that holds the name, are not its.
    expect([list.worlds().map((w) => w.address), list.bans()]).toEqual([[path, alike], ["evil.example"]]);
    expect(await command()).toEqual([0, `online  ${path}  "Reef"  "Miami"  2/10\nonline  ${alike}  "Reef"  "Miami"  2/10\nbanned  evil.example`]);
    // The running list never heard the command, and refuses the host's next announcement without a read.
    expect([await list.announce(next, "stranger", now), await list.announce(one, "stranger", now + 60_000), reads.includes(next)]).toEqual([refused, refused, false]);
    const res = await list.answer(post({ action: "announce", address: next }), "stranger");
    expect([res.status, await res.json()]).toEqual([403, { error: refused.error }]);
    // Lifted, the host lists again.
    expect([verb("unban", "evil.example."), verb("unban", "evil.example"), (await list.announce(next, "stranger", now)).status, list.bans()]).toEqual([true, false, 200, []]);
    // A ban made while a world is read holds for that read too.
    let go = (): void => {};
    const gate = new Promise<void>((open) => (go = open));
    const slow = openDirectory(":memory:", async (address) => (await gate, read(address)));
    const told = slow.announce(one, "stranger", now);
    slow.ban("evil.example");
    go();
    expect([await told, slow.worlds()]).toEqual([refused, []]);
    slow.close();
  } finally {
    list.close();
    keeper.close();
  }
});

test("a wildcard domain fills a list at a page's row a world, never a world's; hidden rows hold none", async () => {
  const { catalog, took, scans } = traced();
  let evilUp = true;
  const read: ReadWorld = async (address) => (/\.(example|honest)\.org\//.test(address) || (evilUp && address.includes(".evil.example/")) ? { ...listing(reef)!, lists: [] } : null);
  const list = new ServerDirectory(() => catalog, read);
  const MINUTE = 60_000,
    DAY = 86_400_000,
    evil = (i: number) => `https://w${i}.evil.example/`,
    honest = (at: number, address = "https://play.honest.org/") => list.announce(address, "203.0.113.9", at);
  /** The tables the statements run since the last asking read whole. */
  const scanned = () => [...new Set(scans().map((sql) => / FROM (\w+)/.exec(sql)![1]))];
  let now = Date.now();
  // A host name has its sixteen. The next looks at no world's row but its own host's, and asked again at once looks at one key.
  for (let n = 0; n < 16; n++) await list.announce(`https://sixteen.example.org/${n}/`, `host ${n}`, now);
  const none = { status: 409, error: "A list takes 16 worlds a host name, and sixteen.example.org has them." };
  took();
  expect([await list.announce("https://sixteen.example.org/more/", "host", now), scanned()]).toEqual([none, ["pages"]]);
  expect([await list.announce("https://sixteen.example.org/more/", "host", now), took()]).toEqual([none, ["SELECT page FROM places WHERE address=?"]]);
  // One address at its 30 a minute, with a new name of one domain each time, until the list holds 4,096.
  const got = new Set<number>();
  for (let i = 0; i < 4080; i++) {
    if (i % 30 === 0) now += MINUTE + 1;
    if (i === 4000) took();
    got.add((await list.announce(evil(i), "198.51.100.7", now)).status);
    // A new world with room reads the pages, a row for each 45 worlds, and no table of a row a world.
    if (i === 4000) expect(scanned()).toEqual(["pages"]);
  }
  expect([[...got], list.worlds(now).length, list.day(now).pages]).toEqual([[200], 4096, Math.ceil(4096 / BATCH)]);
  // The next new world is told the list is full, and told again within 30 s with no look past its own key.
  const full = { status: 507, error: "Directory full." };
  expect([await honest(now), await honest(now), took().slice(-1)]).toEqual([full, full, ["SELECT page FROM places WHERE address=?"]]);
  // A day after the stranger stopped, search leaves its worlds out, and their rows still hold their places.
  evilUp = false;
  const later = now + DAY + MINUTE;
  expect([list.search(later).length, list.worlds(later).length, await honest(later)]).toEqual([0, 4096, full]);
  // Hidden worlds hold no place: with 100 hidden the honest world is listed.
  for (let i = 0; i < 100; i++) list.hide(evil(i));
  expect([(await honest(later + 31_000)).status, list.search(later + 31_000).map((w) => w.address)]).toEqual([200, ["https://play.honest.org/"]]);
  // Shown again they fill the list once more. A week after they were last read, the cascade forgets them as their pages come round.
  for (let i = 0; i < 100; i++) list.hide(evil(i), false);
  expect(await honest(later + 62_000, "https://new.honest.org/")).toEqual(full);
  let week = now + 7 * DAY + MINUTE;
  for (let batches = 0; batches < 200 && list.day(week).worlds > 17; batches++) week = Math.max(week, (await list.cascade(week))!);
  expect([(await honest(week, "https://new.honest.org/")).status, list.worlds(week).map((w) => w.address).filter((a) => a.includes("honest"))]).toEqual([200, ["https://new.honest.org/", "https://play.honest.org/"]]);
  expect([list.worlds(week).length, list.day(week).pages]).toEqual([18, 1]);
});

test("an address is at most 128 characters", () => {
  const long = (length: number) => `https://play.example.org/${"p".repeat(length - 26)}/`;
  expect([long(128).length, listingAddress(long(128)).href]).toEqual([128, long(128)]);
  for (const bad of [long(129), long(128).slice(0, -1) + "x", poison, undefined, "https://"]) expect(() => listingAddress(bad)).toThrow("in at most 128 characters");
});

test("a listed world is read while strangers hold all sixteen places", async () => {
  const held: (() => void)[] = [];
  let holding = false;
  const kept = (i: number) => `https://w${i}.example.net/`;
  const base = worlds({ [miami]: reef, ...Object.fromEntries(Array.from({ length: 65 }, (_, i) => [kept(i), reef])) });
  /** An address under slow.example.org takes the request and does not answer until let go; so does every address while `holding`. */
  const read: ReadWorld = (address) => (holding || address.includes("slow.") ? new Promise((done) => held.push(() => done(null))) : base.read(address));
  const list = openDirectory(":memory:", read);
  // Three minutes on, with no batch between, the listed worlds are offline, and an announcement has each read.
  const now = Date.now(),
    later = now + 180_000;
  for (const address of [miami, ...Array.from({ length: 65 }, (_, i) => kept(i))]) expect((await list.announce(address, address, now)).status).toBe(200);
  const slow = Array.from({ length: 16 }, (_, i) => list.announce(`https://slow.example.org/${i}/`, `stranger ${i}`, later));
  const busy = { status: 429, error: "Directory busy. Try again in a minute.", again: 60 };
  // The seventeenth stranger is told to wait, and the listed world is read as before.
  expect([held.length, await list.announce("https://new.example.org/", "another", later), (await list.announce(miami, "host", later)).status]).toEqual([16, busy, 200]);
  // The worlds a list holds have 64 places of their own.
  holding = true;
  const again = Array.from({ length: 65 }, (_, i) => list.announce(kept(i), `host ${i}`, later));
  expect([held.length, await again[64]]).toEqual([16 + 64, busy]);
  for (const go of held) go();
  expect([...new Set((await Promise.all([...slow, ...again.slice(0, 64)])).map((r) => r.status))]).toEqual([422]);
  // One requester's 31st in a minute is told when too, in the answer a world reads.
  holding = false;
  for (let i = 0; i < 30; i++) await list.announce(miami, "noisy", later);
  const res = await list.answer(post({ action: "announce", address: miami }), "noisy");
  expect([res.status, await res.json()]).toEqual([429, { error: "Too many announcements. Announce once a minute.", again: 60 }]);
  list.close();
});

test("a list that lost its memory reads a listed world no sooner, by its row", async () => {
  const { catalog, changes } = traced();
  const said: Record<string, Record<string, unknown>> = { [miami]: reef };
  const { read, reads } = worlds(said);
  const now = Date.now();
  expect((await new ServerDirectory(() => catalog, read).announce(miami, "host", now)).status).toBe(200);
  // Another object over the same store, as a Durable Object that slept: it reads no world and writes no row.
  let woken = new ServerDirectory(() => catalog, read),
    before = changes();
  expect([await woken.announce(miami, "host", now + 179_999), reads.length, changes() - before]).toEqual([{ status: 202, again: 900 }, 1, 0]);
  // Unread for three minutes it is offline, and its announcement has it read.
  expect([(await woken.announce(miami, "host", now + 180_000)).status, reads.length]).toEqual([200, 2]);
  // A batch that failed to read it is its last read too: 30 s go by before an announcement has it read again.
  delete said[miami];
  await woken.cascade(now + 240_000);
  await woken.cascade(now + 400_000);
  woken = new ServerDirectory(() => catalog, read);
  before = changes();
  expect([await woken.announce(miami, "host", now + 429_999), reads.length, changes() - before]).toEqual([{ status: 202, again: 60 }, 4, 0]);
  expect([(await woken.announce(miami, "host", now + 430_000)).status, reads.length]).toEqual([422, 5]);
});

test("a world is listed only by a list it names, and its own list asks nobody", async () => {
  expect(listsOf(["lists.example.net", "Lists.Example.net", "lists.example.net", 5, "bad name", "127.0.0.1", "[::1]"])).toEqual(["lists.example.net", "127.0.0.1", "[::1]"]);
  expect([listsOf(Array.from({ length: 20 }, (_, i) => `l${i}.example`)).length, listsOf("lists.example.net"), listsOf(undefined)]).toEqual([16, [], []]);
  const { read, reads } = worlds({ [miami]: reef }, ["lists.example.net"]);
  const list = openDirectory(":memory:", read);
  /** The world announced, by anyone, to the list as it is reached at `host`. */
  const to = (host: string) =>
    list.answer(new Request(`https://${host}/directory`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "announce", address: miami }) }), "anyone");
  // A list the world did not name does not list it, and says which list it is and which world.
  const no = await to("directory.example");
  expect([no.status, await no.json(), list.worlds()]).toEqual([422, { error: "This list is directory.example, and the world at https://play.example.org/miami/ does not ask to be listed there." }, []]);
  // That refusal is kept for that name of the list alone: the world's own announcement, to the name it gave, is read and listed.
  const yes = await to("lists.example.net");
  expect([yes.status, await yes.json(), reads]).toEqual([200, { ok: true, listed: true, again: 900 }, [miami, miami]]);
  list.close();
  // A world's own list asks nobody.
  const own = openDirectory(":memory:", worlds({ [miami]: reef }, []).read);
  expect((await own.announce(miami, "this world")).status).toBe(200);
  own.close();
});

test("words that are not words are nothing, and a long name is cut between characters", () => {
  expect([plain(poison), plain(["Reef"]), plain(true), plain(null), plain(7)]).toEqual(["", "", "", "", "7"]);
  const said = listing({ name: "x" + "😀".repeat(100), map: "Miami", players: 1, max: 10 })!;
  expect([Array.from(said.name).length, /[\ud800-\udbff]$/.test(said.name)]).toEqual([80, false]);
  expect([listing({ name: poison, map: "Miami", players: 1, max: 10 }), listing({ name: "Reef", map: "Miami", players: poison, max: 10 })]).toEqual([null, null]);
});

test("a world's announcement follows no redirect, and goes on whatever a list says", async () => {
  const got: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const { pathname } = new URL(req.url);
      got.push(`${req.method} ${pathname}`);
      if (pathname === "/moved") return new Response(null, { status: 307, headers: { location: "/inside" } });
      if (pathname === "/long") return Response.json({ error: "Too long to read.", pad: "x".repeat(8192) });
      if (pathname === "/endless") return new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(16_384).fill(32)) }));
      return Response.json({ ok: true, again: 300, heard: await req.json() });
    },
  });
  stops.push(() => void server.stop(true));
  const at = `http://127.0.0.1:${server.port}`;
  expect(await announceTo(`${at}/directory`, miami)).toEqual({ ok: true, again: 300, heard: { action: "announce", address: miami } });
  for (const path of ["moved", "long", "endless"]) await expect(announceTo(`${at}/${path}`, miami)).rejects.toThrow();
  // The redirect's target heard nothing.
  expect(got).toEqual(["POST /directory", "POST /moved", "POST /long", "POST /endless"]);
  // Replies that are no reply, one after another: each is followed by the next asking, a minute on.
  const replies: unknown[] = [{ error: poison }, { again: poison }, "text", 7, null, [poison], { error: "No." }];
  const waits: number[] = [],
    said: string[] = [];
  let asked = 0;
  const stop = announcing({ odd: async () => replies[asked++] }, (run, ms) => (waits.push(ms), asked < replies.length && setImmediate(run), () => {}), (line) => said.push(line));
  for (let i = 0; i < 50 && waits.length < replies.length; i++) await turn();
  stop();
  expect([asked, waits, said]).toEqual([replies.length, replies.map(() => 60_000), ["directory: odd does not list this world: No."]]);
});

test("the keeper's command prints nothing a list sends raw", () => {
  // CSI and OSC as one character each, an escape, and an override that turns the text around.
  const line = keptLine({ address: "https://a.example.org/\u001b[2J", name: "\u009b2J\u009b31mowned\u009d0;title\u009c", map: "‮online", players: 1, max: 2, online: true, featured: true });
  expect([line, /[\u0000-\u001f\u007f-\u009f‮]/.test(line)]).toEqual(['online  https://a.example.org/[2J  "2J31mowned0;title"  "online"  1/2  featured', false]);
  // Rows that are no rows print as empty ones.
  expect([null, 7, "text", { address: poison, name: { deep: "x" }, players: "9e999", max: [] }].map(keptLine)).toEqual(Array.from({ length: 4 }, () => 'away      ""  ""  NaN/NaN'));
});

test("no IPv4 address written as IPv6, nor one kept for documents, is read", () => {
  const inside = [
    "0:0:0:0:0:0:0:1", "[::1]", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "0:0:0:0:0:ffff:7f00:1", "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::a00:5", "64:ff9b:1::5db8:d822",
    "2002:7f00:1::", "2002:a00:5::", "fec0::1", "fd00:ec2::254", "ff02::1", "2001:db8::1", "198.18.0.1", "198.19.255.255", "192.0.2.1", "198.51.100.7", "203.0.113.9", "192.0.0.1", "1:2:3", "1::2::3",
  ];
  for (const ip of inside) expect([ip, privateAddress(ip)]).toEqual([ip, true]);
  // The same forms holding a public address, and the addresses beside those ranges.
  for (const ip of ["::ffff:5db8:d822", "64:ff9b::5db8:d822", "2002:5db8:d822::1", "2001:4860:4860::8888", "198.17.255.255", "198.20.0.1", "192.0.1.1", "203.0.112.9"]) expect([ip, privateAddress(ip)]).toEqual([ip, false]);
});

const DAY = 86_400_000;
/** A ledger of day 20,000 at `at`, with what it has spent. */
const ledger = (at: number, part: Partial<Spent> = {}): Spent => ({ day: 20_000, at, asked: 0, wakes: 0, written: 0, read: 0, reads: 0, batches: 0, ...part });

test("the next batch is the page read longest ago, with the sparse pages that fit beside it", () => {
  const page = (page: number, read: number, held = BATCH, doubt = false): Turn => ({ page, read, held, doubt });
  // 2,000 worlds on a free plan's figures: 45 pages, a batch each 6.48 s.
  const full = Array.from({ length: 45 }, (_, i) => page(i + 1, 1_000_000 + ((i * 7) % 45) * 6480)),
    pace = paceOf(2000, FREE, null, 0, full.length);
  expect(nextBatch([], pace)).toBeNull();
  // The oldest, whatever its number, a step after the newest was read. A full page is a batch by itself.
  expect([Math.round(pace.every), nextBatch(full, pace)]).toEqual([6480, { pages: [1], at: 1_000_000 + 44 * 6480 + pace.cycle / 45 }]);
  expect(nextBatch(full.filter((t) => t.page !== 1), pace)!.pages).toEqual([14]);
  // Sparse pages are read together while their worlds fit one batch, oldest first, and the batch makes them one.
  const sparse = [page(1, 5000, 20), page(2, 1000, 10), page(3, 3000, 15), page(4, 2000, 30), page(5, 4000, 1)];
  expect(nextBatch(sparse, pace)!.pages).toEqual([2, 4]);
  expect(nextBatch(sparse.filter((t) => t.page !== 4), pace)!.pages).toEqual([2, 3, 5]);
  // A page in doubt takes its turn as if read half a cycle earlier: this one, read 65 s after the oldest, before it.
  const doubted = full.map((t) => (t.page === 41 ? { ...t, doubt: true } : t));
  expect([Math.round(pace.cycle / 2000), (full[40]!.read - full[0]!.read) / 1000, nextBatch(doubted, pace)!.pages, nextBatch(full, pace)!.pages]).toEqual([146, 64.8, [41], [1]]);
  // A small list has batches to spare: its page in doubt comes round in half a minute, not a minute.
  const small = paceOf(10, FREE);
  expect([nextBatch([page(1, 0, 10)], small)!.at, nextBatch([page(1, 0, 10, true)], small)!.at]).toEqual([60_000, 30_000]);
});

test("a list's pace follows its size and its day's allowance", () => {
  /** Seconds: every world read once, a world's tolerance, a listed world's wait and a reader's. */
  const seconds = (worlds: number, budget = FREE) => {
    const p = paceOf(worlds, budget);
    return [Math.round(p.cycle / 1000), Math.round(p.tolerance / 1000), p.again, p.reader];
  };
  // A free plan: a small list is read through each minute, and 2,000 worlds in under five. A world is online for three cycles, ten minutes at least at that size.
  expect([10, 200, 400, 1000, 2000, 4096].map((n) => seconds(n))).toEqual([[60, 180, 900, 60], [60, 180, 1728, 60], [60, 180, 3456, 60], [149, 600, 8640, 149], [292, 875, 17_280, 292], [596, 1788, 21_600, 596]]);
  // What five dollars include has fewer wake-ups than the free plan, so the cascade is no faster until more are bought.
  expect([10, 200, 2000].map((n) => seconds(n, PAID))).toEqual([[60, 180, 900, 60], [60, 180, 5185, 60], [292, 875, 21_600, 292]]);
  expect([200, 2000, 4096].map((n) => seconds(n, budgetOf("paid wakes=255555")))).toEqual([[60, 180, 900, 60], [84, 600, 6762, 84], [173, 600, 13_849, 173]]);
  // A machine of one's own is bounded by the reads it makes at once.
  expect([10, 2000, 4096].map((n) => seconds(n, OWN))).toEqual([[60, 180, 900, 60], [60, 180, 900, 60], [65, 600, 900, 65]]);
  // The setting: a plan's name, figures, or both; anything else is the free plan's.
  expect([budgetOf(undefined), budgetOf("FREE"), budgetOf("nonsense wakes=many requests=-5 batch=9"), budgetOf("paid"), budgetOf("own")]).toEqual([FREE, FREE, FREE, PAID, OWN]);
  expect(budgetOf("paid, wakes=255555 atOnce=200")).toEqual({ ...PAID, wakes: 255_555, atOnce: 64 });
  // The day those sums come to at 2,000 worlds, each under the free plan's figure.
  const day = dayOf(2000, FREE);
  expect([Math.round(day.batches), Math.round(day.announces), Math.round(day.wakes), Math.round(day.written), Math.round(day.duration), Math.round(day.readers)]).toEqual([13_333, 10_000, 23_333, 40_000, 11_059, 90_000]);
  expect([day.wakes < FREE.wakes, day.written < FREE.written, day.duration < FREE.duration]).toEqual([true, true, true]);
});

test("a day that runs ahead of its allowance slows the list, and one that keeps to it does not", () => {
  const noon = 20_000 * DAY + DAY / 2;
  // By the meter shortest of it: half spent by noon is on pace, three quarters is half the pace, nine tenths a fifth.
  expect([{ written: 50_000 }, { written: 75_000 }, { asked: 90_000, written: 75_000 }, { wakes: 20_000, read: 4_000_000 }].map((part) => +slowOf(FREE, ledger(noon, part), noon).toFixed(6))).toEqual([1, 2, 5, 2.5]);
  // Another day's ledger slows nothing, and nor does a machine that meters nothing.
  expect([slowOf(FREE, ledger(noon, { written: 99_999 }), noon + DAY), slowOf(OWN, ledger(noon, { written: 1e9 }), noon), slowOf(FREE, null, noon)]).toEqual([1, 1, 1]);
  // Slowed, the cascade, a reader and a listed world all wait longer, each within its limits, and a world stays online for longer.
  const calm = paceOf(2000, FREE),
    tight = paceOf(2000, FREE, ledger(noon, { written: 75_000 }), noon),
    ratio = (name: "every" | "cycle" | "tolerance") => +(tight[name] / calm[name]).toFixed(6);
  expect([ratio("every"), ratio("cycle"), ratio("tolerance"), tight.reader, tight.again, tight.slow]).toEqual([2, 2, 2, 583, 21_600, 2]);
  expect([paceOf(10, FREE, ledger(noon, { asked: 75_000 }), noon).reader, paceOf(10, FREE, ledger(noon, { asked: 75_000 }), noon).again]).toEqual([120, 900]);
  // With nothing left the next batch waits for the next day, and readers and worlds are told the most a list says.
  const gone = paceOf(2000, FREE, ledger(noon, { wakes: 100_000 }), noon);
  expect([gone.slow, Math.round(gone.every - calm.every), gone.reader, gone.again]).toEqual([Infinity, DAY / 2, 900, 21_600]);
});

/** A list of `count` worlds at `at(i)`, all announced at `now`, with the worlds its reads find and the reads it made. */
async function listed(count: number, now: number, catalog?: Catalog, budget = OWN) {
  const at = (i: number) => `https://h${Math.floor(i / 16)}.example.org/w${String(i % 16).padStart(2, "0")}/`;
  const said: Record<string, Record<string, unknown>> = Object.fromEntries(Array.from({ length: count }, (_, i) => [at(i), { ...reef, name: `World ${i}` }]));
  const { read, reads } = worlds(said);
  const kept = catalog ? null : openDirectory(":memory:", read, budget);
  const list: ServerDirectory = kept ?? new ServerDirectory(() => catalog!, read, budget);
  for (let i = 0; i < count; i++) expect((await list.announce(at(i), `host ${i}`, now)).status).toBe(200);
  reads.length = 0;
  return { list, at, said, reads, close: () => kept?.close() };
}
/** What a list answers a GET at `now`: its rows and its headers. */
const got = async (list: ServerDirectory, now: number, path = "/directory") => {
  const res = await list.answer(new Request(`https://directory.example${path}`), "player", now);
  return { status: res.status, rows: (await res.json()) as { address: string; online: boolean; seen: number }[], again: res.headers.get(AGAIN_HEADER), cache: res.headers.get("cache-control"), exposed: res.headers.get("access-control-expose-headers") };
};

test("a batch reads the page longest unread and writes its one row", async () => {
  const { catalog, took, changes } = traced();
  const now = Date.now();
  const { list, at, reads } = await listed(100, now, catalog);
  // A hundred worlds are three pages, read through once a minute: a batch each twenty seconds.
  expect([list.day(now).pages, list.due(now)]).toEqual([3, now + 20_000]);
  expect(await list.cascade(now + 19_999)).toBe(now + 20_000);
  took();
  const before = changes();
  expect(await list.cascade(now + 20_000)).toBe(now + 40_000);
  // The first page's 45 worlds, and no other, each once.
  expect([reads.length, [...reads].sort()]).toEqual([BATCH, Array.from({ length: BATCH }, (_, i) => at(i)).sort()]);
  const ran = took();
  expect([changes() - before, ran.filter((sql) => /^(INSERT|UPDATE|DELETE)/.test(sql)).map((sql) => sql.slice(0, 17)), ran.some((sql) => sql.includes("places"))]).toEqual([1, ["INSERT INTO pages"], false]);
  // The rows a GET then gives are as that batch wrote them, and the other pages' as their announcements did.
  const { rows } = await got(list, now + 20_000);
  expect([rows.length, rows.filter((w) => w.seen === now + 20_000).length, rows.every((w) => w.online)]).toEqual([100, BATCH, true]);
  // The second and third follow, and then the first again: every world within the minute.
  for (const due of [40_000, 60_000, 80_000]) expect(await list.cascade(now + due)).toBe(now + due + 20_000);
  expect([reads.length, new Set(reads.slice(0, 100)).size, reads.slice(100).every((a) => reads.indexOf(a) < BATCH)]).toEqual([145, 100, true]);
  // The list's own account of it.
  expect(list.day(now + 80_000)).toMatchObject({ worlds: 100, pages: 3, batches: 4, reads: 245, cycle: 60_000, tolerance: 180_000 });
});

test("one failed read leaves a world online, and its page comes round sooner", async () => {
  const now = Date.now();
  const { list, at, said, reads, close } = await listed(2, now);
  const tampa = said[at(1)]!;
  delete said[at(1)];
  // The batch a minute on cannot read it. It is still online, and the next batch is in half a minute.
  expect(await list.cascade(now + 60_000)).toBe(now + 90_000);
  expect((await got(list, now + 60_000)).rows.map((w) => [w.address, w.online, w.seen - now])).toEqual([[at(0), true, 60_000], [at(1), true, 0]]);
  // It answers again, and is as any other: read then, and next a minute later.
  said[at(1)] = tampa;
  expect(await list.cascade(now + 90_000)).toBe(now + 150_000);
  expect([reads, (await got(list, now + 90_000)).rows.map((w) => [w.online, w.seen - now])]).toEqual([[at(0), at(1), at(0), at(1)], [[true, 90_000], [true, 90_000]]]);
  close();
});

test("an unreachable world goes offline, is tried at a widening wait for a week, and is found when it returns", async () => {
  const now = Math.floor(Date.now() / DAY) * DAY;
  const { list, at, said, reads, close } = await listed(2, now);
  const tampa = said[at(1)]!;
  delete said[at(1)];
  /** Runs each batch as it falls due until `until`: the minutes from `now` at which the lost world was read. */
  const tried = async (from: number, until: number) => {
    const minutes: number[] = [];
    for (let batch = list.due(from)!; batch <= until; ) {
      const next = (await list.cascade(batch))!;
      if (reads.splice(0).includes(at(1))) minutes.push((batch - now) / 60_000);
      batch = next;
    }
    return minutes;
  };
  // Three minutes after its last good read it is offline: for a keeper and in what a GET gives.
  expect(list.worlds(now + 179_999)[1]).toMatchObject({ address: at(1), online: true });
  const first = await tried(now, now + 20 * 60_000);
  expect((await got(list, now + 20 * 60_000)).rows.map((w) => w.online)).toEqual([true, false]);
  // Read each minute while it counts as online, with the half minute after its first failure, then after half the time it has been gone.
  expect(first).toEqual([1, 1.5, 2.5, 3.5, 5.5, 8.5, 13.5]);
  // From two hours gone it is tried once an hour: a week has under 170 such reads, where a read a minute would be 10,080.
  const day = await tried(now + 20 * 60_000, now + DAY);
  expect([day.slice(0, 5), day.length, day.slice(-2).map((m, i, last) => (i ? m - last[0]! : 0))]).toEqual([[20.5, 31.5, 47.5, 71.5, 107.5], 27, [0, 60]]);
  // It returns after six days, and is online again within the hour with no announcement, listed since it first was.
  await tried(now + DAY, now + 6 * DAY);
  said[at(1)] = tampa;
  expect((await tried(now + 6 * DAY, now + 6 * DAY + 62 * 60_000)).length).toBeGreaterThan(1);
  expect(list.worlds(now + 6 * DAY + 62 * 60_000).map((w) => [w.online, w.since - now])).toEqual([[true, 0], [true, 0]]);
  // Gone for good, it is out of search after a day, and after a week its row is gone.
  delete said[at(1)];
  const lost = now + 6 * DAY + 62 * 60_000;
  await tried(lost, lost + 2 * DAY);
  expect([list.search(lost + 2 * DAY).length, list.worlds(lost + 2 * DAY).length]).toEqual([1, 2]);
  await tried(lost + 2 * DAY, lost + 7 * DAY + 2 * 3_600_000);
  expect(list.worlds(lost + 7 * DAY + 2 * 3_600_000).map((w) => w.address)).toEqual([at(0)]);
  close();
});

test("a world that answers and no longer asks to be listed, or no longer names the list, leaves at once", async () => {
  const now = Date.now();
  const quiet = "https://quiet.example.org/",
    moved = "https://moved.example.org/",
    own = "https://own.example.org/",
    stays = "https://stays.example.org/";
  /** What each world's read gives: null for one that does not answer. */
  const said: Record<string, Awaited<ReturnType<ReadWorld>>> = Object.fromEntries([quiet, moved, own, stays].map((a) => [a, { ...listing(reef)!, lists: ["directory.example"] }]));
  const list = openDirectory(":memory:", async (address) => said[address] ?? null);
  for (const a of [quiet, moved, stays]) expect((await list.announce(a, a, now, "directory.example")).status).toBe(200);
  // Its own list asks nobody, so a world on it names no list.
  expect((await list.announce(own, own, now)).status).toBe(200);
  said[quiet] = UNLISTED;
  said[moved] = { ...listing(reef)!, lists: ["lists.example.net"] };
  said[own] = { ...listing(reef)!, lists: [] };
  said[stays] = null;
  await list.cascade(now + 60_000);
  // The one that does not answer is still online, and the two that answered otherwise are gone with no wait.
  expect(list.worlds(now + 60_000).map((w) => [w.address, w.online])).toEqual([[own, true], [stays, true]]);
  // An announcement finds the same: a world long unread that answers it no longer asks is forgotten, not kept offline.
  said[own] = UNLISTED;
  expect([await list.announce(own, own, now + 600_000), list.worlds(now + 600_000).map((w) => w.address)]).toEqual([{ status: 422, error: "No world that asks to be listed answers at that address." }, [stays]]);
  list.close();
});

test("a store that refuses a write leaves the list answering, and the cascade rests and goes on", async () => {
  const { catalog, changes } = traced();
  let refusing = false;
  /** The store with its day's rows written: it reads as before. */
  const store: Catalog = { run: (sql, ...values) => (refusing && /^(INSERT|UPDATE|DELETE)/.test(sql) ? (() => { throw Error("rows written: none left"); })() : catalog.run(sql, ...values)), all: catalog.all };
  const now = Date.now();
  const { list, at, said, reads } = await listed(50, now, store);
  refusing = true;
  const before = changes();
  // The batch reads its worlds and cannot write them: it says so by throwing, and the list rests five minutes.
  await expect(list.cascade(now + 30_000)).rejects.toThrow("none left");
  expect([reads.length, list.due(now + 30_000), await list.cascade(now + 60_000), reads.length]).toEqual([BATCH, now + 330_000, now + 330_000, BATCH]);
  // A GET goes on with what the list has, and a keeper's look too. An announcement of a new world is the list's own fault.
  const { status, rows, again } = await got(list, now + 60_000);
  expect([status, rows.length, again, list.worlds(now + 60_000).length]).toEqual([200, 50, "60", 50]);
  said["https://new.example.org/"] = reef;
  const res = await list.answer(post({ action: "announce", address: "https://new.example.org/" }), "host", now + 60_000);
  expect([res.status, await res.json(), changes() - before]).toEqual([503, { error: "The list is resting. Try again later." }, 0]);
  // A listed world's announcement needs no row, and is answered as ever.
  expect(await list.announce(at(7), "host 7", now + 60_000)).toEqual({ status: 202, again: 900 });
  // The store takes rows again: after its rest the cascade reads on, and no world was lost or doubled.
  refusing = false;
  expect(await list.cascade(now + 330_000)).toBe(now + 360_000);
  for (let next = now + 360_000; next < now + 480_000; ) next = (await list.cascade(next))!;
  expect([list.worlds(now + 480_000).length, new Set(list.worlds(now + 480_000).map((w) => w.address)).size, list.search(now + 480_000).every((w) => w.online)]).toEqual([50, 50, true]);
});

test("a list whose day's allowance is spent tells readers and worlds to wait, and reads on the next day", async () => {
  // Noon of a day, on figures small enough to spend: 10,000 wake-ups.
  const noon = 20_000 * DAY + DAY / 2,
    budget = budgetOf("wakes=10000");
  const { list, at, close } = await listed(10, noon, undefined, budget);
  expect([(await got(list, noon)).again, (await list.announce(at(1), "host 1", noon)).again, list.due(noon)]).toEqual(["60", 900, noon + 60_000]);
  // Its host counts 7,500 wake-ups by noon: ahead of the day, so everything waits twice as long. A world hears of it within half a minute.
  list.spend({ wakes: 7500 });
  const tight = await got(list, noon);
  expect([tight.again, tight.cache, tight.exposed, (await list.announce(at(1), "host 1", noon + 31_000)).again, list.due(noon)]).toEqual(["120", "public, max-age=120", AGAIN_HEADER, 1727, noon + 120_000]);
  // All of them spent: the list answers a GET with what it has, says to come back in a quarter of an hour, and reads again at midnight.
  list.spend({ wakes: 2500 });
  const spent = await got(list, noon);
  expect([spent.status, spent.rows.length, spent.again, (await list.announce(at(1), "host 1", noon + 62_000)).again, await list.cascade(noon + 3_600_000)]).toEqual([200, 10, "900", 21_600, noon + DAY / 2]);
  expect(list.day(noon)).toMatchObject({ wakes: 10_000, slow: Infinity });
  // The next day starts a new ledger.
  const morning = noon + DAY / 2 + 60_000;
  expect([await list.cascade(morning), list.day(morning).wakes, (await got(list, morning)).again]).toEqual([morning + 60_000, 0, "60"]);
  close();
});

test("an announcement from a listed world costs no read and no row, and a new world is read at once", async () => {
  const { catalog, took, changes } = traced();
  const now = Date.now();
  const { list, at, said, reads } = await listed(60, now, catalog);
  took();
  const before = changes();
  // A world the list holds and found online: its place and its page are looked at, and nothing else is done.
  expect(await list.announce(at(3), "host 3", now + 31_000)).toEqual({ status: 202, again: 900 });
  expect([reads.length, changes() - before, took()]).toEqual([0, 0, ["SELECT page FROM places WHERE address=?", "SELECT read,doubt,worlds FROM pages WHERE page=?", "SELECT page,read,held,open,doubt FROM pages WHERE held>0"]]);
  // Again within half a minute, the list's size is not looked at either.
  await list.announce(at(4), "host 4", now + 32_000);
  expect(took()).toEqual(["SELECT page FROM places WHERE address=?", "SELECT read,doubt,worlds FROM pages WHERE page=?"]);
  // A new world is read before it is answered, and written as its place and its page: two rows.
  const fresh = "https://fresh.example.org/";
  said[fresh] = reef;
  expect(await list.announce(fresh, "fresh", now + 33_000)).toEqual({ status: 200, listed: true, again: 900 });
  expect([reads, changes() - before, (await got(list, now + 33_000)).rows.length]).toEqual([[fresh], 2, 61]);
});

test("a list on Bun reads its worlds again by a timer, and the timer stops with the list", async () => {
  const waits: { run: () => void; ms: number; live: boolean }[] = [];
  const later = (run: () => void, ms: number) => {
    const wait = { run, ms, live: true };
    waits.push(wait);
    return () => void (wait.live = false);
  };
  /** The newest wait comes to its end, `ms` on. */
  const fire = async (ms: number) => {
    clock += ms;
    waits.at(-1)!.run();
    await turn();
  };
  let clock = Date.now();
  const said: Record<string, Record<string, unknown>> = { [miami]: { ...reef } };
  const { read, reads } = worlds(said);
  // A world's own list, as the server makes it (server/main.ts): a list's file, and its cascade started beside it.
  const list = openDirectory(":memory:", read);
  const stop = cascading(list, later, () => clock);
  // It looks at once, and with no world it looks again in a quarter of a minute.
  await fire(0);
  expect(waits.map((w) => w.ms)).toEqual([0, 15_000]);
  await list.announce(miami, "this world", clock);
  // The world's batch is due a minute after its announcement. The timer looks each quarter of a minute, and waits no longer than to the batch.
  for (const ms of [15_000, 15_000, 20_000]) await fire(ms);
  expect([waits.slice(2).map((w) => w.ms), reads]).toEqual([[15_000, 15_000, 10_000], [miami]]);
  said[miami]!.players = 7;
  await fire(10_000);
  expect([reads, list.search(clock)[0], waits.at(-1)!.ms]).toMatchObject([[miami, miami], { players: 7, seen: clock }, 15_000]);
  // Stopped, its wait is called off, and one that fires anyway reads nothing and leads to no more.
  stop();
  const stopped = waits.length;
  expect(waits.at(-1)!.live).toBe(false);
  await fire(60_000);
  expect([waits.length, reads.length]).toEqual([stopped, 2]);
  list.close();
  // A list's own host starts the same timer, and stops it as it stops.
  const served = serveDirectory(":memory:", { port: 0, readFrom: read, later });
  expect([waits.length, waits.at(-1)!.live]).toEqual([stopped + 1, true]);
  served.stop();
  expect(waits.at(-1)!.live).toBe(false);
});

test("a GET says when to ask again, to a page of any site, and may be kept that long", async () => {
  const now = Date.now();
  const { list, close } = await listed(3, now);
  const res = await list.answer(new Request("https://directory.example/directory", { headers: { origin: "https://any-site.example" } }), "player", now);
  expect(Object.fromEntries(["content-type", AGAIN_HEADER, "cache-control", "access-control-allow-origin", "access-control-expose-headers"].map((name) => [name, res.headers.get(name)]))).toEqual({
    "content-type": "application/json;charset=utf-8",
    [AGAIN_HEADER]: "60",
    "cache-control": "public, max-age=60",
    "access-control-allow-origin": "*",
    "access-control-expose-headers": AGAIN_HEADER,
  });
  // The worlds online have the same, and an empty list too. A refusal is kept by nobody.
  const live = await got(list, now, "/worlds.json");
  expect([live.again, live.cache, live.rows.length, (await got(openDirectory(":memory:"), now)).again]).toEqual(["60", "public, max-age=60", 3, "60"]);
  expect((await list.answer(post({ action: "update" }), "host")).headers.get("cache-control")).toBe("no-store");
  close();
});

test("the keeper's command says what the day has spent and the list's pace", async () => {
  const file = join(scratch, "day.sqlite");
  const { read } = worlds({ [miami]: reef });
  const list = openDirectory(file, read);
  const now = Date.now();
  await list.announce(miami, "host", now);
  await list.cascade(now + 60_000);
  expect(dayLine(list.day(now + 60_000))).toBe(
    "today   1 worlds in 1 pages: 1 batches, 2 reads of worlds, 0 wake-ups, 0 requests, 0 rows written, 0 rows read\npace    every world in 60 s, batches 0.703 s apart at least, online for 180 s; a world announces each 900 s, a reader asks each 60 s; slowed 1.00 times",
  );
  // A day that is no day prints as an empty one.
  expect(dayLine(null).split("\n")[0]).toBe("today   NaN worlds in NaN pages: NaN batches, NaN reads of worlds, NaN wake-ups, NaN requests, NaN rows written, NaN rows read");
  list.close();
  const run = Bun.spawn([process.execPath, "server/directory.ts", file, "day"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  expect([(await new Response(run.stdout).text()).split("\n")[0]!.slice(0, 44), await run.exited]).toEqual(["today   1 worlds in 1 pages: 1 batches, 2 re", 0]);
});
