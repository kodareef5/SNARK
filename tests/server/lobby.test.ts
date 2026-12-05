// The lobby site: its list's states, order, waits and kept answers (client/core/lobby.ts), its table of worlds
// (client/core/lobby-table.ts), its sample lobbies (client/core/lobby-samples.ts), and what its build writes (tools/site.ts).

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { worldUrl } from "../../client/core/address.ts";
import { PEAKS_MOST, listingsOf, type Listing } from "../../client/core/directories.ts";
import { FAILED_WAIT_MOST, KEPT_GOOD_MS, agoWords, eachDrawn, featuredFirst, hasRoom, hourWords, keptOf, keptRead, lobby, lobbyOf, lobbyTotals, peaksRead, playTarget, releaseBehind, spanWords, waitAgain } from "../../client/core/lobby.ts";
import { SAMPLES, sampleAnswers, sampleNamed, type Sample } from "../../client/core/lobby-samples.ts";
import { COLUMNS, COLUMNS_NARROW, COLUMNS_WIDE, PAGE_ROWS, VIEW, columnsOf, hashOf, matching, pageOf, sortedBy, tableOf, viewOf, type Column, type View } from "../../client/core/lobby-table.ts";
import { filmFor, filmType } from "../../client/core/poster-film.ts";
import { ABOUT_MAX, READ_AGAIN, TAGS_MAX } from "../../shared/listing.ts";
import { WIKI_FILE_MOST, buildSite, changelogBlock, fill, siteOf, sourceOf, wikiTakes, type Built } from "../../tools/site.ts";
import { FILM_MOST, FPS, filmTimes, loopFilter } from "../../tools/title/film.ts";

const ROOT = resolve(import.meta.dir, "../..");

/** A list's row for a world at `host`, online and open unless `more` says otherwise. */
const row = (host: string, more: Record<string, unknown> = {}) => ({
  address: `https://${host}.example.org/`, name: host, map: "Miami", mapId: "core:miami", version: "0.0.19", players: 1, max: 10,
  password: false, pve: false, about: "", discord: "", tags: {}, online: true, featured: false, since: 0, peaks: [], ...more,
});
const names = (worlds: readonly { name: string }[]) => worlds.map((w) => w.name);

test("a list's row that cannot be read is left out, and the rows beside it are kept", () => {
  const poison: unknown = JSON.parse('{"toString":1}');
  const thrown = Object.defineProperty(row("thrown"), "name", { enumerable: true, get: () => { throw Error("no name"); } });
  const got = listingsOf([
    row("reef"),
    // Words and counts that are neither text nor number, an address no browser's URL reads, and a row that throws when read.
    row("odd", { name: poison }),
    row("count", { players: poison }),
    row("most", { max: poison }),
    row("puny", { address: "https://xn--a.example.org/" }),
    thrown,
    row("mixed", { address: "https://MIXED.example.org/a/../b" }),
    row("pier"),
  ]);
  // An address is kept as a browser reads it.
  expect(got.map((w) => [w.name, w.address])).toEqual([["reef", "https://reef.example.org/"], ["mixed", "https://mixed.example.org/b/"], ["pier", "https://pier.example.org/"]]);
});

test("the lobby is loading until the lists were asked, and unreachable when none answered", () => {
  expect(lobby(undefined)).toEqual({ state: "loading", worlds: [] });
  expect(lobby([null, null])).toEqual({ state: "unreachable", worlds: [] });
});

test("the lobby is open with a world that has room, full when none has, and empty with none online", () => {
  const open = lobby([[row("reef"), row("pier", { players: 10 })]]);
  expect([open.state, names(open.worlds)]).toEqual(["open", ["pier", "reef"]]);
  const full = lobby([[row("reef", { players: 10 }), row("away", { online: false })]]);
  expect([full.state, names(full.worlds)]).toEqual(["full", ["reef"]]);
  expect(lobby([[row("away", { online: false })]])).toEqual({ state: "empty", worlds: [] });
  expect([lobby([[]]).state, lobby([]).state, lobby(["nonsense"]).state]).toEqual(["empty", "empty", "empty"]);
});

test("two lists merge into one with each world once, and the lobby goes on when one list is down", () => {
  const one = [row("reef", { online: false }), row("pier", { players: 4 })];
  const two = [row("reef", { players: 7 }), row("dune")];
  const merged = lobby([one, null, two]);
  expect([merged.state, merged.worlds.map((w) => [w.name, w.players])]).toEqual(["open", [["reef", 7], ["pier", 4], ["dune", 1]]]);
});

test("featured worlds come first, then the worlds with the most players", () => {
  const { worlds } = lobby([[row("quiet"), row("busy", { players: 9 }), row("ours", { featured: true }), row("ours-two", { featured: true, players: 3 })]]);
  expect(names(worlds)).toEqual(["ours-two", "ours", "busy", "quiet"]);
  expect(names(featuredFirst([{ name: "a" }, { name: "b", featured: true }, { name: "c" }]))).toEqual(["b", "a", "c"]);
});

test("Play goes to the first featured world with room that asks no password", () => {
  const { worlds } = lobby([[row("locked", { featured: true, password: true, players: 5 }), row("packed", { featured: true, players: 10 }), row("ours", { featured: true, players: 2 }), row("dune")]]);
  expect([names(worlds), playTarget(worlds)?.name]).toEqual([["packed", "locked", "ours", "dune"], "ours"]);
  expect(playTarget(lobby([[row("locked", { featured: true, password: true }), row("packed", { featured: true, players: 10 })]]).worlds)).toBeUndefined();
});

