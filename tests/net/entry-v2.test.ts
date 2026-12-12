import { Harness, testKey } from "../fixtures/net.ts";
import { SESSION_CREATING, SESSION_ALIVE, REJECT_NAME, REJECT_PASSWORD } from "../../shared/net/protocol.ts";
import { expect, test } from "bun:test";
import { SurvivorActivity } from "../../server/survivor-activity.ts";
import { EntityRecord, hashKey } from "../../server/records.ts";
import { SurvivorAccess, ownsSurvivor } from "../../server/survivor-access.ts";
import type { Host } from "../../server/host.ts";
import { Rules } from "../../server/settings/rules.ts";
import { SignIn } from "../../server/signin/method.ts";
import { nearGuess, placeKey, readLaunch, readPlace, type EntrySurvivor } from "../../client/core/entry-state.ts";
import { afterSignIn, forgetWorld, groupWorlds, homeMap, keepIntent, mapsOf, mergeRosters, ROSTER_KEY, startMaps, takeIntent } from "../../client/core/entry-worlds.ts";
import { needsList } from "../../client/core/entry-card.ts";
import { MIAMI_FLIGHT, flightPosition } from "../../client/core/title-route.ts";
import { defaultLook } from "../../shared/anim/look.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const post = (d: object) =>
  new Request("https://directory.example/directory", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(d),
  });

test("browser approval is scoped to a survivor, survives a new access service and recovery consumes its secret", async () => {
  const owner = "11".repeat(16),
    other = "22".repeat(16),
    third = "33".repeat(16),
    unhex = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));
  const a = new EntityRecord(1, 1),
    b = new EntityRecord(2, 1);
  a.name = "Reef";
  b.name = "Bay";
  a.keyHash = b.keyHash = hashKey(unhex(owner));
  const host = {
    records: {
      byPid: new Map([
        [1, a],
        [2, b],
      ]),
      dirty: new Set<number>(),
    },
    activity: { summary: () => ({ lastLogin: null, playMs: null }) },
    game: { clients: [] },
    signin: new SignIn(new Rules()),
    progression: { levelOf: () => 1 },
    survivorIds: () => [1, 2].values(),
    survivorRecord: (name: string) => [a, b].find((r) => r.name === name),
  } as unknown as Host;
  let service = new SurvivorAccess(host);
  const ask = (action: string, key: string, data: object = {}) => service.answer(post({ action, key, ...data }), "local");
  const { code } = (await (await ask("pair", other)).json()) as { code: string };
  expect((await ask("approve", third, { name: a.name, code })).status).toBe(403);
  expect((await ask("approve", owner, { name: a.name, code })).ok).toBe(true);
  expect((await ask("approve", owner, { name: b.name, code })).status).toBe(410);
  expect(((await (await ask("poll", other, { code })).json()) as { survivor: { name: string } }).survivor.name).toBe("Reef");
  expect((await ask("poll", owner, { code })).status).toBe(410);
  service = new SurvivorAccess(host);
  expect(
    ((await (await ask("roster", other)).json()) as { survivors: { name: string }[] }).survivors.map((r: { name: string }) => r.name),
  ).toEqual(["Reef"]);
  const backup = ((await (await ask("backup", other, { name: a.name })).json()) as { code: string }).code;
  expect((await ask("recover", third, { name: a.name, code: backup })).ok).toBe(true);
  expect((await ask("recover", other, { name: a.name, code: backup })).status).toBe(403);
  expect(ownsSurvivor(a, unhex(owner))).toBe(true);
  expect(ownsSurvivor(b, unhex(third))).toBe(false);
});
test("a direct join asks for the default ground only without a better place", () => {
  const spawn = { x: 150, z: 60 }, other = { x: 35, z: 12 }, last = { x: 70, z: 120 };
  const resume = { intent: "resume" as const, name: "Reef", password: "" };
  const places = [spawn, other];
  expect(nearGuess(null, [], () => null)).toBeNull();
  expect(nearGuess(null, places, () => null, last)).toEqual(last);
  expect(nearGuess(null, places, () => last, spawn)).toEqual(last);
  expect(nearGuess(resume, places, () => null, spawn)).toBeNull();
  expect(nearGuess({ ...resume, ...other }, places, () => last, spawn)).toEqual(other);
  expect(nearGuess({ ...resume, intent: "create", spawn: 1 }, places, () => last, spawn)).toEqual(other);
  expect(nearGuess({ ...resume, intent: "create", spawn: 2 }, places, () => last, spawn)).toBeNull();
});

