// A tribe keeps its name, owner and members across the worlds of a cluster.

import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { copyFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { ClientSession } from "../../client/core/session.ts";
import type { EntityRecord } from "../../server/records.ts";
import { idText } from "../../server/survivor-ids.ts";
import { RANK_MEMBER, RANK_OWNER } from "../../server/tribes.ts";
import { makePlanCommit, writePlanCommit } from "../../shared/net/plan.ts";
import { CMD_PLAN_COMMIT, CMD_SELECT, RESULT_LOCKED, RESULT_OK } from "../../shared/net/protocol.ts";
import { encodeBlueprint, makeBlueprint } from "../../shared/world/blueprint.ts";
import { pieceBook, placePieces, planGround } from "../../shared/world/plan.ts";
import { flatGround } from "../fixtures/arena.ts";
import { TestCluster, beat, commit, keyAt, rec, rise, travel, type Server } from "../fixtures/cluster.ts";
import { giveHammer, house, uploadParts } from "../fixtures/plans.ts";
import { camp, record, survivor } from "../kit/kit.ts";

const t = new TestCluster();
afterAll(() => t.cleanup());

/** Two worlds of one cluster, each holding a tribe to `most` members. */
function worlds(folder: string, most: number): [Server, Server, { ms: number }] {
  const clock = { ms: Date.now() };
  const a = t.server("Island", folder, clock);
  const b = t.server("Miami", folder, clock);
  for (const s of [a, b]) expect(s.h.host.setSetting("MaxNumberOfPlayersInTribe", String(most))).toBe("");
  beat(a, b);
  return [a, b, clock];
}

/** `name` in `s`'s world, risen. */
function arrive(s: Server, name: string, n: number) {
  const session = s.h.join(name, {}, { key: keyAt(name, n) });
  s.h.run(300);
  return { session, me: rec(s, name)! };
}

function found(s: Server, owner: EntityRecord, ...members: EntityRecord[]): void {
  const tribes = s.h.host.tribes;
  expect(tribes.create(owner, "Raptors")).toBe("");
  for (const member of members) {
    expect(tribes.invite(owner, member, true)).toBe("");
    expect(tribes.accept(member)).toBe("");
  }
}

function go(from: Server, session: ClientSession, to: Server) {
  const ticket = travel(from, session, to.world);
  expect(ticket).toBeInstanceOf(Uint8Array);
  const there = to.h.join(session.name, {}, { key: keyAt(session.name, to.world), ticket: ticket as Uint8Array });
  to.h.run(400);
  rise(to, there);
  return there;
}

function oldRegister(path: string): void {
  const old = new Database(path + ".old", { create: true });
  old.query("ATTACH DATABASE ? AS saved").run(path);
  old.exec("CREATE TABLE issued (id TEXT PRIMARY KEY, name TEXT, world INTEGER, at INTEGER, team INTEGER)");
  old.exec("INSERT INTO issued SELECT id, name, world, at, team FROM saved.issued");
  old.close();
  renameSync(path + ".old", path);
}

function plan(s: Server, member: ClientSession): void {
  const { h } = s;
  const site = flatGround(h, 12, 12);
  h.world.ents.setPosition(h.ent(member), site.x, site.y, site.z);
  giveHammer(h, member);
  member.command(CMD_SELECT, (w) => w.u8(7));
  const book = pieceBook(h.reg);
  const blueprint = makeBlueprint("Camp", member.name, "", house(h.reg, 1, 1, 0));
  const bytes = encodeBlueprint(blueprint, book.forms);
  const placed = placePieces(book, blueprint, false, 0, [0, 0, 0, 0], 0);
  if (!bytes.ok || !placed.ok) throw new Error("the foundation could not be placed");
  const request = makePlanCommit();
  const height = (x: number, z: number) => h.world.hf.heightAt(x, z);
  expect(planGround(height, h.reg, h.reg.forms, placed.placed, site.x + 6, site.z + 6, 0, 0, request)).toBe(true);
  uploadParts(h, member, bytes.bytes);
  member.command(CMD_PLAN_COMMIT, (w) => writePlanCommit(w, request));
  h.run(400);
  expect(h.host.plans.count(rec(s, member.name)!.team)).toBe(1);
}

test("the cap counts a tribe's members on every world, and one who leaves on another world is counted out at once", () => {
  const [a, b, clock] = worlds("cap", 2);
  const ada = arrive(a, "ada", 1), bob = arrive(a, "bob", 1);
  const tribes = a.h.host.tribes;
  expect([tribes.create(ada.me, "Raptors"), tribes.invite(ada.me, bob.me, true), tribes.accept(bob.me)]).toEqual(["", "", ""]);
  const team = ada.me.team;
  // The owner goes to Miami, where the tribe has nobody else.
  const ticket = travel(a, ada.session, b.world);
  expect(ticket).toBeInstanceOf(Uint8Array);
  clock.ms += 30_000;
  beat(a, b);
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket: ticket as Uint8Array });
  b.h.run(400);
  rise(b, there);
  const owner = rec(b, "ada")!, cy = arrive(b, "cy", 2);
  const here = b.h.host.tribes;
  expect([owner.team, here.of(owner)!.members.length]).toEqual([team, 1]);
  // Bob on the island fills the tribe: nobody in Miami may be asked.
  expect(here.invite(owner, cy.me, true)).toBe("Raptors has as many members as a tribe may have (2)");
  expect(tribes.leave(bob.me)).toBe("");
  expect([here.invite(owner, cy.me, true), here.accept(cy.me), cy.me.team]).toEqual(["", "", team]);
});