test("a world nobody featured never takes Play, whatever count and name it gives itself", () => {
  const loud = row("official", { name: "SNARK Official", players: 9999, max: 10000 });
  expect(playTarget(lobby([[loud, row("dune")]]).worlds)).toBeUndefined();
  const { worlds } = lobby([[loud, row("ours", { featured: true })]]);
  expect([names(worlds), playTarget(worlds)?.name]).toEqual([["ours", "SNARK Official"], "ours"]);
});

test("a row that cannot be drawn is left out, and the rest are drawn", () => {
  // The list's check takes this address and a browser's URL refuses it.
  const bad = { ...row("bad"), address: "https://xn--a.example.org/" };
  expect(() => worldUrl(bad.address, "https://lobby.example.org/")).toThrow();
  const got = lobby([[row("reef"), bad, row("dune")]]);
  expect([got.state, names(got.worlds)]).toEqual(["open", ["dune", "reef"]]);
  expect(lobby([[bad]]).state).toBe("empty");
  const drawn = eachDrawn(["reef", "bad", "dune"], (name) => {
    if (name === "bad") throw new Error("no card");
    return name.toUpperCase();
  });
  expect(drawn).toEqual(["REEF", "DUNE"]);
});

test("the totals are the worlds online and the survivors on them", () => {
  const { worlds } = lobby([[row("reef", { players: 4 }), row("dune", { players: 0 }), row("away", { online: false, players: 9 })]]);
  expect(lobbyTotals(worlds)).toEqual({ worlds: 2, survivors: 4 });
  expect(lobbyTotals([])).toEqual({ worlds: 0, survivors: 0 });
});

test("a release is behind when it is older than the newest, and a world that names none is not", () => {
  expect([releaseBehind("1.2.3", "1.2.4"), releaseBehind("1.2.9", "1.2.10"), releaseBehind("1.9.9", "2.0.0")]).toEqual([true, true, true]);
  expect([releaseBehind("1.2.4", "1.2.4"), releaseBehind("1.3.0", "1.2.4"), releaseBehind("", "1.2.4"), releaseBehind("1.2.3", "")]).toEqual([false, false, false, false]);
});

test("a listing's peaks read as a day of hours, with the day's peak, when it was and how many hours were heard", () => {
  expect([peaksRead([]), peaksRead([-1, -1])]).toEqual([undefined, undefined]);
  const read = peaksRead([3, -1, 7, 7, 2])!;
  expect(read.hours.length).toBe(PEAKS_MOST);
  // An hour before the list knew the world is null, an hour unheard -1, and the latest of two equal peaks is the peak.
  expect([read.hours.slice(-6), read.most, read.mostAgo, read.heard]).toEqual([[null, 3, -1, 7, 7, 2], 7, 1, 4]);
  expect(peaksRead([0])).toMatchObject({ most: 0, mostAgo: 0, heard: 1 });
  expect(peaksRead(Array.from({ length: PEAKS_MOST }, (_, hour) => hour))).toMatchObject({ most: PEAKS_MOST - 1, mostAgo: 0, heard: PEAKS_MOST });
});

test("a span of time and an hour of the peaks are said in a person's words", () => {
  const MINUTE = 60_000, HOUR = 60 * MINUTE;
  expect([spanWords(20_000), spanWords(MINUTE), spanWords(20 * MINUTE), spanWords(3 * HOUR + 5), spanWords(47 * HOUR), spanWords(12 * 24 * HOUR), spanWords(-5)]).toEqual([
    "under a minute", "1 minute", "20 minutes", "3 hours", "47 hours", "12 days", "under a minute",
  ]);
  expect([hourWords(0), hourWords(1), hourWords(5)]).toEqual(["this hour", "1 hour ago", "5 hours ago"]);
});

test("?test in a page's address names a sample, and a name nobody knows is the varied one", () => {
  expect([sampleNamed(""), sampleNamed("?test"), sampleNamed("?test=many"), sampleNamed("?a=1&test=full"), sampleNamed("?test=nonsense"), sampleNamed("?test=&a=1"), sampleNamed("?testing=1")]).toEqual([
    undefined, "varied", "many", "full", "varied", "varied", undefined,
  ]);
});

const NOW = Date.UTC(2026, 0, 1);
const sampled = (sample: Sample) => lobby(sampleAnswers(sample, "1.2.4", NOW));

test("each sample lobby shows its case, and no sample row is one a list could not send", () => {
  expect(SAMPLES.map((sample) => [sample, sampled(sample).state])).toEqual([
    ["varied", "open"], ["one", "open"], ["many", "open"], ["2000", "open"], ["full", "full"], ["empty", "empty"], ["stale", "open"], ["down", "unreachable"], ["loading", "loading"],
  ]);
  for (const sample of SAMPLES) {
    const sent = (sampleAnswers(sample, "1.2.4", NOW) ?? []).flatMap((rows) => rows ?? []) as { online: boolean }[];
    expect([sample, sampled(sample).worlds.length]).toEqual([sample, sent.filter((w) => w.online).length]);
  }
  expect(sampled("one").worlds.length).toBe(1);
  // Enough worlds to scroll through; the samples are free to grow.
  expect(sampled("many").worlds.length).toBeGreaterThanOrEqual(30);
});