test("new and returning entry intents remain distinct and the mounted flight repeats at the cut", () => {
  const draft = { intent: "create" as const, name: "Reef", password: "", look: Array.from(defaultLook()), spawn: 2 };
  expect(readLaunch(JSON.stringify(draft))).toEqual(draft);
  expect(readLaunch(JSON.stringify({ ...draft, spawn: -1 }))).toBeNull();
  expect(readLaunch(JSON.stringify({ ...draft, name: " " }))).toBeNull();
  expect(readLaunch(JSON.stringify({ intent: "resume", name: "Reef", password: "" }))?.intent).toBe("resume");
  // A resume may say where the survivor was, which the game page asks for the ground of first.
  expect(readLaunch(JSON.stringify({ intent: "resume", name: "Reef", password: "", x: 120.5, z: -40 }))).toEqual({ intent: "resume", name: "Reef", password: "", x: 120.5, z: -40 });
  expect(readLaunch(JSON.stringify({ intent: "resume", name: "Reef", password: "", x: "1", z: 2 }))).toEqual({ intent: "resume", name: "Reef", password: "" });
  expect([readPlace('{"x":3,"z":4}'), readPlace('{"x":3}'), readPlace("nope"), readPlace(null)]).toEqual([{ x: 3, z: 4 }, null, null, null]);
  expect(placeKey("/miami/play.html", "Reef")).toBe(placeKey("/miami/", "Reef"));
  expect(flightPosition(0)).toEqual(flightPosition(MIAMI_FLIGHT.seconds));
  expect(flightPosition(18)).toEqual(flightPosition(18 + MIAMI_FLIGHT.seconds));
});

test("a protected world commits one named draft, accepts its interrupted retry and keeps different drafts apart", () => {
  const h = new Harness({ password: "reef" }),
    request = testKey("transaction"),
    opts = { intent: "create" as const, look: null, password: "reef", createRequest: request },
    name = "Harbour";
  const denied = h.join(name, {}, { ...opts, password: "wrong" });
  h.run(300);
  expect(denied.closeReason).toBe(REJECT_PASSWORD);
  const missing = h.join(name, {}, { ...opts, intent: "resume" });
  h.run(300);
  expect(missing.closeReason).toBe(REJECT_NAME);
  const c = h.join(name, {}, opts);
  h.run(400);
  expect(c.sessionState).toBe(SESSION_CREATING);
  const clash = h.join(name, {}, { ...opts, createRequest: testKey("different") });
  h.run(300);
  expect(clash.closeReason).toBe(REJECT_NAME);
  c.create(defaultLook(), 255);
  h.run(400);
  expect(c.sessionState).toBe(SESSION_CREATING);
  c.create(defaultLook(), 1);
  h.run(400);
  expect(c.sessionState).toBe(SESSION_ALIVE);
  const at = h.host.world.spawns[1]!;
  const body = h.host.game.clients.find(client => client?.active && client.name === name)!.body;
  expect(Math.hypot(body.x - at.x, body.z - at.z)).toBeLessThan(5);
  const pid = h.host.survivorRecord(name)!.pid;
  const retry = h.join(name, {}, opts);
  h.run(400);
  expect(retry.sessionState).toBe(SESSION_ALIVE);
  expect(retry.state).toBe("active");
  expect(c.state).toBe("closed");
  expect(h.host.survivorRecord(name)!.pid).toBe(pid);
  const taken = h.join(name, {}, { ...opts, createRequest: testKey("different") });
  h.run(300);
  expect(taken.closeReason).toBe(REJECT_NAME);
  const stranger = h.join(name, {}, { ...opts, key: testKey("new-device") });
  h.run(300);
  expect(stranger.state).toBe("closed");
  h.host.shutdown();
});