test("two worlds asked one tribe's last place: the first to accept takes it and the other is refused", () => {
  const [a, b, clock] = worlds("race", 3);
  const ada = arrive(a, "ada", 1), bob = arrive(a, "bob", 1), dee = arrive(a, "dee", 1);
  const tribes = a.h.host.tribes;
  expect([tribes.create(ada.me, "Raptors"), tribes.invite(ada.me, bob.me, true), tribes.accept(bob.me)]).toEqual(["", "", ""]);
  // Dee is asked on the island, then the owner goes to Miami and asks Cy there, each with a place left.
  expect(tribes.invite(ada.me, dee.me, true)).toBe("");
  const ticket = travel(a, ada.session, b.world);
  clock.ms += 30_000;
  beat(a, b);
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket: ticket as Uint8Array });
  b.h.run(400);
  rise(b, there);
  const owner = rec(b, "ada")!, cy = arrive(b, "cy", 2);
  expect(b.h.host.tribes.invite(owner, cy.me, true)).toBe("");
  expect([tribes.accept(dee.me), b.h.host.tribes.accept(cy.me)]).toEqual(["", "Raptors has as many members as a tribe may have (3)"]);
  expect([dee.me.team, cy.me.team === owner.team]).toEqual([owner.team, false]);
});

test("a rename reaches the other world and its log within one second", () => {
  const [a, b] = worlds("rename", 4);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world);
  found(a, ada.me, bob.me);
  const ticket = travel(a, bob.session, b.world);
  expect(ticket).toBeInstanceOf(Uint8Array);
  expect(a.h.host.tribes.rename(ada.me, "Owls")).toBe("");
  b.h.join("bob", {}, { key: keyAt("bob", b.world), ticket: ticket as Uint8Array });
  b.h.run(100);
  expect(b.h.host.tribes.of(rec(b, "bob")!)?.name).toBe("Owls");
  const team = ada.me.team;
  expect(a.h.host.tribes.rename(ada.me, "Herons")).toBe("");
  expect(a.h.host.tribes.of(ada.me)?.name).toBe("Herons");
  b.h.run(1000);
  expect(b.h.host.tribes.of(rec(b, "bob")!)?.name).toBe("Herons");
  const lines = () => b.h.host.tribes.logOf(team).filter((l) => l.text.includes("Herons"));
  expect(lines()).toHaveLength(1);
  b.h.run(1000);
  expect(lines()).toHaveLength(1);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("the owner can put out a member who is on another world", () => {
  const [a, b] = worlds("kick", 4);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world), cy = arrive(a, "cy", a.world);
  found(a, ada.me, bob.me, cy.me);
  const dee = arrive(a, "dee", a.world);
  expect(a.h.host.tribes.invite(ada.me, dee.me, true)).toBe("");
  const there = go(a, ada.session, b);
  const owner = rec(b, "ada")!, team = owner.team;
  expect(b.h.say(there, "tribe kick Bob")).toEqual(["Bob is out of the tribe."]);
  expect(b.h.host.permissions.issued(idText(bob.me))?.team).toBe(0);
  expect(b.h.host.tribes.book!.count(team, 0)).toBe(2);
  expect(b.h.host.tribes.kick(owner, "cy")).toBe("");
  expect(a.h.host.setSetting("MaxNumberOfPlayersInTribe", "2")).toBe("");
  expect(a.h.host.tribes.accept(dee.me)).toBe("");
  a.h.run(1000);
  expect(a.h.host.tribes.of(bob.me)).toBeNull();
  expect(bob.me.team).toBeGreaterThan(0);
  expect(bob.me.rank).toBe(RANK_MEMBER);
  expect(a.h.host.tribes.of(dee.me)?.members).toEqual([dee.me.pid]);
  expect(a.h.host.tribes.logOf(team).map((l) => l.text)).toContain("bob was put out.");
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("a member put out while travelling arrives in a team of their own", () => {
  const [a, b] = worlds("kick-travel", 2);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world);
  found(a, ada.me, bob.me);
  const ticket = travel(a, bob.session, b.world);
  expect(ticket).toBeInstanceOf(Uint8Array);
  expect(a.h.host.tribes.kick(ada.me, "bob")).toBe("");
  const cluster = b.h.host.cluster!;
  const locked = new Database(join(cluster.folder.root, "permissions.sqlite"));
  try {
    locked.exec("BEGIN EXCLUSIVE");
    expect(cluster.arrive("bob", keyAt("bob", b.world), ticket as Uint8Array)).toContain("try again");
    expect(rec(b, "bob")).toBeUndefined();
  } finally {
    locked.close();
  }
  b.h.join("bob", {}, { key: keyAt("bob", b.world), ticket: ticket as Uint8Array });
  b.h.run(100);
  const there = rec(b, "bob")!;
  expect(b.h.host.tribes.of(there)).toBeNull();
  expect(there.team).toBeGreaterThan(0);
  expect(there.team).not.toBe(ada.me.team);
  expect(b.h.host.permissions.issued(idText(there))?.team).toBe(there.team);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("an offline world applies a kick before its survivor reconnects", () => {
  const [a, b, clock] = worlds("kick-offline", 2);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world);
  found(a, ada.me, bob.me);
  go(a, bob.session, b);
  commit(b);
  const before = t.backup(b, "before-kick.db");
  b.h.host.shutdown();
  expect(a.h.host.tribes.kick(ada.me, "bob")).toBe("");
  const restarted = t.server(b.name, b.folder, clock);
  const there = rec(restarted, "bob")!;
  expect(restarted.h.host.tribes.of(there)).toBeNull();
  expect(there.team).not.toBe(ada.me.team);
  expect(restarted.h.host.permissions.issued(idText(there))?.team).toBe(there.team);
  const restored = t.restore(restarted, before, clock);
  const old = rec(restored, "bob")!;
  expect(restored.h.host.tribes.of(old)).toBeNull();
  expect(restored.h.host.permissions.issued(idText(old))?.team).toBe(old.team);
  restored.h.host.shutdown();
  a.h.host.shutdown();
});

test("a local heir comes first, then the earliest registered member away", () => {
  const [a, b] = worlds("heir", 4);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world), cy = arrive(a, "cy", a.world);
  const dee = arrive(a, "dee", a.world);
  found(a, ada.me, cy.me, bob.me, dee.me);
  go(a, cy.session, b);
  go(a, bob.session, b);
  expect(a.h.host.tribes.leave(ada.me)).toBe("");
  expect(dee.me.rank).toBe(RANK_OWNER);
  expect(a.h.host.tribes.of(dee.me)?.owner).toBe(dee.me.pid);
  expect(a.h.host.tribes.leave(dee.me)).toBe("");
  b.h.run(1000);
  const first = rec(b, "bob")!, second = rec(b, "cy")!;
  expect(b.h.host.tribes.of(first)?.owner).toBe(first.pid);
  expect([first.rank, second.rank]).toEqual([RANK_OWNER, RANK_MEMBER]);
  expect(b.h.host.tribes.logOf(first.team).at(-1)?.text).toContain("bob");
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("a remote heir who leaves before the next poll passes the tribe on", () => {
  const [a, b] = worlds("quick-heir", 3);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world), cy = arrive(a, "cy", a.world);
  found(a, ada.me, bob.me, cy.me);
  go(a, bob.session, b);
  go(a, cy.session, b);
  const first = rec(b, "bob")!, second = rec(b, "cy")!;
  expect(a.h.host.tribes.leave(ada.me)).toBe("");
  expect(b.h.host.tribes.leave(first)).toBe("");
  expect(b.h.host.tribes.of(second)?.owner).toBe(second.pid);
  expect(second.rank).toBe(RANK_OWNER);
  expect(b.h.host.tribes.rename(second, "Owls")).toBe("");
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("the roster shows tribe members and their online state on both worlds", () => {
  const [a, b] = worlds("roster", 2);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world);
  found(a, ada.me, bob.me);
  const there = go(a, bob.session, b);
  beat(b, a, b);
  const roster = (s: Server) => s.h.host.tribes.roster(ada.me.team)
    .sort((left, right) => left.name.localeCompare(right.name))
    .map(({ name, world, online }) => [name, world, online]);
  const both = [["ada", a.world, true], ["bob", b.world, true]];
  expect(roster(a)).toEqual(both);
  expect(roster(b)).toEqual(both);
  there.close();
  b.h.run(100);
  beat(b, a);
  expect(roster(a)).toEqual([["ada", a.world, true], ["bob", b.world, false]]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("plans and shared pins last until the last member on any world leaves", () => {
  const [a, b, clock] = worlds("disband", 2);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world);
  found(a, ada.me, bob.me);
  const team = ada.me.team;
  plan(a, ada.session);
  const { pins, plans, tribes } = a.h.host;
  const pin = pins.place(team, ada.me.pid, 20, 20, 0, true, "Camp");
  go(a, bob.session, b);
  expect(tribes.leave(ada.me)).toBe("");
  expect(tribes.byId.has(team)).toBe(false);
  expect(pins.of(team)).toEqual([pin]);
  expect(plans.count(team)).toBe(1);
  commit(a);
  const before = t.backup(a, "before-disband.db");
  b.h.run(1000);
  expect(b.h.host.tribes.leave(rec(b, "bob")!)).toBe("");
  a.h.run(1000);
  expect(plans.count(team)).toBe(0);
  expect(pins.of(team)).toEqual([]);
  const restored = t.restore(a, before, clock);
  expect(restored.h.host.plans.count(team)).toBe(0);
  expect(restored.h.host.pins.of(team)).toEqual([]);
  restored.h.host.shutdown();
  b.h.host.shutdown();
});

test("a door on another world opens for an ally until its owner's tribe ends", () => {
  const [a, b, clock] = worlds("allied-door", 2);
  const outpost = t.server("Outpost", a.folder, clock);
  try {
    const ada = arrive(a, "ada", a.world), bob = arrive(b, "bob", b.world);
    found(a, ada.me);
    expect(b.h.host.tribes.create(bob.me, "Owls")).toBe("");
    const team = bob.me.team;
    const door = a.h.world.structs.add(t.id("door_wood"), 10, 1, 10, 0, team, 100);
    outpost.h.world.structs.add(t.id("foundation_wood"), 10, 1, 10, 0, team, 100);
    a.h.host.fixtures.ensure(door).lock = 1;
    const open = () => a.h.host.build.use(a.h.client(ada.session)!, door);
    expect(open()).toBe(RESULT_LOCKED);
    expect(a.h.say(ada.session, "alliance propose Owls as Flock")).toEqual(["You invited Owls to form Flock."]);
    expect(b.h.say(bob.session, "alliance").join("\n")).toContain("Offer from Raptors");
    expect(b.h.say(bob.session, "alliance accept Raptors")).toEqual(["Raptors and Owls formed the alliance Flock."]);
    expect(b.h.world.trust.mayUse(ada.me.team, team)).toBe(true);
    a.h.run(1000);
    expect(open()).toBe(RESULT_OK);
    outpost.h.run(1000);
    expect(outpost.h.world.trust.mayBuildNear(ada.me.team, team)).toBe(true);
    expect(b.h.host.tribes.leave(bob.me)).toBe("");
    expect(b.h.world.trust.mayUse(ada.me.team, team)).toBe(false);
    a.h.run(1000);
    expect(open()).toBe(RESULT_LOCKED);
    expect(a.h.host.tribes.book!.alliances.of(ada.me.team)).toEqual([]);
    outpost.h.run(1000);
    expect(outpost.h.world.trust.mayBuildNear(ada.me.team, team)).toBe(false);
  } finally { a.h.host.shutdown(); b.h.host.shutdown(); outpost.h.host.shutdown(); }
});

test("restoring an old world save cannot bring back an imported alliance", () => {
  const [a, b, clock] = worlds("old-alliances", 2);
  const ada = arrive(a, "ada", a.world), bob = arrive(b, "bob", b.world);
  found(a, ada.me);
  expect(b.h.host.tribes.create(bob.me, "Owls")).toBe("");
  commit(a);
  const store = a.h.host.persistence!.store;
  store.setMeta("alliances", JSON.stringify([[7, [ada.me.team, bob.me.team]]]));
  store.db.query("DELETE FROM meta WHERE key = 'alliance_store'").run();
  const old = t.backup(a, "before-alliance-import.db");
  const first = t.restore(a, old, clock);
  try {
    const book = b.h.host.tribes.book!;
    expect(first.h.host.persistence!.store.meta("alliance_store")).toBe(book.revision().id);
    expect(first.h.world.trust.mayUse(ada.me.team, bob.me.team)).toBe(true);
    expect(book.alliances.of(bob.me.team)).toHaveLength(1);
    expect(b.h.say(bob.session, "alliance leave Alliance 7")).toEqual(["Owls left Alliance 7.", "Alliance 7 ended."]);
    const restored = t.restore(first, old, clock);
    try {
      expect(restored.h.world.trust.mayUse(ada.me.team, bob.me.team)).toBe(false);
      expect(book.alliances.of(bob.me.team)).toEqual([]);
    } finally { restored.h.host.shutdown(); }
  } finally { b.h.host.shutdown(); }
});

test("the first world to open an old save gives the tribe its name and owner", () => {
  const [a, b, clock] = worlds("upgrade", 2);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world);
  const team = ada.me.team;
  found(a, ada.me, bob.me);
  go(a, bob.session, b);
  const path = join(a.h.host.cluster!.folder.root, "permissions.sqlite");
  a.h.host.shutdown();
  b.h.host.shutdown();

  // Old saves could disagree about both the tribe's name and its owner.
  const save = new Database(b.db);
  save.query("UPDATE meta SET value = ? WHERE key = 'tribes'").run(JSON.stringify([
    { id: team, name: "Owls", members: [bob.me.pid], owner: bob.me.pid },
  ]));
  save.close();
  oldRegister(path);

  const first = t.server(b.name, b.folder, clock);
  const next = t.server(a.name, a.folder, clock);
  const saved = { name: "Owls", owner: bob.me.pid };
  expect(first.h.host.tribes.byId.get(team)).toMatchObject(saved);
  expect(next.h.host.tribes.byId.get(team)).toMatchObject(saved);
  expect(rec(first, "bob")!.rank).toBe(RANK_OWNER);
  expect(rec(next, "ada")!.rank).toBe(RANK_MEMBER);
  first.h.host.shutdown();
  next.h.host.shutdown();
});

test("an old member's parcel leaves ownership to the owner's saved world", () => {
  const [a, b, clock] = worlds("upgrade-parcel", 2);
  const ada = arrive(a, "ada", a.world), bob = arrive(a, "bob", a.world);
  const team = ada.me.team;
  found(a, ada.me, bob.me);
  commit(b);
  const before = t.backup(b, "before-first-arrival.db");
  go(a, bob.session, b);
  const path = join(a.h.host.cluster!.folder.root, "permissions.sqlite");
  a.h.host.shutdown();
  b.h.host.shutdown();
  oldRegister(path);
  copyFileSync(before, b.db);

  const first = t.server(b.name, b.folder, clock);
  const owner = t.server(a.name, a.folder, clock);
  expect(owner.h.host.tribes.byId.get(team)?.owner).toBe(ada.me.pid);
  first.h.run(1000);
  expect(first.h.host.tribes.byId.get(team)?.owner).toBe(ada.me.pid);
  expect(rec(first, "bob")!.rank).toBe(RANK_MEMBER);
  expect(rec(owner, "ada")!.rank).toBe(RANK_OWNER);
  first.h.host.shutdown();
  owner.h.host.shutdown();
});

test("a world on its own keeps the longest-standing local member as heir", () => {
  const { h, me } = camp();
  const bob = record(h, survivor(h, "bob")), cy = record(h, survivor(h, "cy"));
  const team = me.team, tribes = h.host.tribes;
  expect(tribes.create(me, "Herons")).toBe("");
  for (const member of [cy, bob]) {
    expect(tribes.invite(me, member, true)).toBe("");
    expect(tribes.accept(member)).toBe("");
  }
  expect(tribes.leave(me)).toBe("");
  expect(tribes.of(cy)?.owner).toBe(cy.pid);
  expect(tribes.rename(cy, "Owls")).toBe("");
  expect(tribes.of(bob)?.name).toBe("Owls");
  expect(tribes.kick(cy, "bob")).toBe("");
  expect(tribes.of(bob)).toBeNull();
  expect(tribes.leave(cy)).toBe("");
  expect(tribes.byId.has(team)).toBe(false);
  h.host.shutdown();
});

test("a save from before founding takes the team's current standing", () => {
  const [a, b, clock] = worlds("before-founding", 2);
  const ada = arrive(a, "ada", a.world);
  const team = ada.me.team;
  commit(a);
  const before = t.backup(a, "before-founding.db");
  expect(a.h.host.tribes.create(ada.me, "Owls")).toBe("");
  const founded = t.restore(a, before, clock);
  const owner = rec(founded, "ada")!;
  expect(founded.h.host.tribes.of(owner)).toMatchObject({ id: team, name: "Owls", owner: owner.pid });
  expect(founded.h.host.tribes.leave(owner)).toBe("");
  const ended = t.restore(founded, before, clock);
  const alone = rec(ended, "ada")!;
  expect(ended.h.host.tribes.of(alone)).toBeNull();
  expect(alone.team).not.toBe(team);
  expect(ended.h.host.tribes.create(alone, "Herons")).toBe("");
  expect(ended.h.host.tribes.book!.row(alone.team)?.name).toBe("Herons");
  ended.h.host.shutdown();
  b.h.host.shutdown();
});