test("the varied sample stretches each thing a listing holds", () => {
  const { worlds } = sampled("varied");
  const cases: Record<string, (w: Listing) => boolean> = {
    "a name of 80 characters with no space": (w) => w.name.length === 80 && !w.name.includes(" "),
    "a blurb at its limit": (w) => w.about.length === ABOUT_MAX,
    "as many tags as a listing takes": (w) => Object.keys(w.tags).length === TAGS_MAX,
    "no blurb, tags, release, history or listing date": (w) => !w.about && !Object.keys(w.tags).length && !w.version && !w.peaks.length && w.since === 0,
    "a password": (w) => w.password,
    "a full world": (w) => w.players === w.max,
    "a featured world": (w) => w.featured,
    "a Discord invite": (w) => w.discord !== "",
    "a release behind the newest": (w) => releaseBehind(w.version, "1.2.4"),
    "one hour of history": (w) => w.peaks.length === 1 && NOW - w.since < 3_600_000,
    "a history with hours unheard": (w) => w.peaks.includes(-1) && w.peaks.some((n) => n >= 0),
  };
  expect(Object.entries(cases).filter(([, is]) => !worlds.some(is)).map(([name]) => name)).toEqual([]);
  // This hour's peak is never under the count the world gives now.
  expect(worlds.filter((w) => w.peaks.length > 0 && w.peaks.at(-1)! < w.players).map((w) => w.name)).toEqual([]);
});

test("the crowd sample is 2,000 worlds from a seed: the same each time, and as mixed as a real list", () => {
  const { worlds } = sampled("2000"), share = (is: (w: Listing) => boolean) => worlds.filter(is).length / worlds.length;
  expect(worlds.length).toBe(2000);
  expect(sampleAnswers("2000", "1.2.4", NOW)).toEqual(sampleAnswers("2000", "1.2.4", NOW));
  // Mostly small or empty, a few large, some full.
  expect(share((w) => w.players <= 4)).toBeGreaterThan(0.6);
  expect(share((w) => w.players === 0)).toBeGreaterThan(0.2);
  expect([share((w) => w.players >= 100) > 0, share((w) => w.players >= 100) < 0.05, share((w) => !hasRoom(w)) > 0.01, share((w) => !hasRoom(w)) < 0.2]).toEqual([true, true, true, true]);
  // The five cities and maps of a host's making, both rules, passwords, releases behind, a few featured.
  const maps = tableOf(worlds).maps;
  expect(maps.slice(0, 5).map((m) => m.name).sort()).toEqual(["Las Vegas", "Los Angeles", "Miami", "San Francisco", "Tampa"]);
  expect(maps.length).toBeGreaterThan(10);
  expect(worlds.filter((w) => w.featured).length).toBeLessThan(10);
  for (const some of [(w: Listing) => w.pve, (w: Listing) => !w.pve, (w: Listing) => w.password, (w: Listing) => releaseBehind(w.version, "1.2.4"), (w: Listing) => w.featured, (w: Listing) => w.mapId === "", (w: Listing) => w.discord !== ""]) {
    expect(share(some)).toBeGreaterThan(0);
    expect(share(some)).toBeLessThan(0.7);
  }
  // Names long and short and in other scripts, tags of many kinds, hosts with several worlds.
  const lengths = worlds.map((w) => w.name.length), tags = new Set(worlds.flatMap((w) => Object.keys(w.tags))), hosts = new Set(tableOf(worlds).rows.map((r) => r.host));
  expect([Math.min(...lengths) <= 2, Math.max(...lengths) >= 70, tags.size >= 8, hosts.size < worlds.length]).toEqual([true, true, true, true]);
  for (const script of [/\p{Script=Han}/u, /\p{Script=Hangul}/u, /\p{Script=Cyrillic}/u, /\p{Script=Arabic}/u]) expect(worlds.some((w) => script.test(w.name))).toBe(true);
  expect(worlds.filter((w) => w.peaks.length > 0 && w.peaks.at(-1)! < w.players).length).toBe(0);
});

/** A table of a few worlds a search, the filters and each order tell apart. */
const few = () => tableOf(lobby([[
  row("ours", { name: "Official Miami", featured: true, players: 3, max: 40, since: 5_000, peaks: [9, 3] }),
  row("reef", { name: "Reef", pve: true, players: 9, about: "Tames kept safe at Café Corail.", tags: { rates: "3x", region: "eu" }, version: "0.0.18", since: 9_000, peaks: [4, 9] }),
  row("packed", { name: "Packed House", map: "Tampa", mapId: "core:tampa", players: 10, discord: "https://discord.gg/packed", since: 1_000, peaks: [10] }),
  row("locked", { name: "Bay Lock", map: "TAMPA", password: true, players: 9, tags: { rates: "10x" }, version: "" }),
  row("tokyo", { name: "恐竜サバイバル 東京", pve: true, players: 0, since: 7_000, peaks: [-1, 2, 0] }),
]]).worlds);
const found = (view: Partial<View>, table = few()) => matching(table, { ...VIEW, ...view }).map((r) => r.world.name);

test("a search finds a world by its name, map, blurb, tags or host, every word of it, whatever the case or accents", () => {
  expect(found({ q: "reef" })).toEqual(["Reef"]);
  expect(found({ q: "  TAMPA " })).toEqual(["Packed House", "Bay Lock"]);
  expect(found({ q: "cafe corail" })).toEqual(["Reef"]);
  expect([found({ q: "rates=3x" }), found({ q: "region" }), found({ q: "3x eu" }), found({ q: "3x tampa" })]).toEqual([["Reef"], ["Reef"], ["Reef"], []]);
  expect([found({ q: "locked.example" }), found({ q: "東京" }), found({ q: "ｒｅｅｆ" })]).toEqual([["Bay Lock"], ["恐竜サバイバル 東京"], ["Reef"]]);
  expect(found({ q: "" }).length).toBe(5);
  expect(found({ q: "nothing has this" })).toEqual([]);
});