test("survivor play time follows the connection through checkpoints, repeated exits and returns", () => {
  const h = new Harness(),
    rec = h.host.records.create(h.reg.index.get("core:survivor")!, "Kai");
  let now = 2000;
  const meter = () =>
    new SurvivorActivity(
      h.host.records,
      () => 100000 + now,
      () => now,
    );
  const activity = meter();
  expect(activity.summary(rec)).toEqual({ lastLogin: null, playMs: null });
  activity.login(rec.pid);
  now += 1500;
  activity.checkpointAll();
  activity.login(rec.pid);
  now += 500;
  activity.leave(rec.pid);
  now += 30000;
  activity.leave(rec.pid);
  const again = meter();
  expect(again.summary(rec)).toEqual({ lastLogin: 102000, playMs: 2000 });
  again.login(rec.pid);
  now += 4000;
  expect(again.summary(rec)).toEqual({ lastLogin: 134000, playMs: 6000 });
  h.host.shutdown();
});

test("a survivor stops accruing time on disconnect and restores its activity from the world save", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-activity-"));
  const opts = { dbPath: join(dir, "world.sqlite"), dev: true, startingCreatures: 0 };
  let h: Harness | undefined;
  try {
    h = new Harness({ lingerTicks: 300 }, 1, 60, opts);
    const c = h.join("Piper");
    h.run(650);
    expect(c.sessionState).toBe(SESSION_ALIVE);
    const rec = h.host.survivorRecord("Piper")!;
    h.ends[0]!.close();
    h.run(120);
    const left = h.host.activity.summary(rec);
    expect(left.lastLogin!).toBeGreaterThan(0);
    expect(left.playMs!).toBeGreaterThan(0);
    h.run(700);
    expect(h.host.activity.summary(rec)).toEqual(left);
    h.host.shutdown();
    h = undefined;
    h = new Harness({}, 1, 60, opts);
    const restored = h.host.survivorRecord("Piper")!;
    expect(h.host.activity.summary(restored)).toEqual(left);
    h.join("Piper", {}, { intent: "resume" });
    h.run(500);
    const resumed = h.host.activity.summary(restored);
    expect(resumed.lastLogin!).toBeGreaterThan(left.lastLogin!);
    expect(resumed.playMs!).toBeGreaterThan(left.playMs!);
  } finally {
    h?.host.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
});

const miami = { address: "https://tst.example/miami/", name: "Miami", map: "Miami", players: 2, max: 10, cluster: "fifty", world: "Fifty", signin: { method: "discord" } };
const vegas = { address: "https://tst.example/las-vegas/", name: "Las Vegas", map: "Las Vegas", players: 1, max: 10, cluster: "fifty", world: "Fifty" };
const survivor = (id: number, name: string): EntrySurvivor => ({ id, name, level: 1, dead: false, look: null });
const memoryStore = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

test("one cluster's maps make one world card, and a lone map stays its own row", () => {
  const lone = { address: "https://solo.example/miami/", name: "Solo", map: "Miami", players: 0, max: 5 };
  // The same cluster name on another origin is another world.
  const far = { ...vegas, address: "https://far.example/las-vegas/" };
  const worlds = groupWorlds([miami, lone, vegas, far]);
  expect(worlds.length).toBe(3);
  expect(worlds[0]).toMatchObject({ address: miami.address, name: "Fifty", players: 3, max: 20, signin: { method: "discord" } });
  expect(worlds[0]!.maps!.map((m) => m.map)).toEqual(["Miami", "Las Vegas"]);
  expect(worlds[1]).toBe(lone);
  // A cluster with one map up is still named as its world.
  expect(worlds[2]).toMatchObject({ address: far.address, name: "Fifty", map: "Las Vegas" });
  expect(groupWorlds([{ ...miami, max: 0 }, vegas])[0]!.max).toBe(0);
});

test("a world opens on its last played map, else the page's own, else one with room", () => {
  expect(homeMap([miami, vegas], vegas.address, miami.address)).toBe(vegas);
  expect(homeMap([miami, vegas], null, vegas.address)).toBe(vegas);
  expect(homeMap([{ ...miami, players: 10 }, vegas], null, null)).toBe(vegas);
  const home = { ...miami, spawns: [] };
  expect(mapsOf([vegas, miami, { ...vegas, cluster: "" }], home)).toEqual([vegas, home]);
  expect(mapsOf([vegas], { ...miami, cluster: "" })).toEqual([{ ...miami, cluster: "" }]);
});

