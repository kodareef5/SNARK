import { expect, test } from "bun:test";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import type { EntrySurvivor } from "../../client/core/entry-state.ts";
import { defaultEntrySpawn, mapChosen, playSurvivor, playWorld, titlePreloadWorld, titleSceneHome, titleSceneWorld, warmingThere } from "../../client/core/player-flow.ts";

const origin = "https://play.example.com";
const world = (address: string, changes: Partial<{ password: boolean; online: boolean; players: number }> = {}) =>
  ({ address: new URL(address, origin).href, players: 2, max: 30, ...changes });

test("Play uses its own world or an open local world with room", () => {
  const remote = world("https://other.example.com/"), locked = world("/locked/", { password: true });
  const offline = world("/offline/", { online: false }), full = world("/full/", { players: 30 }), open = world("/open/");
  expect(playWorld([remote, locked, offline, full, open], null, origin)).toBe(open);
  expect(playWorld([locked, open], locked.address, origin)).toBe(locked);
  expect(playWorld([remote, locked, offline, full], null, origin)).toBeNull();
});

test("a new player warms the busiest available map and ties keep list order", () => {
  const busy = world("/miami/", { players: 12 }), local = world("/tampa/");
  const worlds = [local, world("/full/", { players: 30 }), busy, world("/tie/", { players: 12 })];
  expect(playWorld(worlds, null, origin)).toBe(busy);
  expect(titlePreloadWorld(worlds, null, null, origin)).toBe(busy.address);
  expect(titleSceneWorld(worlds, null, null, origin)).toBe(busy.address);
  expect(playWorld(worlds, local.address, origin)).toBe(local);
  expect(titlePreloadWorld(worlds, null, local.address, origin)).toBe(local.address);
});

test("a new survivor owes a map only after picking one or when it is the only map", () => {
  expect(mapChosen(0, false, false)).toBe(false);
  expect(mapChosen(2, false, false)).toBe(false);
  expect(mapChosen(2, false, true)).toBe(true);
  expect(mapChosen(1, false, false)).toBe(true);
  expect(mapChosen(2, true, false)).toBe(true);
});

test("returning picks the named survivor or the most recently used one", () => {
  const row = (name: string, lastLogin: number): EntrySurvivor =>
    ({ name, lastLogin, id: lastLogin, level: 1, dead: false, look: null });
  const first = row("Ana", 2), recent = row("Ellis", 4);
  expect(playSurvivor([first, recent], "")).toBe(recent);
  expect(playSurvivor([first, recent], "Ana")).toBe(first);
  expect(playSurvivor([first, recent], "Unknown")).toBeUndefined();
});

test("spawn defaults follow usable places by name through changes to map order", () => {
  const bad = { name: "", x: 0, z: 0 }, shore = { name: "Shore", x: 3, z: 4 }, road = { name: "Road", x: 0, z: 10 };
  expect(defaultEntrySpawn([bad, shore, road], "Road")).toBe(2);
  expect(defaultEntrySpawn([bad, shore], "Old place")).toBe(1);
  expect(defaultEntrySpawn([bad], "Old place")).toBe(-1);
});


test("only a known same-origin world can warm before the player chooses", () => {
  expect(titlePreloadWorld([], null, null, origin)).toBeNull();
  expect(titlePreloadWorld([], origin + "/direct/", null, origin)).toBe(origin + "/direct/");
  expect(titlePreloadWorld([], null, origin + "/recent/", origin)).toBe(origin + "/recent/");
  expect(titlePreloadWorld([], origin + "/direct/", "https://another.example.com/recent/", origin)).toBeNull();
  expect(titlePreloadWorld([], null, origin + ".another.example.com/recent/", origin)).toBeNull();
});

