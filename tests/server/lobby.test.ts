// The lobby site: its list's states, order and filters (client/core/lobby.ts), and what its build takes (tools/site.ts).

import { expect, test } from "bun:test";
import { worldUrl } from "../../client/core/address.ts";
import { featuredFirst, lobby, lobbyFilter, lobbyMaps, playTarget, typedAddress } from "../../client/core/lobby.ts";

/** A list's row for a world at `host`, online and open unless `more` says otherwise. */
const row = (host: string, more: Record<string, unknown> = {}) => ({
  address: `https://${host}.example.org/`, name: host, map: "Miami", mapId: "core:miami", version: "0.0.19", players: 1, max: 10,
  password: false, pve: false, about: "", discord: "", tags: {}, online: true, featured: false, ...more,
});
const names = (worlds: readonly { name: string }[]) => worlds.map((w) => w.name);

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
  expect([typedAddress(" play.example.org/miami ", home), typedAddress("http://localhost:8787", home)]).toEqual(["https://play.example.org/miami/", "http://localhost:8787/"]);
  for (const bad of ["", "   ", "ftp://play.example.org", "not an address"]) expect(() => typedAddress(bad, home)).toThrow("Enter a world's address");
});