test("in the lobby's own order a search puts the worlds it finds by name before those it finds by other words", () => {
  const table = tableOf(lobby([[row("a", { name: "Harbor", about: "Near the reef.", players: 9 }), row("b", { name: "Reef Two", players: 1 }), row("c", { name: "Old Reef", players: 4 }), row("d", { name: "Ours", featured: true, about: "reef" })]]).worlds);
  expect(found({}, table)).toEqual(["Ours", "Harbor", "Old Reef", "Reef Two"]);
  expect(found({ q: "reef" }, table)).toEqual(["Old Reef", "Reef Two", "Ours", "Harbor"]);
  // A chosen order is the column's alone.
  expect(found({ q: "reef", sort: "survivors", desc: true }, table)).toEqual(["Harbor", "Old Reef", "Ours", "Reef Two"]);
});

test("the filters keep a type, a map, the worlds with room and the worlds that ask no password", () => {
  expect([found({ type: "pve" }), found({ type: "pvp" }).length]).toEqual([["Reef", "恐竜サバイバル 東京"], 3]);
  expect([found({ map: "Tampa" }), found({ map: "tampa" }), found({ map: "Atlantis" })]).toEqual([["Packed House", "Bay Lock"], ["Packed House", "Bay Lock"], []]);
  expect(found({ room: true })).not.toContain("Packed House");
  expect(found({ open: true })).not.toContain("Bay Lock");
  expect(found({ type: "pvp", map: "Tampa", room: true, open: true })).toEqual([]);
  const table = few();
  // The maps present with their counts, a spelling in other case being the same map; and each type's count.
  expect([table.maps, table.pve, table.pvp]).toEqual([[{ name: "Miami", key: "miami", count: 3 }, { name: "Tampa", key: "tampa", count: 2 }], 2, 3]);
});

test("a column orders the worlds, a second press turns it round, and a world that says nothing is last either way", () => {
  // The lobby's own order has the featured world first; no column's order does.
  expect(found({})).toEqual(["Official Miami", "Packed House", "Bay Lock", "Reef", "恐竜サバイバル 東京"]);
  expect(found({ sort: "survivors", desc: true })).toEqual(["Packed House", "Bay Lock", "Reef", "Official Miami", "恐竜サバイバル 東京"]);
  expect(found({ sort: "survivors" })).toEqual(["恐竜サバイバル 東京", "Official Miami", "Bay Lock", "Reef", "Packed House"]);
  expect(found({ sort: "name" })).toEqual(["Bay Lock", "Official Miami", "Packed House", "Reef", "恐竜サバイバル 東京"]);
  expect(found({ sort: "name", desc: true })).toEqual(["恐竜サバイバル 東京", "Reef", "Packed House", "Official Miami", "Bay Lock"]);
  // Worlds equal in the column go by survivors and then name.
  expect(found({ sort: "type" })).toEqual(["Packed House", "Bay Lock", "Official Miami", "Reef", "恐竜サバイバル 東京"]);
  expect(found({ sort: "map", desc: true })).toEqual(["Packed House", "Bay Lock", "Reef", "Official Miami", "恐竜サバイバル 東京"]);
  expect([found({ sort: "peak", desc: true }), found({ sort: "peak" })]).toEqual([["Packed House", "Reef", "Official Miami", "恐竜サバイバル 東京", "Bay Lock"], ["恐竜サバイバル 東京", "Reef", "Official Miami", "Packed House", "Bay Lock"]]);
  expect([found({ sort: "release", desc: true }).slice(-2), found({ sort: "release" }).slice(0, 1).concat(found({ sort: "release" }).slice(-1))]).toEqual([["Reef", "Bay Lock"], ["Reef", "Bay Lock"]]);
  // Listed the longest first, and a world the list gives no date for last.
  expect([found({ sort: "listed", desc: true }), found({ sort: "listed" })]).toEqual([["Packed House", "Official Miami", "恐竜サバイバル 東京", "Reef", "Bay Lock"], ["Reef", "恐竜サバイバル 東京", "Official Miami", "Packed House", "Bay Lock"]]);
  // Words go as a reader orders them: 3x before 10x.
  expect([found({ sort: "host" })[0], found({ sort: "tags" }).slice(0, 2), found({ sort: "discord" })[0], found({ sort: "about" })[0]]).toEqual(["Bay Lock", ["Reef", "Bay Lock"], "Packed House", "Reef"]);
  for (const column of COLUMNS) expect(found({ sort: column }).length).toBe(5);

  const first = (column: Column) => sortedBy(VIEW, column);
  expect([first("name").desc, first("map").desc, first("survivors").desc, first("peak").desc, first("release").desc, first("listed").desc]).toEqual([false, false, true, true, true, true]);
  expect(sortedBy({ ...VIEW, sort: "name", page: 4 }, "name")).toEqual({ ...VIEW, sort: "name", desc: true, page: 1 });
  expect(sortedBy({ ...VIEW, sort: "name", desc: true, q: "reef" }, "peak")).toEqual({ ...VIEW, sort: "peak", desc: true, q: "reef" });
});