test("a cluster's root warms the world Play would open, after its own or the last", () => {
  const locked = world("/locked/", { password: true }), full = world("/full/", { players: 30 }), open = world("/open/");
  const cluster = [world("https://other.example.com/"), locked, full, open];
  expect(titlePreloadWorld(cluster, null, null, origin)).toBe(open.address);
  expect(titlePreloadWorld([locked, full], null, null, origin)).toBeNull();
  expect(titlePreloadWorld(cluster, origin + "/direct/", null, origin)).toBe(origin + "/direct/");
  expect(titlePreloadWorld(cluster, null, origin + "/recent/", origin)).toBe(origin + "/recent/");
  expect(titlePreloadWorld(cluster, null, "https://another.example.com/recent/", origin)).toBeNull();
});

test("the title's scene loads from the world it warms, else the one Play opens, else none", () => {
  const open = world("/open/"), recent = origin + "/recent/";
  expect(titleSceneWorld([open], null, recent, origin)).toBe(recent);
  expect(titleSceneWorld([open], null, null, origin)).toBe(open.address);
  expect(titleSceneWorld([open], null, "https://another.example.com/recent/", origin)).toBe(open.address);
  expect(titleSceneWorld([world("https://other.example.com/")], null, null, origin)).toBeNull();
});

test("the title's scene waits for the world list, briefly, and keeps a running frame", () => {
  const root = origin + "/", open = origin + "/open/", running = root + "flight.html?set=wynwood-shore";
  expect(titleSceneHome(null, "", false, false, root)).toBeNull();
  expect(titleSceneHome(null, open, false, false, root)).toBe(open);
  expect(titleSceneHome(null, "", true, false, root)).toBe(root);
  expect(titleSceneHome(null, "", false, true, root)).toBe(root);
  expect(titleSceneHome(running, open, true, true, root)).toBe(running);
});

test("a late world list keeps the title worker while its first frame loads", async () => {
  const bundle = await Bun.build({ entrypoints: [join(import.meta.dir, "../../client/entry/scenery.ts")], target: "browser", format: "cjs" });
  const events: string[] = [], timers: (() => void)[] = [];
  class Worker {
    constructor(url: URL) { events.push(url.pathname); }
    postMessage() {}
    terminate() { events.push("stop"); }
  }
  class Canvas {
    transferControlToOffscreen() { return {}; }
    setAttribute() {}
    remove() {}
  }
  const box = { append() {}, setAttribute() {}, classList: { toggle() {} } };
  const api = runInNewContext((await bundle.outputs[0]!.text()) + "\nmodule.exports", {
    module: {}, URL, Worker, HTMLCanvasElement: Canvas, location: { origin }, navigator: {}, devicePixelRatio: 1,
    document: {
      querySelector: () => box, createElement: () => new Canvas(), baseURI: origin + "/", body: { dataset: {} },
      addEventListener() {}, documentElement: { addEventListener() {} },
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }), ResizeObserver: class { observe() {} },
    addEventListener() {}, setTimeout: (run: () => void) => timers.push(run), clearTimeout() {},
  });
  const show = (screen: string) => api.sceneFor(screen, "", false, new Uint8Array(), 0, 0);
  show("title");
  timers.shift()!(); // Finish the first paint.
  timers.shift()!(); // The world list is still missing.
  expect(events).toEqual(["/flight-worker.js"]);
  const warm = Promise.resolve();
  api.titleWorld(origin + "/miami/", true, warm);
  await warm;
  expect(events).toEqual(["/flight-worker.js"]);
  show("spawn");
  expect(events).toEqual(["/flight-worker.js", "stop"]);
});

test("a spawn warm-up for the same world and place is not started again", () => {
  const live = { address: origin + "/open/", x: 3, z: 4, signal: { aborted: false }, done: false };
  expect(warmingThere(live, live.address, 3, 4)).toBe(true);
  expect(warmingThere(live, live.address, 3, 5)).toBe(false);
  expect(warmingThere(live, origin + "/other/", 3, 4)).toBe(false);
  expect(warmingThere({ ...live, signal: { aborted: true } }, live.address, 3, 4)).toBe(false);
  expect(warmingThere({ ...live, done: true }, live.address, 3, 4)).toBe(false);
  expect(warmingThere(null, live.address, 3, 4)).toBe(false);
});