test("a merged roster names each survivor's map and each map that did not answer", () => {
  const la = { ...vegas, address: "https://tst.example/los-angeles/", name: "LA", map: "Los Angeles" };
  const { rows, silent } = mergeRosters([miami, vegas, la], [[survivor(1, "Reef")], [survivor(1, "Kai")], null]);
  expect(rows.map((r) => [r.name, r.map, r.world])).toEqual([["Reef", "Miami", miami.address], ["Kai", "Las Vegas", vegas.address]]);
  expect(silent).toEqual(["Los Angeles is not answering; survivors there are not shown."]);
});

test("signing out forgets the world's survivors, last played maps and name", () => {
  const store = memoryStore(), other = "https://solo.example/miami/";
  const row = (name: string, world: string) => ({ ...survivor(1, name), world, server: "", map: "", played: 1, account: "ab12" });
  store.setItem(ROSTER_KEY, JSON.stringify([row("Reef", miami.address), row("Kai", vegas.address), row("Solo", other)]));
  store.setItem("snark.played." + miami.address, JSON.stringify({ name: "Reef", time: 5 }));
  store.setItem("snark.played." + other, JSON.stringify({ name: "Solo", time: 4 }));
  store.setItem("snark.name", "Kai");
  forgetWorld(store, [miami.address, vegas.address]);
  expect(JSON.parse(store.getItem(ROSTER_KEY)!).map((r: { name: string }) => r.name)).toEqual(["Solo"]);
  expect([...store.m.keys()].filter((k) => k.startsWith("snark.played."))).toEqual(["snark.played." + other]);
  expect(store.getItem("snark.name")).toBeNull();
  store.setItem("snark.name", "Solo");
  forgetWorld(store, [miami.address]);
  expect(store.getItem("snark.name")).toBe("Solo");
});

test("back from signing in, create goes on to create and an empty roster too", () => {
  const store = memoryStore();
  keepIntent(store, "create", miami.address);
  expect(takeIntent(store, miami.address)).toBe("create");
  expect(takeIntent(store, miami.address)).toBeNull();
  keepIntent(store, "play", miami.address);
  expect(takeIntent(store, vegas.address)).toBeNull();
  expect(afterSignIn("create", 3)).toBe("create");
  expect(afterSignIn("play", 0)).toBe("create");
  expect(afterSignIn("roster", 2)).toBe("roster");
});

test("a new survivor in a world of two maps is asked which map first", () => {
  const origin = "https://tst.example";
  expect(startMaps([miami, vegas], origin)).toEqual([miami, vegas]);
  // One map left goes straight to its spawn points: no map step.
  expect(startMaps([miami, { ...vegas, online: false }], origin)).toEqual([miami]);
  expect(startMaps([miami, { ...vegas, address: "https://far.example/las-vegas/" }], origin)).toEqual([miami]);
});

test("the sign-in screen lists what a world asks, marking what a refused account lacks", () => {
  const needs = { guild: "Reef Club", invite: "https://discord.gg/reef", roles: ["Survivor", "Helper"], channel: "lobby", help: "Ask in #welcome.", link: "https://discord.com/channels/1/2", missing: "" };
  const items = (html: string) => [...html.matchAll(/<li( class="(\w+)")?>/g)].map((m) => m[2] ?? "");
  const before = needsList("Fifty", needs, false);
  expect(items(before)).toEqual(["", "", ""]);
  for (const text of ["<b>Reef Club</b>", 'href="https://discord.gg/reef"', "<b>Survivor</b> or <b>Helper</b>", "<b>#lobby</b>", "Ask in #welcome.", 'href="https://discord.com/channels/1/2"']) expect(before).toContain(text);
  expect(items(needsList("Fifty", { ...needs, missing: "member" }, true))).toEqual(["lacks", "", ""]);
  expect(needsList("Fifty", { ...needs, missing: "pending" }, true)).toContain("Finish the rules screen of");
  expect(items(needsList("Fifty", { ...needs, missing: "role" }, true))).toEqual(["has", "lacks", ""]);
  expect(items(needsList("Fifty", { ...needs, missing: "channel" }, true))).toEqual(["has", "has", "lacks"]);
  // A world that asks only for a Discord account, with nothing to say, shows nothing.
  expect(needsList("Fifty", { ...needs, guild: "", roles: [], channel: "", help: "", link: "" }, false)).toBe("");
});