test("the table is read in pages of fifty, and a page past the end is the last", () => {
  expect(PAGE_ROWS).toBe(50);
  expect(pageOf(2000, 1)).toEqual({ page: 1, pages: 40, from: 0, to: 50 });
  expect(pageOf(84, 2)).toEqual({ page: 2, pages: 2, from: 50, to: 84 });
  expect([pageOf(84, 9).page, pageOf(84, 0).page, pageOf(84, NaN).page, pageOf(0, 3)]).toEqual([2, 1, 1, { page: 1, pages: 1, from: 0, to: 0 }]);
  const { worlds } = sampled("2000"), all = matching(tableOf(worlds), VIEW), second = pageOf(all.length, 2);
  expect(all.slice(second.from, second.to).map((r) => r.world.address)).toEqual(worlds.slice(50, 100).map((w) => w.address));
});

test("a view is a link: the address holds it after #, a plain anchor leaves it, and nonsense is the fresh page's", () => {
  const view: View = { q: "reef & co=1", type: "pve", map: "San Francisco", room: true, open: true, sort: "survivors", desc: true, page: 3 };
  expect(hashOf(view)).toBe("#q=reef%20%26%20co%3D1&type=pve&map=San%20Francisco&room=1&open=1&sort=-survivors&page=3");
  expect(viewOf(hashOf(view))).toEqual(view);
  for (const column of COLUMNS) for (const desc of [false, true]) expect(viewOf(hashOf({ ...VIEW, sort: column, desc }))).toEqual({ ...VIEW, sort: column, desc });
  expect([hashOf(VIEW), hashOf({ ...VIEW, q: "  " }), hashOf({ ...VIEW, q: " reef " }), hashOf({ ...VIEW, sort: "name" }), hashOf({ ...VIEW, page: 2 })]).toEqual(["", "", "#q=reef", "#sort=name", "#page=2"]);
  expect([viewOf(""), viewOf("#")]).toEqual([VIEW, VIEW]);
  // The page's own anchors name no view.
  expect([viewOf("#host"), viewOf("#worlds"), viewOf("#changelog")]).toEqual([undefined, undefined, undefined]);
  expect(viewOf("#q=reef+bay&type=war&sort=-nothing&page=0&room=yes&open=1&x=%E0%A4%A&=1")).toEqual({ ...VIEW, q: "reef bay", open: true });
  expect(viewOf(`#q=${"a".repeat(200)}&page=2.5`)).toEqual({ ...VIEW, q: "a".repeat(80) });
});

test("the columns a visitor chose are kept, and a screen with no choice starts with its own", () => {
  expect([columnsOf(null, false), columnsOf(null, true), columnsOf("nonsense", true), columnsOf('{"a":1}', false)]).toEqual([[...COLUMNS_WIDE], [...COLUMNS_NARROW], [...COLUMNS_NARROW], [...COLUMNS_WIDE]]);
  // The table's order is kept whatever order they were chosen in, the name is always there, and a column nobody knows is not.
  expect(columnsOf('["about","map","colour"]', true)).toEqual(["name", "map", "about"]);
  expect(columnsOf("[]", false)).toEqual(["name"]);
  expect(COLUMNS_WIDE.concat(COLUMNS_NARROW).filter((c) => !COLUMNS.includes(c))).toEqual([]);
});

test("2,000 worlds are searched, filtered and ordered by every column in well under a second", () => {
  const { worlds } = sampled("2000"), began = performance.now(), table = tableOf(worlds);
  let seen = 0;
  for (const q of ["", "r", "re", "ree", "reef", "miami 5x", "東京", "example.net pve"]) {
    seen += matching(table, { ...VIEW, q }).length;
    for (const column of COLUMNS) for (const desc of [false, true]) seen += matching(table, { ...VIEW, q, sort: column, desc, type: desc ? "pvp" : "", room: desc }).length;
  }
  const took = performance.now() - began;
  expect(seen).toBeGreaterThan(20_000);
  // 184 views of 2,000 rows take some tens of ms; the bound is loose so a busy machine passes.
  expect(took).toBeLessThan(5_000);
  // Each order is a whole order: no world lost, none twice.
  for (const column of COLUMNS) expect(new Set(matching(table, { ...VIEW, sort: column }).map((r) => r.world.address)).size).toBe(2000);
  const byCount = matching(table, { ...VIEW, sort: "survivors", desc: true }).map((r) => r.world.players);
  expect(byCount).toEqual([...byCount].sort((a, b) => b - a));
  expect(matching(table, { ...VIEW, q: "reef", map: "Miami", type: "pve", room: true, open: true }).every((r) => r.world.pve && r.world.map === "Miami" && hasRoom(r.world) && !r.world.password && /reef/i.test(r.words))).toBe(true);
});

test("a list is asked again when its answer says, between a minute and fifteen, and a minute after where it says nothing", () => {
  expect([waitAgain(null), waitAgain(undefined), waitAgain(""), waitAgain("soon"), waitAgain("NaN")]).toEqual([60, 60, 60, 60, 60]);
  expect([waitAgain("120"), waitAgain(" 300 "), waitAgain("90.2"), waitAgain("5"), waitAgain("0"), waitAgain("-40"), waitAgain("86400"), waitAgain("Infinity")]).toEqual([120, 300, 91, READ_AGAIN.least, READ_AGAIN.least, READ_AGAIN.least, READ_AGAIN.most, 60]);
});

test("a list that does not answer is asked again after a wait that doubles from a minute to ten", () => {
  expect([1, 2, 3, 4, 5, 6, 60, 5000].map((failures) => waitAgain(null, failures))).toEqual([60, 120, 240, 480, 600, 600, 600, 600]);
  expect(FAILED_WAIT_MOST).toBe(600);
  // What an error's answer says is obeyed where it is longer.
  expect([waitAgain("900", 1), waitAgain("90", 3), waitAgain("90", 1)]).toEqual([900, 240, 90]);
});

