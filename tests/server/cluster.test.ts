// Servers of one cluster, two or three in one process with one folder: survivors travel between them with what they carry,
// and nothing is lost or made twice whichever server stops, is restored from a backup, or is raced (planning/architecture/transfers.md).

import { TRAVEL_SHOW_TICKS } from "../../server/teleport.ts";
import { afterAll, expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { arrivalOf } from "../../client/core/travel.ts";
import { KEY_TRAVEL_BUTTON } from "../../client/core/ui/travel.ts";
import { TICKET_SECONDS } from "../../server/cluster/cluster.ts";
import { LIVE_MS } from "../../server/cluster/folder.ts";
import { clusterList } from "../../server/main.ts";
import { idText } from "../../server/survivor-ids.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BitWriter } from "../../shared/net/codec.ts";
import { CMD_SHOP, nextCommandSeq, REJECT_TRAVEL, SESSION_ALIVE, SESSION_DEAD, writeCommand } from "../../shared/net/protocol.ts";
import { SHOP_BUY, SHOP_SELL, writeAsk } from "../../shared/net/shop.ts";
import { CH_RELIABLE } from "../../shared/net/transport.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { Rng } from "../../shared/rng.ts";
import { rollWild } from "../../shared/sim/genome.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { dayOf } from "../../shared/shop/book.ts";
import { POINTS_MOST } from "../../shared/shop/rules.ts";
import { V_FOOD } from "../../shared/sim/vitals.ts";
import { TestCluster, beat, commit, crash, from, keyAt, places, rec, rise, shift, terminal, travel } from "../fixtures/cluster.ts";
import { koruMap } from "../fixtures/koru.ts";
import { listener } from "../fixtures/module.ts";
import { corePackBytes } from "../fixtures/pack.ts";
import { sampleShop } from "../fixtures/shop.ts";

const t = new TestCluster();
afterAll(() => t.cleanup());
const reg = t.reg;
const id = (name: string): number => t.id(name);
const server = t.server.bind(t);
const audit = t.audit.bind(t);
const survivor = t.survivor.bind(t);

test("a world sees connected survivors on live peers", () => {
  const clock = { ms: Date.now() };
  const a = server("Island", "online", clock);
  const b = server("Miami", "online", clock);
  const peers = a.h.host.cluster!.online;
  const ada = survivor(b, "ada");
  const bob = survivor(b, "bob");
  beat(b, a);
  expect(peers.get(b.world)).toEqual(new Set([idText(ada.me), idText(bob.me)]));
  expect(peers.has(a.world)).toBe(false);

  ada.session.close();
  b.h.run(100);
  beat(b, a);
  expect(peers.get(b.world)).toEqual(new Set([idText(bob.me)]));

  clock.ms += LIVE_MS;
  beat(a);
  expect(peers.has(b.world)).toBe(false);
  beat(b, a);
  expect(peers.get(b.world)?.has(idText(bob.me))).toBe(true);
  b.h.host.shutdown();
  beat(a);
  expect(peers.has(b.world)).toBe(false);
  a.h.host.shutdown();
});

test("a map with a landmark of its own and a map without are one cluster: a survivor travels between them, and the landmark's own definitions stay", () => {
  const clock = { ms: Date.now() };
  const a = server("Miami", "landmark", clock, { host: { map: writeMap(koruMap()) } });
  const b = server("Tampa", "landmark", clock);
  const [here, there] = [a.h.host.world.reg, b.h.host.world.reg];
  expect([here.baseHash === there.baseHash, here.coreHash === there.coreHash, there.own.size]).toEqual([false, true, 0]);
  expect([...here.own].every((k) => here.ids[k]!.startsWith("koru:"))).toBe(true);
  beat(a, b);
  expect([a.h.host.cluster!.destinations().map((d) => d.why), b.h.host.cluster!.destinations().map((d) => d.why)]).toEqual([[""], [""]]);
  const ada = a.h.join("ada", {}, { key: keyAt("ada", 1) });
  a.h.run(300);
  const me = rec(a, "ada")!;
  a.h.host.items.mint(me, id("stone"), 5);
  expect(travel(a, ada, b.world)).toBeInstanceOf(Uint8Array);
  expect(a.h.host.records.byPid.has(me.pid)).toBe(false);
});

test("a survivor goes from one map to another and back with its level, engrams, look, tribe and all it carries, while its base and tames stay", () => {
  const clock = { ms: Date.now() };
  const a = server("Island", "trip", clock);
  const b = server("Miami", "trip", clock);
  expect([a.world, b.world]).toEqual([1, 2]);
  const ada = a.h.join("ada", {}, { key: keyAt("ada", 1) });
  a.h.run(300);
  const me = rec(a, "ada")!;
  const { items, tribes, records } = a.h.host;
  expect(tribes.create(me, "Raptors")).toBe("");
  const team = me.team;
  // A team means the same on every server of the cluster: the world that made it is in its number.
  expect(Math.floor(team / (1 << 20))).toBe(1);
  me.xp = 12345;
  me.engrams.push(id("engram-waterskin"));
  const look = me.look!.slice();
  items.mint(me, id("stone"), 40);
  items.mint(me, id("hatchet"), 1, 3);
  const inv = items.inv(me);
  const hatchet = inv.item.indexOf(id("hatchet"));
  items.wear(me, hatchet, 7);
  items.mint(me, id("hatchet"), 1, 2, 0, -1, "", FLAG_BLUEPRINT);
  items.mint(me, id("berry"), 10);
  const berry = inv.item.indexOf(id("berry"));
  const spoilLeft = inv.spoilAt[berry]! - a.h.world.tick;
  // A fertilised egg taken up: its item stands for its record, which goes with it.
  const egg = records.create(id("egg_dodo"), "dodo egg");
  egg.genome = rollWild(new Rng(5), 5, reg.colorSet[id("dodo")]!);
  egg.x = a.h.world.ents.x[a.h.ent(ada)]! + 1;
  egg.z = a.h.world.ents.z[a.h.ent(ada)]!;
  egg.y = a.h.world.hf.heightAt(egg.x, egg.z);
  egg.egg = { species: id("dodo"), span: 9000, hatchAt: a.h.world.tick + 9000, carrier: 0 };
  a.h.host.death.place(egg);
  expect(a.h.host.eggs.takeUp(me, egg)).toBe(0);
  const eggLeft = egg.egg.hatchAt;
  // A base and a tame stay behind, the tribe's.
  const wall = a.h.world.structs.add(id("wall"), 250, 1.5, 230, 0, team, 500);
  const pet = a.h.host.records.byPid.get(a.h.world.ents.pid[a.h.host.spawnCreature("core:dodo", 240, 240, 4)]!)!;
  pet.team = team;
  a.h.run(300);
  const carried = new Map(items.held(me));
  const pid = me.pid;
  // It leaves from a dozen metres off the spawn point.
  const stood = shift(a, ada, 10, 7);
  expect(Math.hypot(stood[0] - a.h.world.spawn.x, stood[1] - a.h.world.spawn.z)).toBeGreaterThan(10);
  const hunger = -me.vitals!.rate[V_FOOD]!;
  const fed = me.vitals!.at(V_FOOD, a.h.world.tick);
  expect(hunger).toBeGreaterThan(0);
  expect(audit(a, b)).toEqual([]);

  const ticket = travel(a, ada, b.world);
  expect(ticket).toBeInstanceOf(Uint8Array);
  expect([records.byPid.has(pid), records.byPid.has(egg.pid), ada.state]).toEqual([false, false, "closed"]);
  expect(items.audit()).toEqual([]);
  // Away from the island, the tribe there lists nobody and is gone; its base and tame keep their team.
  expect([tribes.byId.has(team), a.h.world.structs.chunks[Math.floor(wall / 65536)]!.owner[wall & 0xffff], pet.team]).toEqual([false, team, team]);
  expect(audit(a, b)).toEqual([]);

  clock.ms += 30_000;
  beat(a, b);
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket: ticket as Uint8Array });
  b.h.run(400);
  expect(there.state).toBe("active");
  // It is shown the spawn screen, bodiless and alive, with what it carries out of everyone's reach until it chooses.
  expect([there.sessionState, there.arriving, b.h.ent(there), there.respawnPoints.map((p) => p.name)]).toEqual([SESSION_DEAD, true, -1, b.h.world.spawns.map((p) => p.name)]);
  rise(b, there);
  expect([there.sessionState, there.arriving]).toEqual([SESSION_ALIVE, false]);
  const at = rec(b, "ada")!;
  expect([at.pid, at.xp, at.engrams.includes(id("engram-waterskin")), [...at.look!], at.team]).toEqual([pid, 12345, true, [...look], team]);
  expect(b.h.host.tribes.of(at)).toMatchObject({ id: team, name: "Raptors", owner: pid });
  const binv = b.h.host.items.inv(at);
  expect(new Map(b.h.host.items.held(at))).toEqual(carried);
  const h2 = binv.item.indexOf(id("hatchet"));
  expect([binv.quality[h2], binv.dur[h2]]).toEqual([3, inv.dur[hatchet]!]);
  expect(binv.flags.includes(FLAG_BLUEPRINT)).toBe(true);
  // The berries spoil on: what was left less the leaving show and the half minute in transit.
  const b2 = binv.item.indexOf(id("berry"));
  expect(Math.abs(binv.spoilAt[b2]! - b.h.world.tick - (spoilLeft - 30 * TICK_RATE - TRAVEL_SHOW_TICKS))).toBeLessThanOrEqual(2 * TICK_RATE);
  const held = b.h.host.records.byPid.get(egg.pid)!;
  expect([held.egg!.carrier, held.egg!.hatchAt, binv.ref![binv.item.indexOf(id("dodo_egg_fertile"))]]).toEqual([egg.pid, eggLeft, egg.pid]);
  // It rose at the first spawn point, as it chose.
  expect(from(b, there, [b.h.world.spawn.x, b.h.world.spawn.z])).toBeLessThan(8);
  // Its own clock stopped while it was away, as a survivor's does out of the world: the half minute cost it no food.
  expect(fed - at.vitals!.at(V_FOOD, b.h.world.tick)).toBeLessThan(hunger * 2 * TICK_RATE);
  expect(b.h.host.items.audit()).toEqual([]);
  expect(audit(a, b)).toEqual([]);

  // And back, with the egg and all, to rise at a bed its tribe has on the island, not where it stood when it left.
  const bed = a.h.world.structs.add(id("bed"), 246, a.h.world.hf.heightAt(246, 233) + a.h.reg.halfY[id("bed")]!, 233, 0, team, 1000);
  a.h.host.fixtures.ensure(bed);
  b.h.run(1000);
  beat(a, b);
  const back = travel(b, there, a.world);
  expect(back).toBeInstanceOf(Uint8Array);
  commit(a, b);
  const home = a.h.join("ada", {}, { key: keyAt("ada", 1), ticket: back as Uint8Array });
  a.h.run(400);
  expect(home.state).toBe("active");
  expect(home.respawnPoints.map((p) => p.name).slice(a.h.world.spawns.length).length).toBe(1);
  rise(a, home, a.h.world.spawns.length);
  const again = rec(a, "ada")!;
  expect([again.pid, again.xp, again.team, again.rank]).toEqual([pid, 12345, team, 2]);
  expect(new Map(items.held(again))).toEqual(carried);
  expect([from(a, home, [246, 233]) < 1, from(a, home, stood) > 10]).toEqual([true, true]);
  expect(tribes.of(again)).toMatchObject({ id: team, name: "Raptors", owner: pid });
  expect(a.h.host.tribes.may(again, a.h.world.structs.chunks[Math.floor(wall / 65536)]!.owner[wall & 0xffff]!)).toBe(true);
  expect(a.h.host.tribes.may(again, pet.team)).toBe(true);
  // On Miami the tribe is gone with its one member.
  expect(b.h.host.tribes.byId.has(team)).toBe(false);
  expect(audit(a, b)).toEqual([]);
  // Both saves record both transfers, each a burn on leaving and a mint on arriving.
  expect(a.h.host.persistence!.transferRows.map((t) => t.dir)).toEqual([0, 1]);
  expect(b.h.host.persistence!.transferRows.map((t) => t.dir)).toEqual([1, 0]);
  expect([items.sent[id("stone")], items.received[id("stone")], b.h.host.items.sent[id("stone")], b.h.host.items.received[id("stone")]]).toEqual([40, 40, 40, 40]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("a survivor pays once from wallet and bank on a round trip between maps", () => {
  const clock = { ms: Date.now() };
  const argv = ["?ShopEnabled=True", "?ShopBank=True"];
  const a = server("Island", "points", clock, { argv });
  const b = server("Miami", "points", clock, { argv, host: { map: writeMap(koruMap()) } });
  try {
    beat(a, b);
    expect(b.h.host.shop.saveBook(sampleShop(), 0)).toBe("");
    const { session, me } = survivor(a, "ada");
    const owner = idText(me);
    a.h.host.points.give(owner, 70, "AddPoints", "admin");
    a.h.say(session, "deposit 40");
    const away = travel(a, session, b.world);
    expect(away).toBeInstanceOf(Uint8Array);
    const there = b.h.join("ada", {}, { key: keyAt("ada", b.world), ticket: away as Uint8Array });
    rise(b, there);
    expect(idText(rec(b, "ada")!)).toBe(owner);
    expect(b.h.host.points.account(owner)).toMatchObject({ wallet: 30, bank: 40 });
    expect(b.h.host.shop.buy(b.h.client(there)!, "wood", 1).ok).toBe(true);
    beat(a, b);
    const back = travel(b, there, a.world);
    expect(back).toBeInstanceOf(Uint8Array);
    const home = a.h.join("ada", {}, { key: keyAt("ada", a.world), ticket: back as Uint8Array });
    rise(a, home);
    expect(idText(rec(a, "ada")!)).toBe(owner);
    expect(a.h.host.points.account(owner)).toMatchObject({ wallet: 0, bank: 20 });
    expect(a.h.host.shop.buy(a.h.client(home)!, "wood", 1).ok).toBe(false);
    expect(a.h.host.items.held(rec(a, "ada")!).get(id("wood"))).toBe(100);
    expect(a.h.host.shopStore.ledger(owner, 10).map((r) => [r.world, r.wallet, r.bank])).toEqual([
      [b.world, -30, -20], [a.world, -40, 40], [a.world, 70, 0],
    ]);
    expect(audit(a, b)).toEqual([]);
  } finally {
    b.h.host.shutdown();
    a.h.host.shutdown();
  }
});

for (const action of ["buy", "sell"] as const) {
  const restart = (saved: boolean) => {
    const clock = { ms: Date.now() };
    const opts = { argv: ["?ShopEnabled=True"] };
    const folder = `shop-${action}-${saved}`;
    const a = server("Island", folder, clock, opts);
    const { session, me } = survivor(a, "ada");
    const owner = idText(me);
    expect(a.h.host.shop.saveBook(sampleShop(), 0)).toBe("");
    if (action === "buy") a.h.host.points.give(owner, 100, "AddPoints", "admin");
    else a.h.host.items.mint(me, id("wood"), 200);
    commit(a);
    const commits = a.h.host.persistence!.commits;
    expect(a.h.host.shop[action](a.h.client(session)!, "wood", 1).ok).toBe(true);
    expect(a.h.host.persistence!.commits).toBe(commits);
    if (saved) commit(a);
    crash(a);
    a.h.host.shopStore.close();
    const b = server("Island", folder, clock, opts);
    try {
      const restored = rec(b, "ada")!;
      expect(idText(restored)).toBe(owner);
      const wallet = b.h.host.shopStore.account(owner).wallet;
      const wood = b.h.host.items.held(restored).get(id("wood")) ?? 0;
      const before = action === "buy" ? [100, 0] : [0, 200];
      const after = action === "buy" ? [50, 100] : [10, 100];
      expect([wallet, wood]).toEqual(saved ? after : before);
      if (saved) return;
      const again = b.h.join("ada", {}, { key: keyAt("ada", b.world) });
      b.h.run(400);
      const w = new BitWriter(128);
      writeCommand(w, nextCommandSeq(b.h.client(again)!.cmdSeq), CMD_SHOP);
      writeAsk(w, { op: action === "buy" ? SHOP_BUY : SHOP_SELL, id: "wood", n: 1 });
      // The account can afford two trades. Both copies carry the same command number.
      b.h.ends[0]!.send(CH_RELIABLE, w.bytes());
      b.h.ends[0]!.send(CH_RELIABLE, w.bytes());
      b.h.run(400);
      expect([b.h.host.shopStore.account(owner).wallet, b.h.host.items.held(restored).get(id("wood"))]).toEqual(after);
    } finally {
      b.h.host.shutdown();
    }
  };
  test(`shop ${action} keeps the goods and points consistent after a save`, () => restart(true));
  test(`shop ${action} recovers both sides of a trade interrupted before a save`, () => restart(false));
}

function restartRewards(saved: boolean): void {
  const clock = { ms: Date.now() }, folder = `rewards-${saved}`;
  const opts = { argv: ["?ShopEnabled=True", "?ShopBank=True"] };
  const watch = listener("watch", ["level.up", "points.changed"]);
  const a = server("Island", folder, clock, { ...opts, host: { modules: [watch.def] } });
  const { session, me } = survivor(a, "ada");
  const { shop, shopStore, progression, persistence, bus } = a.h.host;
  const owner = idText(me), client = a.h.client(session)!;
  const book = sampleShop();
  book.offers.find(o => o.id === "soul-ball")!.dayLimit = 1;
  expect(shop.saveBook(book, 0)).toBe("");
  progression.addXp(me, progression.xpFor(me, 20));
  const before = me.xp;
  shopStore.change(owner, 300, 900, "grant", "");
  commit(a);
  const commits = persistence!.commits, day = dayOf(shopStore.now());
  bus.flush();
  const events: string[] = [];
  watch.heard.each = e => events.push(e.name);
  expect(shop.buy(client, "xp", 2).ok).toBe(true);
  expect(shop.buy(client, "soul-ball", 1).ok).toBe(true);
  bus.flush();
  expect(events).toEqual(["level.up", "points.changed", "points.changed"]);
  expect(me.xp).toBe(before + 2000);
  expect(me.engrams).toContain(id("engram-soul_ball"));
  expect(persistence!.commits).toBe(commits);
  if (saved) commit(a);
  crash(a);
  shopStore.close();
  const b = server("Island", folder, clock, opts);
  try {
    const restored = rec(b, "ada")!, store = b.h.host.shopStore;
    expect(restored.xp).toBe(saved ? before + 2000 : before);
    expect(restored.engrams.includes(id("engram-soul_ball"))).toBe(saved);
    expect(store.account(owner)).toMatchObject(saved ? { wallet: 0, bank: 0 } : { wallet: 300, bank: 900 });
    expect([store.boughtOn(owner, "xp", day), store.boughtOn(owner, "soul-ball", day)]).toEqual(saved ? [2, 1] : [0, 0]);
  } finally {
    b.h.host.shutdown();
  }
}

test("a crash before saving returns XP and engram payments and daily uses", () => restartRewards(false));
test("a saved XP and engram purchase keeps its payment and daily uses", () => restartRewards(true));

test("the XP cap returns the wallet, bank and daily use and reports both changes", () => {
  const watch = listener("watch", ["points.changed"]);
  const a = server("Island", "xp-cap", { ms: Date.now() }, {
    argv: ["?ShopEnabled=True", "?ShopBank=True"], host: { modules: [watch.def] },
  });
  try {
    const { session, me } = survivor(a, "ada");
    const { shop, shopStore, progression, bus, points } = a.h.host;
    const owner = idText(me);
    expect(shop.saveBook(sampleShop(), 0)).toBe("");
    progression.addXp(me, progression.most(me));
    shopStore.change(owner, 30, 170, "grant", "");
    commit(a);
    const changes: unknown[] = [];
    watch.heard.each = e => changes.push([e.data.delta, e.data.balance]);
    expect(shop.buy(a.h.client(session)!, "xp", 1).text).toContain("paid back");
    bus.flush();
    expect(changes).toEqual([[-200, 0], [200, 200]]);
    expect(points.account(owner)).toMatchObject({ wallet: 30, bank: 170 });
    expect(shopStore.boughtOn(owner, "xp", dayOf(shopStore.now()))).toBe(0);
    expect(shopStore.set(owner, 30, 170, "check", "")).not.toBeNull();
  } finally {
    a.h.host.shutdown();
  }
});

test("death loss excludes pending sales and reports only the points received", () => {
  const watch = listener("watch", ["points.changed"]);
  const a = server("Island", "pending-death", { ms: Date.now() }, {
    argv: ["?ShopEnabled=True", "?ShopDeathLoss=any", "?ShopDeathLossLeast=0.5", "?ShopDeathLossMost=0.5"],
    host: { modules: [watch.def] },
  });
  try {
    const ada = survivor(a, "ada"), bob = survivor(a, "bob");
    const { shop, shopStore, items, bus, points } = a.h.host;
    expect(shop.saveBook(sampleShop(), 0)).toBe("");
    shopStore.change(idText(ada.me), 20, 0, "grant", "");
    shopStore.change(idText(bob.me), POINTS_MOST - 4, 0, "grant", "");
    items.mint(ada.me, id("wood"), 100);
    commit(a);
    const changes: unknown[] = [];
    watch.heard.each = e => changes.push([e.data.delta, e.data.balance]);
    expect(shop.sell(a.h.client(ada.session)!, "wood", 1).ok).toBe(true);
    expect(shop.buy(a.h.client(bob.session)!, "wood", 1).ok).toBe(true);
    points.died(ada.me, { team: bob.me.team, credit: bob.me });
    bus.flush();
    expect(changes).toEqual([[10, 30], [-50, POINTS_MOST - 54], [-10, 20], [4, POINTS_MOST - 50]]);
  } finally {
    a.h.host.shutdown();
  }
});

test("a refund restores the split and daily limit once, keeping a peer's gift", () => {
  const clock = { ms: Date.now() };
  const opts = { argv: ["?ShopEnabled=True", "?ShopBank=True"] };
  const a = server("Island", "refund", clock, opts);
  const b = server("Miami", "refund", clock, opts);
  const { session, me } = survivor(a, "ada");
  const owner = idText(me);
  const book = sampleShop();
  book.offers.find(o => o.id === "wood")!.dayLimit = 1;
  expect(a.h.host.shop.saveBook(book, 0)).toBe("");
  a.h.host.shopStore.change(owner, 30, 40, "grant", "");
  commit(a);
  const day = dayOf(a.h.host.shopStore.now());
  expect(a.h.host.shop.buy(a.h.client(session)!, "wood", 1).ok).toBe(true);
  const peer = b.h.host.shopStore;
  const bob = survivor(b, "bob");
  const other = idText(bob.me);
  peer.change(other, 50, 0, "grant", "");
  expect(b.h.host.shop.buy(b.h.client(bob.session)!, "wood", 1).ok).toBe(true);
  expect(peer.boughtOn(owner, "wood", day)).toBe(1);
  expect(peer.change(owner, POINTS_MOST, 0, "grant", "")).toBeNull();
  expect(peer.change(owner, 0, POINTS_MOST - 20, "grant", "")).toBeNull();
  expect(peer.change(owner, 7, 0, "grant", "")?.wallet).toBe(7);
  crash(a);
  a.h.host.shopStore.close();
  const r = server("Island", "refund", clock, opts);
  expect(peer.account(owner)).toMatchObject({ wallet: 37, bank: 40 });
  expect(peer.account(other).wallet).toBe(0);
  expect(peer.boughtOn(owner, "wood", day)).toBe(0);
  r.h.host.shutdown();
  const again = server("Island", "refund", clock, opts);
  expect(peer.ledger(owner, 10).map(row => [row.wallet, row.bank])).toEqual([[30, 20], [7, 0], [-30, -20], [30, 40]]);
  expect(audit(again, b)).toEqual([]);
  again.h.host.shutdown();
  b.h.host.shutdown();
});

test("sale proceeds wait for the save and survive a crash during cleanup", () => {
  const clock = { ms: Date.now() };
  const opts = { argv: ["?ShopEnabled=True"] };
  const a = server("Island", "proceeds", clock, opts);
  const b = server("Miami", "proceeds", clock, opts);
  const { session, me } = survivor(a, "ada");
  const owner = idText(me);
  const other = idText(survivor(b, "bob").me);
  a.h.host.items.mint(me, id("wood"), 100);
  commit(a, b);
  const backup = t.backup(a, "before-sale.db");
  expect(a.h.host.shop.sell(a.h.client(session)!, "wood", 1).ok).toBe(true);
  const peer = b.h.host.shopStore;
  expect(peer.move(owner, other, 10, 0, "trade")).toBeNull();
  expect(peer.set(owner, 0, null, "reset", "")).toBeNull();
  a.h.host.shopStore.patience(0);
  peer.open().exec("BEGIN IMMEDIATE");
  try {
    commit(a);
  } finally {
    peer.open().exec("ROLLBACK");
  }
  expect(a.log.some(line => line.includes("retry clearing saved trades"))).toBe(true);
  crash(a);
  a.h.host.shopStore.close();
  const saved = server("Island", "proceeds", clock, opts);
  expect(saved.h.host.items.held(rec(saved, "ada")!).get(id("wood")) ?? 0).toBe(0);
  expect(peer.move(owner, other, 10, 0, "trade")?.to.wallet).toBe(10);
  const ledger = peer.ledger(owner, 10);
  const restored = t.restore(saved, backup, clock, opts);
  saved.h.host.shopStore.close();
  expect(peer.ledger(owner, 10)).toEqual(ledger);
  expect(peer.account(owner).wallet).toBe(0);
  expect(peer.account(other).wallet).toBe(10);
  restored.h.host.shutdown();
  b.h.host.shutdown();
});

test("a parcel sealed before a crash takes the paid goods exactly once", () => {
  const clock = { ms: Date.now() };
  const opts = { argv: ["?ShopEnabled=True"] };
  const a = server("Island", "goods", clock, opts);
  const b = server("Miami", "goods", clock, opts);
  beat(a, b);
  const { session, me } = survivor(a, "ada");
  const owner = idText(me);
  expect(a.h.host.shop.saveBook(sampleShop(), 0)).toBe("");
  a.h.host.points.give(owner, 50, "grant", "");
  commit(a, b);
  const client = a.h.client(session)!;
  expect(a.h.host.shop.buy(client, "wood", 1).ok).toBe(true);
  expect(a.h.host.cluster!.leave(client, b.world)).toBe("");
  crash(a);
  a.h.host.shopStore.close();
  const r = server("Island", "goods", clock, opts);
  r.h.join("ada", {}, { key: keyAt("ada", r.world) });
  r.h.run(400);
  expect(r.h.host.items.held(rec(r, "ada")!).get(id("wood"))).toBe(100);
  expect(b.h.host.shopStore.account(owner).wallet).toBe(0);
  expect(audit(r, b)).toEqual([]);
  r.h.host.shutdown();
  b.h.host.shutdown();
});

test("a tame and a car kept in soul balls travel in their survivor's bag and come out on the other map as they went in", () => {
  const clock = { ms: Date.now() };
  const a = server("Island", "balls", clock);
  const b = server("Miami", "balls", clock);
  const folder = a.h.host.cluster!.folder;
  const ada = survivor(a, "ada");
  const { items, balls, records, taming } = a.h.host;
  const ents = a.h.world.ents;
  const me = a.h.ent(ada.session);
  const ball = (): number => (items.mint(ada.me, id("soul_ball"), 1), items.inv(ada.me).item.findIndex((k, s) => k === id("soul_ball") && items.inv(ada.me).refOf(s) === 0));
  const raptor = records.byPid.get(ents.pid[a.h.host.spawnCreature("core:raptor", ents.x[me]! + 4, ents.z[me]!, 12)]!)!;
  expect(taming.give(raptor, ada.me, 0.75)).toBe(true);
  raptor.name = "Bitey";
  raptor.saddle = id("saddle_raptor");
  raptor.follow = ada.me.pid;
  const car = records.byPid.get(ents.pid[a.h.host.spawnVehicle("core:compact", ents.x[me]! - 8, ents.z[me]!, ada.me.team, 0)]!)!;
  car.name = "Magpie";
  a.h.run(100);
  const level = raptor.genome!.level;
  const rs = ball();
  expect(balls.keepIn(ada.me, rs, records.entOf.get(raptor.pid)!)).toBe("");
  expect(balls.keepIn(ada.me, ball(), records.entOf.get(car.pid)!)).toBe("");
  const charge = items.inv(ada.me).spoilAt[rs]! - a.h.world.tick;
  a.h.run(100);
  commit(a, b);

  beat(a, b);
  const ticket = travel(a, ada.session, b.world) as Uint8Array;
  expect(ticket).toBeInstanceOf(Uint8Array);
  expect([places(raptor.pid, folder, a, b), places(car.pid, folder, a, b)]).toEqual([["sealed"], ["sealed"]]);
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket });
  b.h.run(400);
  rise(b, there);
  expect([places(raptor.pid, folder, a, b), places(car.pid, folder, a, b)]).toEqual([["world 2"], ["world 2"]]);

  // On Miami the balls still hold them, with the time in transit off their charge, and they come out there.
  const her = rec(b, "ada")!;
  const binv = b.h.host.items.inv(her);
  const [rb, cb] = [binv.ref!.indexOf(raptor.pid), binv.ref!.indexOf(car.pid)];
  expect([binv.item[rb], binv.item[cb]]).toEqual([id("soul_ball_full"), id("soul_ball_full")]);
  expect(binv.spoilAt[rb]! - b.h.world.tick).toBeLessThanOrEqual(charge);
  const bents = b.h.world.ents;
  const body = b.h.ent(there);
  const [x, z] = [bents.x[body]!, bents.z[body]!];
  // The car first: a vehicle waits out the chill a loosing gives.
  expect(b.h.host.balls.looseAt(her, cb, x - 8, b.h.world.hf.heightAt(x - 8, z), z, 0)).toBe("");
  expect(b.h.host.balls.looseAt(her, rb, x + 4, b.h.world.hf.heightAt(x + 4, z), z, 0)).toBe("");
  const bitey = b.h.host.records.byPid.get(raptor.pid)!;
  const magpie = b.h.host.records.byPid.get(car.pid)!;
  expect([bitey.name, bitey.saddle, bitey.genome!.level, bitey.team, bitey.follow, bitey.stored]).toEqual(["Bitey", id("saddle_raptor"), level, her.team, ada.me.pid, 0]);
  expect([magpie.name, magpie.team, magpie.stored]).toEqual(["Magpie", her.team, 0]);
  expect([b.h.host.records.entOf.has(raptor.pid), b.h.host.records.entOf.has(car.pid)]).toEqual([true, true]);
  expect(b.h.host.taming.count(her.team).ours).toBe(1);
  expect(audit(a, b)).toEqual([]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("the page at an obelisk's terminal lists the other servers on E, leaves for one on a click, and goes to its address with the ticket, where the survivor arrives", async () => {
  const clock = { ms: Date.now() };
  const a = server("Island", "page", clock);
  const b = server("Miami", "page", clock);
  b.h.host.cluster!.listening(8812, "");
  beat(a, b);
  const app = new App(a.h.join("ada", { latencyMs: 20 }, { manual: true, key: keyAt("ada", 1) }), a.h.reg, parsePack(corePackBytes()));
  const went: string[] = [];
  app.page = { origin: "http://localhost:8811", protocol: "http:", hostname: "localhost", host: "localhost:8811", pathname: "/", go: (url) => void went.push(url), arrived: () => {}, json: async () => clusterList(a.h.host) };
  const run = (ms: number): void => a.h.run(ms, (now) => app.frame(now, 1280, 720));
  run(500);
  a.h.host.items.mint(rec(a, "ada")!, id("stone"), 40);
  // A terminal two metres ahead, looked at from above its top.
  terminal(a, app.session);
  app.controls.pitch = -0.6;
  run(300);
  expect(app.hud.prompt).toBe("E travel to another server");
  app.key("KeyE", true);
  app.key("KeyE", false);
  run(100);
  await Promise.resolve();
  run(100);
  const row = app.ui.frame.find(KEY_TRAVEL_BUTTON)!;
  expect([row.text, row.interactive]).toEqual(["Miami (proving:1), 0 of 70", true]);
  app.pointer(0, KEY_TRAVEL_BUTTON, 0, 0, 0);
  // The leaving half of the teleport show plays before it goes.
  run(2100);
  await Promise.resolve();
  run(100);
  expect(went.length).toBe(1);
  expect(went[0]!.startsWith("http://localhost:8812/#travel=")).toBe(true);
  // The page there reads its ticket and its name from the address.
  const arrival = arrivalOf(went[0]!.slice(went[0]!.indexOf("#")))!;
  expect(arrival.name).toBe("ada");
  const there = b.h.join(arrival.name, {}, { key: keyAt("ada", 2), ticket: arrival.ticket });
  b.h.run(400);
  expect(there.state).toBe("active");
  expect(b.h.host.items.held(rec(b, "ada")!).get(id("stone"))).toBe(40);
  expect(audit(a, b)).toEqual([]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("the source killed after it sealed a survivor and before it saved gives it up again as it starts, and its owner or time takes it back", () => {
  const clock = { ms: Date.now() };
  const a = server("Island", "kill-source", clock);
  const b = server("Miami", "kill-source", clock);
  const folder = b.h.host.cluster!.folder;
  const { session, me } = survivor(a, "ada");
  const pid = me.pid;
  const carried = new Map(a.h.host.items.held(me));
  const stood = shift(a, session, -9, 6);
  expect(audit(a, b)).toEqual([]);
  beat(a, b);
  // Sealed and out of the world, and the server dies before the commit after which the page would have had its ticket.
  expect(a.h.host.cluster!.leave(a.h.client(session)!, b.world)).toBe("");
  crash(a);
  expect(places(pid, folder, b)).toEqual(["sealed"]);
  const a2 = server("Island", "kill-source", clock);
  expect(a2.log.some((l) => l.startsWith("ada left for Miami by transfer") && l.includes("which this save did not know: given up again"))).toBe(true);
  expect(places(pid, folder, a2, b)).toEqual(["sealed"]);
  expect(audit(a2, b)).toEqual([]);
  // The page never had its ticket. Its owner joins the island again and has it back whole.
  const again = a2.h.join("ada", {}, { key: keyAt("ada", 1) });
  a2.h.run(400);
  expect(again.state).toBe("active");
  expect(new Map(a2.h.host.items.held(rec(a2, "ada")!))).toEqual(carried);
  // It never went anywhere, so it stands where it stood, as after a logout.
  expect(from(a2, again, stood)).toBeLessThan(1);
  expect(places(pid, folder, a2, b)).toEqual(["world 1"]);
  expect(audit(a2, b)).toEqual([]);
  // Once more, and nobody comes: past its ticket's time the island takes it back by itself.
  beat(a2, b);
  expect(a2.h.host.cluster!.leave(a2.h.client(again)!, b.world)).toBe("");
  crash(a2);
  const a3 = server("Island", "kill-source", clock);
  expect(places(pid, folder, a3, b)).toEqual(["sealed"]);
  clock.ms += TICKET_SECONDS * 1000;
  beat(a3, b);
  expect(places(pid, folder, a3, b)).toEqual(["world 1"]);
  expect(a3.log.some((l) => l === "ada's ticket to Miami ran out unused, so ada is back here")).toBe(true);
  expect(audit(a3, b)).toEqual([]);
  a3.h.host.shutdown();
  b.h.host.shutdown();
});

test("the source killed once its survivor's leaving is saved changes nothing: the ticket is out, and the survivor arrives", () => {
  const clock = { ms: Date.now() };
  const a = server("Island", "kill-saved", clock);
  const b = server("Miami", "kill-saved", clock);
  const folder = b.h.host.cluster!.folder;
  const { session, me } = survivor(a, "ada");
  const pid = me.pid;
  beat(a, b);
  const ticket = travel(a, session, b.world) as Uint8Array;
  crash(a);
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket });
  b.h.run(400);
  expect(there.state).toBe("active");
  const a2 = server("Island", "kill-saved", clock);
  expect(a2.log.filter((l) => l.includes("did not know"))).toEqual([]);
  expect(places(pid, folder, a2, b)).toEqual(["world 2"]);
  expect(audit(a2, b)).toEqual([]);
  a2.h.host.shutdown();
  b.h.host.shutdown();
});

test("the destination killed after it took a survivor and before it saved takes it in again as it starts, and the page joins with its ticket", () => {
  const clock = { ms: Date.now() };
  const a = server("Island", "kill-dest", clock);
  const b = server("Miami", "kill-dest", clock);
  const folder = b.h.host.cluster!.folder;
  const { session, me } = survivor(a, "ada");
  const pid = me.pid;
  const carried = new Map(a.h.host.items.held(me));
  beat(a, b);
  const ticket = travel(a, session, b.world) as Uint8Array;
  expect(b.h.host.cluster!.arrive("ada", keyAt("ada", 2), ticket)).toBe("");
  crash(b);
  const b2 = server("Miami", "kill-dest", clock);
  expect(b2.log.some((l) => l.startsWith("ada came from Island by transfer") && l.endsWith("which this save did not know: taken in again"))).toBe(true);
  expect(places(pid, folder, a, b2)).toEqual(["world 2"]);
  expect(audit(a, b2)).toEqual([]);
  // The page tries again with the ticket it has: it is let in, and nothing moves.
  const there = b2.h.join("ada", {}, { key: keyAt("ada", 2), ticket });
  b2.h.run(400);
  expect([there.state, there.arriving]).toEqual(["active", true]);
  expect(new Map(b2.h.host.items.held(rec(b2, "ada")!))).toEqual(carried);
  // Killed after it saved, it has the survivor at its start, and the page joins with no ticket at all.
  b2.h.run(400);
  crash(b2);
  const b3 = server("Miami", "kill-dest", clock);
  expect(b3.log.filter((l) => l.includes("did not know"))).toEqual([]);
  const later = b3.h.join("ada", {}, { key: keyAt("ada", 2) });
  b3.h.run(400);
  expect(later.state).toBe("active");
  // It had not chosen where to rise when the server stopped, so it chooses now.
  expect([later.arriving, b3.h.ent(later)]).toEqual([true, -1]);
  rise(b3, later);
  expect([later.sessionState, new Map(b3.h.host.items.held(rec(b3, "ada")!))]).toEqual([SESSION_ALIVE, carried]);
  expect(places(pid, folder, a, b3)).toEqual(["world 2"]);
  expect(audit(a, b3)).toEqual([]);
  a.h.host.shutdown();
  b3.h.host.shutdown();
});

test("the source killed while it takes a survivor back takes it in again as it starts, and the ticket it had sent is refused", () => {
  const clock = { ms: Date.now() };
  const a = server("Island", "kill-back", clock);
  const b = server("Miami", "kill-back", clock);
  const folder = b.h.host.cluster!.folder;
  const { session, me } = survivor(a, "ada");
  const pid = me.pid;
  beat(a, b);
  const ticket = travel(a, session, b.world) as Uint8Array;
  // The owner joins the island again instead: it takes the survivor back, and dies before it saves.
  expect(a.h.host.cluster!.awayCheck("ada", keyAt("ada", 1))).toBe("");
  crash(a);
  const a2 = server("Island", "kill-back", clock);
  expect(a2.log.some((l) => l.endsWith("which this save did not know: taken in again"))).toBe(true);
  expect(places(pid, folder, a2, b)).toEqual(["world 1"]);
  const late = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket });
  b.h.run(400);
  expect([late.state, late.closeReason, late.closeText]).toEqual(["closed", REJECT_TRAVEL, "ada went back to Island"]);
  expect(places(pid, folder, a2, b)).toEqual(["world 1"]);
  const home = a2.h.join("ada", {}, { key: keyAt("ada", 1) });
  a2.h.run(400);
  expect(home.state).toBe("active");
  expect(audit(a2, b)).toEqual([]);
  a2.h.host.shutdown();
  b.h.host.shutdown();
});
