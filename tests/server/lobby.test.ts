// The lobby site: its list's states, order and what it reads off a listing (client/core/lobby.ts), its sample lobbies
// (client/core/lobby-samples.ts), and what its build writes (tools/site.ts).

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { worldUrl } from "../../client/core/address.ts";
import { PEAKS_MOST, listingsOf, type Listing } from "../../client/core/directories.ts";
import { eachDrawn, featuredFirst, hourWords, lobby, lobbyTotals, peaksRead, playTarget, releaseBehind, spanWords } from "../../client/core/lobby.ts";
import { SAMPLES, sampleAnswers, sampleNamed, type Sample } from "../../client/core/lobby-samples.ts";
import { filmFor, filmType } from "../../client/core/poster-film.ts";
import { ABOUT_MAX, TAGS_MAX } from "../../shared/listing.ts";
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
    ["varied", "open"], ["one", "open"], ["many", "open"], ["full", "full"], ["empty", "empty"], ["down", "unreachable"], ["loading", "loading"],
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

test("the built pages hold no form and nothing to type in", async () => {
  const { built } = await theSite();
  const pages = built.files.filter((f) => f.endsWith(".html"));
  expect(pages).toEqual(["index.html"]);
  for (const file of pages) expect(readFileSync(join(out, file), "utf8")).not.toMatch(/<(form|input|select|textarea)\b/i);
  // The scripts make none either.
  for (const file of built.files.filter((f) => f.endsWith(".js"))) expect(readFileSync(join(out, file), "utf8")).not.toMatch(/["'`](form|input|select|textarea)["'`]/);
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