test("a list's last answer is kept with its time, and is good for a day", () => {
  const HOUR = 3_600_000, answer = [row("reef"), row("away", { online: false }), { address: "nonsense" }];
  const kept = keptOf(answer, NOW)!;
  expect([kept.at, names(kept.rows)]).toEqual([NOW, ["reef"]]);
  // Only a list of rows is an answer: an error's body is none.
  expect([keptOf({ error: "resting" }, NOW), keptOf(null, NOW), keptOf(undefined, NOW), keptOf("[]", NOW)]).toEqual([undefined, undefined, undefined, undefined]);
  expect(keptOf([], NOW)).toEqual({ at: NOW, rows: [] });

  const text = JSON.stringify({ "https://a.example/directory": kept, "https://b.example/directory": keptOf([row("pier")], NOW - 30 * HOUR) });
  const read = keptRead(text, NOW + 6 * 60_000);
  expect(Object.keys(read)).toEqual(["https://a.example/directory"]);
  // Kept answers make the lobby a list's own answers would, with a list that kept none being one that gave none.
  expect([lobbyOf([read["https://a.example/directory"]!.rows, null]), lobbyOf([null]).state, lobbyOf(undefined).state]).toEqual([lobby([answer]), "unreachable", "loading"]);
  expect([Object.keys(keptRead(text, NOW + KEPT_GOOD_MS - 1)).length, Object.keys(keptRead(text, NOW + KEPT_GOOD_MS)).length, Object.keys(keptRead(text, NOW - HOUR)).length]).toEqual([1, 0, 0]);
  // What storage holds may be anything: it is read as a list's rows are, or not at all.
  for (const bad of [null, "", "nonsense", "[]", "7", '{"a":7}', '{"a":{"at":"now","rows":[]}}', '{"a":{"at":1}}']) expect(keptRead(bad, NOW)).toEqual({});
  expect(keptRead(JSON.stringify({ a: { at: NOW, rows: [{ ...row("x"), name: 7 }, row("pier", { players: 99 }), row("dune")] } }), NOW).a!.rows.map((w) => w.name)).toEqual(["7", "dune"]);
  expect([agoWords(20_000), agoWords(6 * 60_000 + 5), agoWords(3 * HOUR)]).toEqual(["a moment ago", "6 minutes ago", "3 hours ago"]);
});

test("a world's address ends in a slash, without its page's name, query or fragment", () => {
  const home = "https://play.example.org/lobby/index.html";
  expect([worldUrl("./", home), worldUrl("/miami", home), worldUrl("https://other.example/world/play.html?screen=roster#top", home)]).toEqual([
    "https://play.example.org/lobby/", "https://play.example.org/miami/", "https://other.example/world/",
  ]);
  for (const bad of ["ftp://play.example.org/", "javascript:alert(1)", "https://someone:secret@play.example.org/"]) expect(() => worldUrl(bad, home)).toThrow("HTTP or HTTPS");
});

