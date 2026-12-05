// The lobby site: its list's states, order and filters (client/core/lobby.ts), and what its build takes (tools/site.ts).

import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { worldUrl } from "../../client/core/address.ts";
import { listingsOf } from "../../client/core/directories.ts";
import { featuredFirst, lobby, lobbyFilter, lobbyMaps, playTarget, typedAddress } from "../../client/core/lobby.ts";
import { WIKI_FILE_MOST, buildSite, fill, siteOf, wikiTakes } from "../../tools/site.ts";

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

test("the search finds each word in a world's name, map, blurb or tags", () => {
  const worlds = [
    row("reef", { about: "Tames kept safe." }),
    row("pier", { map: "Las Vegas", tags: { rates: "3x", region: "eu" } }),
    row("dune", { tags: { rates: 5 } }),
  ];
  const found = (text: string) => names(lobbyFilter(worlds, { text }));
  expect([found("REEF"), found("vegas"), found("tames safe"), found("rates=3x"), found("rates eu"), found("rates"), found("moon"), found(" ")]).toEqual([
    ["reef"], ["pier"], ["reef"], ["pier"], ["pier"], ["pier", "dune"], [], ["reef", "pier", "dune"],
  ]);
});

test("the filters keep one map, open or password worlds, and PvE or PvP worlds", () => {
  const worlds = [row("reef", { pve: true }), row("pier", { map: "Las Vegas", password: true }), row("dune", { map: "Las Vegas" })];
  expect(lobbyMaps(worlds)).toEqual(["Las Vegas", "Miami"]);
  expect(names(lobbyFilter(worlds, { map: "Las Vegas" }))).toEqual(["pier", "dune"]);
  expect([names(lobbyFilter(worlds, { access: "open" })), names(lobbyFilter(worlds, { access: "password" }))]).toEqual([["reef", "dune"], ["pier"]]);
  expect([names(lobbyFilter(worlds, { mode: "pve" })), names(lobbyFilter(worlds, { mode: "pvp" }))]).toEqual([["reef"], ["pier", "dune"]]);
  expect(names(lobbyFilter(worlds, { text: "d", map: "Las Vegas", access: "open", mode: "pvp" }))).toEqual(["dune"]);
});

test("Play goes to the first world with room that asks no password", () => {
  const { worlds } = lobby([[row("locked", { featured: true, password: true }), row("packed", { players: 10 }), row("reef", { players: 2 }), row("dune")]]);
  expect([names(worlds), playTarget(worlds)?.name]).toEqual([["locked", "packed", "reef", "dune"], "reef"]);
  expect(playTarget(lobby([[row("locked", { password: true })]]).worlds)).toBeUndefined();
});

test("a world's address ends in a slash, without its page's name, query or fragment", () => {
  const home = "https://play.example.org/lobby/index.html";
  expect([worldUrl("./", home), worldUrl("/miami", home), worldUrl("https://other.example/world/play.html?screen=roster#top", home)]).toEqual([
    "https://play.example.org/lobby/", "https://play.example.org/miami/", "https://other.example/world/",
  ]);
  for (const bad of ["ftp://play.example.org/", "javascript:alert(1)", "https://someone:secret@play.example.org/"]) expect(() => worldUrl(bad, home)).toThrow("HTTP or HTTPS");
});

test("a typed address is taken as HTTPS unless it names its scheme, and nonsense is refused in plain words", () => {
  const home = "https://lobby.example.org/";
  expect([typedAddress(" play.example.org/miami ", home), typedAddress("http://localhost:8787", home), typedAddress("http://[::1]:8787/x", home)]).toEqual(["https://play.example.org/miami/", "http://localhost:8787/", "http://[::1]:8787/x/"]);
  for (const bad of ["", "   ", "ftp://play.example.org", "not an address", "miami", "https://"]) expect(() => typedAddress(bad, home)).toThrow("Enter a world's address");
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

test("the built site holds site.json's words as text, the lists it reads, and only the links it has somewhere to go", async () => {
  const out = mkdtempSync(join(tmpdir(), "snark-site-"));
  try {
    const site = siteOf({
      name: "Reef & <Sons>", tagline: 'Say "hello"', links: { wiki: "/wiki/", repository: "https://code.example.org/reef", discord: "https://discord.gg/reef" },
      directories: ["/directory", "https://lists.example.org/directory"], hosts: [{ name: "Harbor <b>", url: "https://harbor.example.com/?a=1&b=2", note: "By the hour." }],
    });
    const built = await buildSite(site, out);
    const page = readFileSync(join(out, "index.html"), "utf8"), host = readFileSync(join(out, "host/index.html"), "utf8");
    expect(built.files.map((f) => f.replace(/\.[0-9a-f]{12}\./, ".")).sort()).toEqual(["emblem.webp", "hero.webp", "host/index.html", "index.html", "lobby.js", "site.css"]);
    for (const html of [page, host]) {
      expect(html).not.toContain("{{");
      expect(html).toContain("Reef &#38; &#60;Sons&#62;");
      expect(html).toContain('<a href="https://harbor.example.com/?a=1&#38;b=2" rel="noopener">Harbor &#60;b&#62;</a><span>By the hour.</span>');
      expect(html).toContain('<a href="https://code.example.org/reef" rel="noopener">Source code</a><a href="https://discord.gg/reef" rel="noopener">Discord</a>');
      // Nothing was built at /wiki/, so no link goes there.
      expect(html).not.toContain("/wiki/");
      for (const [, file] of html.matchAll(/(?:src|href)="((?:\.\.\/)?[\w.]+\.(?:css|js|webp))"/g)) expect(existsSync(join(out, file!.replace("../", "")))).toBe(true);
    }
    expect(page).toContain('data-directories="/directory https://lists.example.org/directory"');
    expect(page).toContain("Say &#34;hello&#34;");
    expect(host).toContain('href="https://github.com/kodareef5/SNARK/blob/main/deploy/README.md"');
    expect(built.said.join("\n")).toContain("wiki is not on the pages");
    expect(() => fill("<p>{{nothing}}</p>", {})).toThrow("{{nothing}}");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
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
