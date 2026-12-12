// Owner state by table: a kind registered on the server (server/ownstate.ts), and the readers a session reads the server
// by (client/core/readers.ts).

import { expect, test } from "bun:test";
import { Readers } from "../../client/core/readers.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { newScreenState, writeScreens, SHOW_VIDEO, NO_CHANNEL } from "../../shared/video/screen.ts";
import { CMD_TRIBE, TRIBE_LOG, OWN_TRIBE_LOG, OWN_EE, OWN_BUFFS, OWN_HELD, OWN_LOOK, OWN_MARKERS, OWN_PROGRESSION, OWN_RULES, OWN_SCREEN, OWN_SESSION, OWN_SLOTS, OWN_TRIBE, OWN_VITALS, OWN_VOICE, OWN_RIDE, OWN_WEIGHT, OWN_XP, S_OWN, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { CH_RELIABLE } from "../../shared/net/transport.ts";
import { STAT_NAMES } from "../../shared/sim/genome.ts";
import { V_FOOD, V_HEALTH } from "../../shared/sim/vitals.ts";
import { Harness } from "../fixtures/net.ts";
import { beat, keyAt, TestCluster, travel } from "../fixtures/cluster.ts";
import { ride, until } from "../kit/kit.ts";
import { JOB_HOME, JOB_WORK } from "../../server/ee/jobs.ts";
import { ballast, woods } from "../fixtures/wood-run.ts";

/** A kind no part of the game has. */
const OWN_TEST = 200;

/** Every S_OWN message the server sends over the harness's connection `i` from now on, as its kind and the bytes after it. */
function ownSent(h: Harness, i: number): number[][] {
  const got: number[][] = [];
  const peer = h.ends[i]!.peer;
  const send = peer.send.bind(peer);
  peer.send = (channel, data) => {
    if (data[0] === S_OWN) got.push([...data.subarray(1)]);
    send(channel, data);
  };
  return got;
}

test("a registered kind of owner state is sent in its place, and when it changes", () => {
  const h = new Harness({}, 1, 30);
  let version = 7;
  h.server.own.add({ kind: OWN_TEST, version: () => version, write: (w) => void w.u8(version) });
  expect(() => h.server.own.add({ kind: OWN_TEST, version: () => 0, write: () => {} })).toThrow("registered twice");

  const ada = h.join("ada");
  const sent = ownSent(h, 0);
  h.run(400);
  // The kinds a survivor with nothing open is first sent, in the order they are written. A kind the order does not name is last.
  const first = sent.map((m) => m[0]!).filter((k) => k !== OWN_SESSION);
  expect(first.slice(0, first.indexOf(OWN_TEST) + 1)).toEqual([OWN_LOOK, OWN_VITALS, OWN_SLOTS, OWN_RULES, OWN_VOICE, OWN_TRIBE, OWN_BUFFS, OWN_HELD, OWN_MARKERS, OWN_XP, OWN_PROGRESSION, OWN_WEIGHT, OWN_TEST]);
  const mine = (list: number[][]): number[][] => list.filter((m) => m[0] === OWN_TEST);
  expect(mine(sent)).toEqual([[OWN_TEST, 7]]);

  version = 8;
  h.run(100);
  expect(mine(sent)).toEqual([[OWN_TEST, 7], [OWN_TEST, 8]]);
  // The session has no reader for the kind, and reads the rest as ever.
  expect([ada.state, ada.hasVitals]).toEqual(["active", true]);

  // The same device over a new connection was sent nothing yet.
  const again = h.join("ada");
  const resent = ownSent(h, 1);
  h.run(400);
  expect(again.state).toBe("active");
  expect(mine(resent)).toEqual([[OWN_TEST, 8]]);
  expect(resent.map((m) => m[0])).toContain(OWN_SLOTS);
});

test("a session ignores a message and an owner kind that have no reader", () => {
  const h = new Harness({}, 1, 30);
  const ada = h.join("ada");
  h.run(400);
  const c = h.client(ada)!;
  const before = ada.stats.bytesIn;
  c.conn.send(CH_RELIABLE, new Uint8Array([250, 1, 2, 3]));
  c.conn.send(CH_RELIABLE, new Uint8Array([S_OWN, OWN_TEST, 1, 2, 3]));
  h.server.sendText(c, TEXT_NOTICE, "still here");
  h.run(100);
  expect(ada.stats.bytesIn).toBeGreaterThanOrEqual(before + 9);
  expect([ada.state, ada.log.at(-1)?.text]).toEqual(["active", "still here"]);

  // A table gives a kind one reader, and says whether a kind was read.
  const table = new Readers("test message");
  const read: number[] = [];
  table.add({ kind: 3, read: (_s, r) => void read.push(r.u8()) });
  expect(() => table.add({ kind: 3, read: () => {} })).toThrow("two readers");
  const r = new BitReader();
  r.reset(new Uint8Array([9]));
  expect([table.read(4, ada, r), table.read(3, ada, r), read]).toEqual([false, true, [9]]);
});

test("a gain of experience sends thirty bytes; a level sends the engrams and points too", () => {
  const h = new Harness({}, 1, 30, { dev: true });
  const ada = h.join("ada");
  h.run(400);
  h.say(ada, "enablecheats");
  const sent = ownSent(h, 0);
  h.say(ada, "addxp 2.5");
  // Experience, level and unspent points; a byte for each of twelve stats' spent points; melee, speed and crafting.
  expect(sent.filter((m) => m[0] === OWN_XP || m[0] === OWN_PROGRESSION).map((m) => [m[0], m.length - 1])).toEqual([[OWN_XP, 12 + 12 + 6]]);
  expect([ada.progress.xp, ada.progress.level]).toEqual([2.5, 1]);
  sent.length = 0;
  h.say(ada, "addxp 2.5");
  expect(sent.filter((m) => m[0] === OWN_XP || m[0] === OWN_PROGRESSION).map((m) => m[0])).toEqual([OWN_XP, OWN_PROGRESSION]);
  expect([ada.progress.xp, ada.progress.level, ada.progress.statPoints, ada.progress.engramPoints]).toEqual([5, 2, 1, 8]);
  expect([ada.progress.spent.length, ada.progress.melee, ada.progress.speed, ada.progress.crafting]).toEqual([12, 1, 1, 1]);
  // Points set by the cheat are sent at once: melee gains 5% a point and speed 1.5%.
  h.say(ada, "setstat melee 10");
  h.say(ada, "setstat speed 4");
  h.run(100);
  const melee = STAT_NAMES.indexOf("melee"), speed = STAT_NAMES.indexOf("speed");
  expect([ada.progress.spent[melee], ada.progress.spent[speed], ada.progress.melee, ada.progress.speed, ada.progress.statPoints]).toEqual([10, 4, 1.5, 1.06, 0]);
});

test("a rider is told its mount's name, level and shares; once off, nothing", () => {
  const h = new Harness({}, 1, 30, { dev: true });
  const ada = h.join("ada");
  h.run(400);
  h.say(ada, "enablecheats");
  expect(h.say(ada, "gmsummon parasaur 10")).toEqual(["summoned core:parasaur level 10, tamed and saddled"]);
  const rec = [...h.host.records.byPid.values()].find((r) => r.kind === h.reg.index.get("core:parasaur"))!;
  const mount = { e: h.host.records.entOf.get(rec.pid)! };
  rec.name = "Moss";
  // Halfway to its second level.
  rec.xp = h.host.progression.xpFor(rec, 2) / 2;
  const sent = ownSent(h, 0);
  const rides = (): number[][] => sent.filter((m) => m[0] === OWN_RIDE);
  ride(h, ada, mount.e);
  h.run(500);
  const share = (v: number, most: number): number => Math.round(Math.min(1, v / most) * 1000) / 1000;
  const sv = h.host.survival;
  const told = ada.mount!;
  expect([told.name, told.level, told.xp]).toEqual(["Moss", 10, 0.5]);
  expect(Math.abs(told.health - share(sv.value(rec, V_HEALTH), rec.vitals!.max[V_HEALTH]! / 1e6))).toBeLessThan(0.002);
  expect(Math.abs(told.food - share(sv.value(rec, V_FOOD), rec.vitals!.max[V_FOOD]! / 1e6))).toBeLessThan(0.002);
  expect(Math.abs(told.weight - share(rec.carryWeight![0], rec.carryWeight![1]))).toBeLessThan(0.002);
  // Twice a second at most.
  const before = rides().length;
  h.run(3000);
  expect(rides().length - before).toBeLessThanOrEqual(6);
  h.host.riding.dismount(h.client(ada)!);
  h.run(1000);
  expect(ada.mount).toBe(null);
  expect(rides().filter((m) => m.length === 2)).toEqual([[OWN_RIDE, 0]]);
});

test("a session keeps what the server says its screens play", () => {
  const h = new Harness({}, 1, 30);
  const ada = h.join("ada");
  h.run(400);
  const w = new BitWriter(64);
  writeScreens(w, [{ ...newScreenState(), manifest: "0123456789abcdef", show: SHOW_VIDEO, flags: 3, clip: 2, start: -450, next: 0 }]);
  h.client(ada)!.conn.send(CH_RELIABLE, new Uint8Array([S_OWN, OWN_SCREEN, ...w.bytes()]));
  h.run(60);
  expect(ada.screens).toEqual([{ manifest: "0123456789abcdef", show: SHOW_VIDEO, flags: 3, clip: 2, start: -450, next: 0, scene: -1, channel: NO_CHANNEL, epoch: 0, wall: 0 }]);
});

test("only the session watching a tribe log receives its newest forty lines", () => {
  const h = new Harness({}, 1, 30);
  const ada = h.join("ada"), bob = h.join("bob");
  h.run(400);
  const tribes = h.host.tribes;
  const owner = h.host.records.byPid.get(h.client(ada)!.pid)!;
  const member = h.host.records.byPid.get(h.client(bob)!.pid)!;
  expect(tribes.create(owner, "Herons")).toBe("");
  expect(tribes.invite(owner, member, true)).toBe("");
  expect(tribes.accept(member)).toBe("");
  const adaSent = ownSent(h, 0), bobSent = ownSent(h, 1);
  const logs = (sent: number[][]) => sent.filter(m => m[0] === OWN_TRIBE_LOG);
  const watch = (on: boolean) => ada.command(CMD_TRIBE, w => { w.u8(TRIBE_LOG); w.bool(on); });
  const lines = Array.from({ length: 41 }, (_, i) => `${i} ${"河".repeat(156)}`);
  for (const text of lines) tribes.writeLog(owner.team, text);
  h.run(100);
  expect(logs(adaSent)).toHaveLength(0);
  watch(true);
  h.run(100);
  expect(logs(adaSent)).toHaveLength(1);
  expect(ada.tribe.log.map(l => l.text)).toEqual(lines.slice(1).reverse());
  tribes.writeLog(owner.team, "The gate opened.");
  h.run(100);
  expect(ada.tribe.log[0]?.text).toBe("The gate opened.");
  watch(false);
  h.run(100);
  tribes.writeLog(owner.team, "The gate closed.");
  h.run(100);
  expect(logs(adaSent)).toHaveLength(2);
  expect(logs(bobSent)).toHaveLength(0);
  watch(true);
  h.run(100);
  expect(ada.tribe.log[0]?.text).toBe("The gate closed.");
  h.say(ada, "tribe leave");
  h.say(ada, "tribe create Owls");
  expect(logs(adaSent)).toHaveLength(3);
  expect(ada.tribe.log).toEqual([]);
});

test("setting a webhook changes just one bit in the tribe packet", () => {
  const h = new Harness({}, 1, 30);
  const ada = h.join("ada");
  h.run(400);
  const sent = ownSent(h, 0);
  h.say(ada, "tribe create Herons");
  const before = sent.findLast(m => m[0] === OWN_TRIBE)!;
  const url = "https://discord.com/api/webhooks/123456789012345678/" + "Ab9_xY-".repeat(10);
  h.say(ada, "tribe discord " + url);
  const after = sent.findLast(m => m[0] === OWN_TRIBE)!;
  expect(ada.tribe.discord).toBe(true);
  expect(after.length).toBe(before.length);
  const changed = after.map((byte, i) => byte ^ before[i]!).filter(bits => bits !== 0);
  expect(changed).toHaveLength(1);
  expect(changed[0]! & (changed[0]! - 1)).toBe(0);
});

test("tribes receive their own changes and only owners receive offers", () => {
  const h = new Harness({}, 1, 30);
  const ada = h.join("ada"), bob = h.join("bob"), cy = h.join("cy");
  h.run(400);
  const tribes = h.host.tribes;
  const record = (session: typeof ada) => h.host.records.byPid.get(h.client(session)!.pid)!;
  h.say(ada, "tribe create Herons");
  h.say(bob, "tribe create Owls");
  expect(tribes.invite(record(bob), record(cy), true)).toBe("");
  expect(tribes.accept(record(cy))).toBe("");
  h.run(100);
  const sent = ownSent(h, 0);
  h.say(bob, "tribe name Raptors");
  h.world.tick += 5 * TICK_RATE;
  h.run(100);
  expect(sent.filter(m => m[0] === OWN_TRIBE)).toHaveLength(0);
  h.say(ada, "alliance propose Raptors as Flock");
  expect(ada.tribe.offers).toEqual([{ incoming: false, team: bob.tribe.team, tribe: "Raptors", alliance: 0, name: "Flock" }]);
  expect(bob.tribe.offers).toEqual([{ incoming: true, team: ada.tribe.team, tribe: "Herons", alliance: 0, name: "Flock" }]);
  expect(cy.tribe.offers).toEqual([]);
  h.say(bob, "alliance accept Herons");
  expect(cy.tribe.alliances[0]?.tribes.toSorted()).toEqual(["Herons", "Raptors"]);
  expect(cy.tribe.alliances[0]?.name).toBe("Flock");
  expect(ada.tribe.offers).toEqual([]);
});

test("the tribe roster shows a traveller's world and connection there", () => {
  const cluster = new TestCluster();
  const clock = { ms: Date.now() };
  const island = cluster.server("Island", "roster", clock);
  const valley = cluster.server("Valley", "roster", clock);
  try {
    const ada = cluster.survivor(island, "ada"), bob = cluster.survivor(island, "bob");
    const { h } = island, tribes = h.host.tribes;
    h.host.setSetting("MaxNumberOfPlayersInTribe", "6");
    expect(tribes.create(ada.me, "Herons")).toBe("");
    expect(tribes.invite(ada.me, bob.me, true)).toBe("");
    expect(tribes.accept(bob.me)).toBe("");
    const ticket = travel(island, bob.session, valley.world);
    expect(ticket).toBeInstanceOf(Uint8Array);
    const there = valley.h.join("bob", {}, { key: keyAt("bob", valley.world), ticket: ticket as Uint8Array });
    valley.h.run(400);
    beat(valley, island);
    h.run(100);
    const panel = ada.session.tribe;
    expect([panel.count, panel.cap]).toEqual([2, 6]);
    expect(panel.members).toEqual([
      { name: "ada", world: "Island", owner: true, online: true },
      { name: "bob", world: "Valley", owner: false, online: true },
    ]);
    there.close();
    valley.h.run(100);
    beat(valley, island);
    h.run(100);
    expect(panel.members[1]?.online).toBe(false);
  } finally {
    island.h.host.shutdown();
    valley.h.host.shutdown();
    cluster.cleanup();
  }
});

test("Sir. EE is told to his own player when something of him changes, and not otherwise", () => {
  const h = new Harness({}, 1, 30, { dev: true, wild: false });
  try {
    const ada = h.join("ada");
    const sent = ownSent(h, 0);
    const told = (): number => sent.filter((m) => m[0] === OWN_EE).length;
    h.run(2000);
    // A survivor who never called him is sent nothing of him.
    expect(told()).toBe(0);
    h.say(ada, "ee call");
    expect(told()).toBe(1);
    h.run(3000);
    expect(told()).toBe(1);
    // Sent off: he leads, and what he is doing is told once. Stopped: once more.
    const at = h.world.ents, e = h.ent(ada);
    h.say(ada, `ee go ${at.x[e]! + 40} ${at.z[e]!}`);
    expect(told()).toBe(2);
    h.run(2000);
    expect(told()).toBe(2);
    h.say(ada, "ee stop");
    const stopped = told();
    expect(stopped).toBeGreaterThan(2);
    // Why a lead ended is not taken back ten seconds on: the page lets it go itself.
    h.run(12000);
    expect(told()).toBe(stopped);
    // A new connection of the same survivor is told how he stands.
    h.join("ada");
    const again = ownSent(h, 1);
    h.run(600);
    expect(again.filter((m) => m[0] === OWN_EE)).toHaveLength(1);
  } finally {
    h.host.shutdown();
  }
});

test("of a job Sir. EE's player is told each step and each trip, and nothing for a swing", () => {
  const { h, ada, c, st } = woods({ off: 12 });
  try {
    ballast(h, ada, 55);
    const sent = ownSent(h, 0), harvest = h.host.harvest!;
    const told = (): number => sent.filter((m) => m[0] === OWN_EE).length;
    const step = (): number | undefined => h.host.jobs.of(c)?.step;
    h.say(ada, "ee wood");
    expect(until(h, () => step() === JOB_WORK, 20)).toBe(true);
    // Five swings land, and a tree may fall to them: his page hears nothing of him.
    const at = told(), hits = harvest.hits;
    expect(until(h, () => harvest.hits >= hits + 5, 20)).toBe(true);
    expect([told(), step() === JOB_WORK || step() === JOB_WORK - 1]).toEqual([at, true]);
    // The load is full and he turns for home: told once. Stored, with the trip counted and the way back begun: once more.
    expect(until(h, () => step() === JOB_HOME, 30)).toBe(true);
    h.run(100);
    expect(told()).toBe(at + 1);
    expect(until(h, () => st.trips === 1, 30)).toBe(true);
    h.run(100);
    expect(told()).toBe(at + 2);
  } finally {
    h.host.shutdown();
  }
});