test("site.json passes as written, and each thing wrong with one is named in plain words", () => {
  const ours = JSON.parse(readFileSync(join(ROOT, "site/site.json"), "utf8"));
  expect(siteOf(ours)).toEqual(ours);
  const said = (raw: unknown): string => {
    try {
      siteOf(raw);
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  const wrong = said({
    ...ours, name: " ", colour: "blue", links: { wiki: "wiki", repository: "javascript:alert(1)", discord: "/discord" }, directories: ["/directory", "two lists"],
    hosts: [{ name: "Harbor", url: "harbor.example.com", note: "" }],
  });
  for (const part of ["site/site.json is not right", '"colour" is not a setting', "name is words", "links.wiki", "links.repository", "links.discord", "directories is", "host 1: url"]) expect(wrong).toContain(part);
  expect([said([]), said({ ...ours, hosts: "none" })].map((m) => m.split("\n")[1])).toEqual(["  it is { name, tagline, links, directories, hosts }", "  hosts is a list of { name, url, note }, or []"]);
});

/** One site built for the tests below, from words that would break a page that wrote them as HTML. */
const out = mkdtempSync(join(tmpdir(), "snark-site-"));
let once: Promise<{ built: Built; page: string }> | undefined;
const theSite = () =>
  (once ??= (async () => {
    const site = siteOf({
      name: "Reef & <Sons>", tagline: 'Say "hello"', links: { wiki: "/wiki/", repository: "https://code.example.org/reef", discord: "https://discord.gg/reef" },
      directories: ["/directory", "https://lists.example.org/directory"], hosts: [{ name: "Harbor <b>", url: "https://harbor.example.com/?a=1&b=2", note: "By the hour." }],
    });
    const built = await buildSite(site, out);
    return { built, page: readFileSync(join(out, "index.html"), "utf8") };
  })());
afterAll(() => rmSync(out, { recursive: true, force: true }));

test("the built site is one page with site.json's words as text, the lists it reads, and only the links it has somewhere to go", async () => {
  const { built, page } = await theSite();
  expect(built.files.map((f) => f.replace(/\.[0-9a-f]{12,16}\./, ".")).sort()).toEqual([
    "assets/hud-font-latin.woff2", "assets/hud-font-license.txt", "assets/hud-font-rest.woff2", "emblem.webp", "film.mp4", "film.webm", "filmTall.mp4", "filmTall.webm",
    "index.html", "lobby.js", "poster.webp", "posterTall.webp", "scenery.js", "site.css",
  ]);
  expect(page).not.toContain("{{");
  expect(page).toContain("<h1>Reef &#38; &#60;Sons&#62;</h1>");
  expect(page).toContain("Say &#34;hello&#34;");
  expect(page).toContain('<a href="https://harbor.example.com/?a=1&#38;b=2" rel="noopener">Harbor &#60;b&#62;</a><span>By the hour.</span>');
  expect(page).toContain('<a href="https://code.example.org/reef" rel="noopener">Source code</a><a href="https://discord.gg/reef" rel="noopener">Discord</a>');
  // Nothing was built at /wiki/, so no link goes there.
  expect(page).not.toContain("/wiki/");
  expect(built.said.join("\n")).toContain("wiki is not on the pages");
  // Every file the page names is one the build wrote: nothing comes from another host.
  const named = [...page.matchAll(/(?:src|href)="([^"#?:]+\.\w+)"/g), ...page.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]!);
  expect(named.length).toBeGreaterThanOrEqual(8);
  expect(named.filter((file) => !existsSync(join(out, file)))).toEqual([]);
  expect(page).toContain('data-state="loading" data-directories="/directory https://lists.example.org/directory"');
  expect(() => fill("<p>{{nothing}}</p>", {})).toThrow("{{nothing}}");
});

test("the page says how to host with the clone command as text, and the hosting page is gone", async () => {
  const { built, page } = await theSite();
  // The site's own repository is not on GitHub, so the code, the licence and the guide are the game's.
  expect(page).toContain("<pre class=\"code\"><code>git clone https://github.com/kodareef5/SNARK.git</code></pre>");
  for (const href of ["https://github.com/kodareef5/SNARK", "https://github.com/kodareef5/SNARK/blob/main/LICENSE", "https://github.com/kodareef5/SNARK/blob/main/deploy/README.md"]) expect(page).toContain(`<a href="${href}" rel="noopener">`);
  expect(sourceOf("https://github.com/someone/fork/")).toEqual({
    repository: "https://github.com/someone/fork", clone: "git clone https://github.com/someone/fork.git", licence: "https://github.com/someone/fork/blob/main/LICENSE", guide: "https://github.com/someone/fork/blob/main/deploy/README.md",
  });
  expect([sourceOf("").repository, sourceOf("/source/").repository]).toEqual(["https://github.com/kodareef5/SNARK", "https://github.com/kodareef5/SNARK"]);
  expect(built.files.filter((f) => f.startsWith("host"))).toEqual([]);
  expect(page).not.toMatch(/href="[^"]*\bhost\/"/);
});

test("the built page holds no form, submits nothing, and its scripts fetch nothing but the lists", async () => {
  const { built, page } = await theSite();
  expect(built.files.filter((f) => f.endsWith(".html"))).toEqual(["index.html"]);
  // The search, the dropdowns and the ticks filter the page's own rows: nothing names them for a server.
  expect(page).not.toMatch(/<form\b|<textarea\b|\b(action|method|formaction)=|<(input|select|button)\b[^>]*\bname=/i);
  expect(page.match(/<(input|select)\b/g)!.length).toBe(5);
  const scripts = built.files.filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(out, f), "utf8"));
  const all = scripts.join("\n");
  // One fetch among the page's scripts, a GET with no body, and no other way out of the page.
  expect(all.match(/\bfetch\(/g)!.length).toBe(1);
  expect(all).toMatch(/\bfetch\(\w+\.list,\{cache:"no-store",signal:AbortSignal\.timeout\(\w+\)\}\)/);
  expect(all).not.toMatch(/XMLHttpRequest|sendBeacon|WebSocket|EventSource|importScripts|\.submit\(|\bimport\(|["'`](form|textarea|iframe|script|img)["'`]|\bmethod:|\bbody:/);
});

test("the build writes the changelog into the page, the newest release open and named for the script", async () => {
  const { page } = await theSite();
  const changelog = readFileSync(join(ROOT, "CHANGELOG.txt"), "utf8");
  const [version, date] = changelog.split("\n")[0]!.split(" — ") as [string, string];
  expect(page).toContain(`<details open><summary><h3>${version} <time datetime="${date}">${date}</time></h3></summary>`);
  expect(page).toContain(`data-release="${version.slice(1)}"`);
  expect(page.match(/<summary><h3>v\d/g)!.length).toBe(changelog.match(/^v\d+\.\d+\.\d+ — /gm)!.length);
  const block = changelogBlock([
    { version: "v1.2.4", date: "2026-01-02", groups: [{ feature: "Servers & <more>", bullets: ["`RateKey` sets a <rate>.", "Plain words."] }] },
    { version: "v1.2.3", date: "2026-01-01", groups: [{ feature: "Cars", bullets: ["They drive."] }] },
  ], 1);
  expect(block).toBe(
    '<details open><summary><h3>v1.2.4 <time datetime="2026-01-02">2026-01-02</time></h3></summary><h4>Servers &#38; &#60;more&#62;</h4><ul><li><code>RateKey</code> sets a &#60;rate&#62;.</li><li>Plain words.</li></ul></details>\n' +
    '<details><summary><h3>v1.2.3 <time datetime="2026-01-01">2026-01-01</time></h3></summary><h4>Cars</h4><ul><li>They drive.</li></ul></details>',
  );
});

test("a wiki copy takes the small files its pages name beside it, and says what it leaves", () => {
  const page = `<link rel="preload" href="/assets/hud-font.0123.ttf" as="font"><link rel="stylesheet" href="/wiki/wiki.css"><a href="/">Home</a><a href="/source/">Source</a>
    <a href="/assets/hud-font-license.txt">licence</a><img src="/wiki/media/rex.png" srcset="/wiki/media/rex-small.png 320w, /title/snark-emblem.webp 480w">
    <button data-view="/studio.html?id=core%3Arex&amp;model=%2Fwiki%2Fmedia%2Fmodel-rex.json">View in 3D</button>
    <button data-file="/assets/loose.4567.snsd">Play</button><button data-file="/assets/music/tide.opus">Play</button><a href="/assets/core.89ab.snpk">pack</a><a href="/assets/../secret.txt">up</a>`;
  const css = `@font-face { font-family: Barlow; src: url("/assets/hud-font.0123.ttf"); } .icon { background: url(/assets/hud.cdef.png) } .card { background: url("/wiki/media/card.png") }`;
  const sizes: Record<string, number> = { "/assets/hud-font.0123.ttf": 105_560, "/assets/hud-font-license.txt": 4_376, "/title/snark-emblem.webp": 48_674, "/assets/loose.4567.snsd": 27_710_393, "/assets/music/tide.opus": WIKI_FILE_MOST, "/assets/core.89ab.snpk": 9, "/studio.html": 2_272 };
  expect(wikiTakes([page, css], (address) => sizes[address])).toEqual({
    take: ["/assets/hud-font-license.txt", "/assets/hud-font.0123.ttf", "/assets/music/tide.opus", "/title/snark-emblem.webp"],
    left: [
      { address: "/assets/../secret.txt", why: "not a plain path" },
      { address: "/assets/core.89ab.snpk", why: "a pack of the game" },
      { address: "/assets/hud.cdef.png", why: "not in the built client" },
      { address: "/assets/loose.4567.snsd", why: "26.4 MB" },
      { address: "/studio.html", why: "the game's 3D view" },
    ],
  });
});

// The poster's film (site/page/scenery.ts, tools/title/film.ts).

test("the built page names the stills and the films, and only its script may ask for a film", async () => {
  const { built, page } = await theSite();
  const scenery = page.match(/<div id="scenery"[^>]*>/)![0];
  const films = [...scenery.matchAll(/data-(wide|tall)="([^"]+)"/g)].map((m) => ({ side: m[1]!, files: m[2]!.split(" ") }));
  expect(films.map((f) => [f.side, ...f.files.map((file) => file.replace(/\.[0-9a-f]{12}\./, "."))])).toEqual([["wide", "film.webm", "film.mp4"], ["tall", "filmTall.webm", "filmTall.mp4"]]);
  // A film is a backdrop: none weighs more than its tool lets one.
  for (const file of films.flatMap((f) => f.files)) expect(statSync(join(out, file)).size).toBeLessThanOrEqual(FILM_MOST);
  expect(page).toMatch(/--poster:url\("poster\.[0-9a-f]{12}\.webp"\);--poster-tall:url\("posterTall\.[0-9a-f]{12}\.webp"\)/);
  // The page holds no film and preloads none, and the script names none: it reads them off the scenery.
  expect(page).not.toMatch(/<video|<source|rel="preload"[^>]*\.(webm|mp4)/);
  const script = built.files.find((f) => f.startsWith("scenery."))!;
  expect(page).toContain(`<script type="module" src="${script}"></script>`);
  expect(readFileSync(join(out, script), "utf8")).not.toMatch(/film(Tall)?\./);
});

test("a reader is sent the film of the page's shape, and none where less motion or less data was asked for", () => {
  const films = { wide: "film.webm film.mp4", tall: "filmTall.webm filmTall.mp4" };
  expect(filmFor({ tall: false, lessMotion: false }, films)).toEqual(["film.webm", "film.mp4"]);
  expect(filmFor({ tall: true, lessMotion: false, connection: { effectiveType: "4g", downlink: 10 } }, films)).toEqual(["filmTall.webm", "filmTall.mp4"]);
  expect(filmFor({ tall: false, lessMotion: true }, films)).toBeNull();
  expect(filmFor({ tall: true, lessMotion: false, connection: { saveData: true } }, films)).toBeNull();
  expect(filmFor({ tall: false, lessMotion: false, connection: { effectiveType: "2g" } }, films)).toBeNull();
  // A browser new to a site guesses its link low in numbers, and is sent the film all the same.
  expect(filmFor({ tall: false, lessMotion: false, connection: { effectiveType: "4g", downlink: 1.45, rtt: 100 } }, films)).toEqual(["film.webm", "film.mp4"]);
  // A page built with no film shows the still alone.
  expect(filmFor({ tall: false, lessMotion: false }, {})).toBeNull();
  expect([filmType("film.0123456789ab.webm"), filmType("film.0123456789ab.mp4")]).toEqual(["video/webm", "video/mp4"]);
});

test("a film is photographed a tick at a time, and its end dissolves into the stretch before its first frame", () => {
  const film = { start: 10, seconds: 4, fade: 2 };
  const times = filmTimes(film);
  expect(times.length).toBe(6 * FPS);
  expect([times[0], times[2 * FPS]]).toEqual([10, 12]);
  expect(times[1]! - times[0]!).toBeCloseTo(1 / FPS, 9);
  // The film opens on the frame after the lead, and its last two seconds take the lead in.
  const filter = loopFilter(film);
  expect(filter).toContain(`trim=start_frame=${2 * FPS},`);
  expect(filter).toContain(`trim=end_frame=${2 * FPS},`);
  expect(filter).toContain("xfade=transition=fade:duration=2:offset=2.000000");
});
