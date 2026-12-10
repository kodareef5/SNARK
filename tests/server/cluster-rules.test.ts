// The rules a cluster's transfers keep (planning/architecture/transfers.md): a save restored from a backup makes no second copy,
// two claims of one file have one winner, a ticket works once for one name and not past its time, a destination that will not
// take a survivor says so before it leaves or gives it back whole, an operator can ask whether the cluster balances, and the
// machinery carries any record.

import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ClientSession } from "../../client/core/session.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { auditCluster } from "../../server/cluster/audit.ts";
import { TICKET_SECONDS } from "../../server/cluster/cluster.ts";
import { ClusterFolder } from "../../server/cluster/folder.ts";
import { PARCEL_FORMAT, hex, openParcel, parcelRecords, sealParcel, type ParcelHead } from "../../server/cluster/parcel.ts";
import { createHost } from "../../server/host.ts";
import { hashKey } from "../../server/records.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { RANK_MEMBER, RANK_OWNER } from "../../server/tribes.ts";
import { RecordCodec, idMap } from "../../server/persist/codec.ts";
import { SurvivorAccess } from "../../server/survivor-access.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { REJECT_FULL, REJECT_NAME, REJECT_TRAVEL, RESULT_FAR } from "../../shared/net/protocol.ts";
import { OBELISK, TRAVEL_TERMINAL } from "../../shared/world/obelisks.ts";
import { TestCluster, beat, commit, keyAt, places, rec, rise, travel } from "../fixtures/cluster.ts";
import { testKey } from "../fixtures/net.ts";

const t = new TestCluster();
afterAll(() => t.cleanup());
const reg = t.reg;
const id = (name: string): number => t.id(name);

test("a save restored from before a transfer gives up again what left and takes in again what came, so no second copy appears", () => {
  const clock = { ms: Date.now() };
  let a = t.server("Island", "restore", clock);
  let b = t.server("Miami", "restore", clock);
  const folder = a.h.host.cluster!.folder;
  const { session, me } = t.survivor(a, "ada");
  const pid = me.pid;
  commit(a, b);
  const aBefore = t.backup(a, "restore-a-before.db");
  const bBefore = t.backup(b, "restore-b-before.db");
  beat(a, b);
  const ticket = travel(a, session, b.world) as Uint8Array;
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket });
  b.h.run(400);
  rise(b, there);
  // On Miami it picks up five more stone, which the island never sees.
  b.h.host.items.mint(rec(b, "ada")!, id("stone"), 5);
  b.h.run(100);
  commit(a, b);
  const bBetween = t.backup(b, "restore-b-between.db");

  // The island restored from before it left gives the survivor up again, and Miami keeps it.
  a = t.restore(a, aBefore, clock);
  expect(a.log.filter((l) => l.includes("which this save did not know"))).toEqual([expect.stringContaining("ada left for Miami by transfer")]);
  expect(places(pid, folder, a, b)).toEqual(["world 2"]);
  expect(t.audit(a, b)).toEqual([]);

  // Back to the island with 45 stone.
  beat(a, b);
  const back = travel(b, there, a.world) as Uint8Array;
  const home = a.h.join("ada", {}, { key: keyAt("ada", 1), ticket: back });
  a.h.run(400);
  expect(home.state).toBe("active");
  const carried = new Map(a.h.host.items.held(rec(a, "ada")!));
  expect(carried.get(id("stone"))).toBe(45);
  expect(t.audit(a, b)).toEqual([]);

  // Miami restored from before it came takes the survivor in as it came, then gives it up as it left: none is there.
  b = t.restore(b, bBefore, clock);
  expect(b.log.filter((l) => l.includes("which this save did not know")).length).toBe(2);
  expect(places(pid, folder, a, b)).toEqual(["world 1"]);
  expect(t.audit(a, b)).toEqual([]);
  // Miami restored to while it was there gives it up again.
  b = t.restore(b, bBetween, clock);
  expect(places(pid, folder, a, b)).toEqual(["world 1"]);
  expect(t.audit(a, b)).toEqual([]);
  // The island restored from before it ever left gives it up for its first trip and takes it in again from its second.
  a = t.restore(a, aBefore, clock);
  expect(places(pid, folder, a, b)).toEqual(["world 1"]);
  expect(new Map(a.h.host.items.held(rec(a, "ada")!))).toEqual(carried);
  expect(t.audit(a, b)).toEqual([]);

  // A file that cannot be read is said exactly, at the start and in the audit, and nothing is made of it.
  const came = folder.places().find((p) => p.by === a.world)!;
  const bytes = readFileSync(join(folder.root, "parcels", came.file));
  writeFileSync(join(folder.root, "parcels", came.file), bytes.subarray(0, bytes.length - 9));
  a = t.restore(a, aBefore, clock);
  expect(a.log).toContain(`transfer ${came.id} is damaged and was left as it is: what it carries is not here`);
  expect(places(pid, folder, a, b)).toEqual([]);
  expect(t.audit(a, b)).toContain(`transfer ${came.id}: its file cannot be read: its seal does not match what it holds`);
  // Put right by an operator, the next start takes it in.
  writeFileSync(join(folder.root, "parcels", came.file), bytes);
  a = t.restore(a, t.backup(a, "restore-a-damaged.db"), clock);
  expect(places(pid, folder, a, b)).toEqual(["world 1"]);
  expect(t.audit(a, b)).toEqual([]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("a save restored from before a tame went into its ball gives the tame up too when the survivor's transfer carried it", () => {
  const clock = { ms: Date.now() };
  let a = t.server("Island", "kept", clock);
  const b = t.server("Miami", "kept", clock);
  const folder = a.h.host.cluster!.folder;
  const ada = t.survivor(a, "ada");
  const { items, balls, records, taming } = a.h.host;
  const ents = a.h.world.ents;
  const me = a.h.ent(ada.session);
  const raptor = records.byPid.get(ents.pid[a.h.host.spawnCreature("core:raptor", ents.x[me]! + 4, ents.z[me]!, 12)]!)!;
  expect(taming.give(raptor, ada.me, 0.75)).toBe(true);
  a.h.run(100);
  commit(a, b);
  const before = t.backup(a, "kept-a-before.db");
  items.mint(ada.me, id("soul_ball"), 1);
  expect(balls.keepIn(ada.me, items.inv(ada.me).item.indexOf(id("soul_ball")), records.entOf.get(raptor.pid)!)).toBe("");
  beat(a, b);
  const ticket = travel(a, ada.session, b.world) as Uint8Array;
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket });
  b.h.run(400);
  expect(there.state).toBe("active");
  a = t.restore(a, before, clock);
  expect(places(raptor.pid, folder, a, b)).toEqual(["world 2"]);
  expect(t.audit(a, b)).toEqual([]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("of two claims on one file one wins and the other is refused cleanly", () => {
  const clock = { ms: Date.now() };
  const a = t.server("Island", "claims", clock);
  const b = t.server("Miami", "claims", clock);
  const folder = a.h.host.cluster!.folder;
  const { session, me } = t.survivor(a, "ada");
  beat(a, b);
  const ticket = travel(a, session, b.world) as Uint8Array;
  // Two servers rename the one file at once: one of them has it.
  const sealed = folder.places().find((p) => p.by === 0)!;
  const key = hex(hashKey(keyAt("ada", 2)));
  const [one, two] = [new ClusterFolder(folder.root), new ClusterFolder(folder.root)];
  expect([one.take(sealed.id, sealed.from, 2, key), two.take(sealed.id, sealed.from, 3, key)]).toEqual([true, false]);
  expect(one.untake(folder.place(sealed.id)!)).toBe(true);
  // The destination takes it first: its owner on the island is told where it is, and nothing moves.
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket });
  b.h.run(400);
  expect(there.state).toBe("active");
  const home = a.h.join("ada", {}, { key: keyAt("ada", 1) });
  a.h.run(400);
  expect([home.state, home.closeReason, home.closeText]).toEqual(["closed", REJECT_TRAVEL, "ada is on Miami: travel back from there"]);
  expect(places(me.pid, folder, a, b)).toEqual(["world 2"]);
  expect(t.audit(a, b)).toEqual([]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("a ticket works once, for its own name, before it expires, and not for a survivor that went back", () => {
  const clock = { ms: Date.now() };
  const a = t.server("Island", "tickets", clock);
  const b = t.server("Miami", "tickets", clock);
  const folder = a.h.host.cluster!.folder;
  const { session, me } = t.survivor(a, "ada");
  beat(a, b);
  const ticket = travel(a, session, b.world) as Uint8Array;
  const turned = (s: ClientSession): [string, number, string] => [s.state, s.closeReason, s.closeText];
  const join = (name: string, key: Uint8Array, with_: Uint8Array): ClientSession => {
    const s = b.h.join(name, {}, { key, ticket: with_ });
    b.h.run(300);
    return s;
  };
  expect(turned(join("bea", keyAt("bea", 2), ticket))).toEqual(["closed", REJECT_TRAVEL, "that ticket is for ada, not for bea"]);
  const forged = ticket.slice();
  forged[31] = forged[31]! ^ 1;
  expect(turned(join("ada", keyAt("ada", 2), forged))).toEqual(["closed", REJECT_TRAVEL, "no survivor of this cluster is travelling with that ticket"]);
  expect(places(me.pid, folder, a, b)).toEqual(["sealed"]);
  const there = join("ada", keyAt("ada", 2), ticket);
  expect(there.state).toBe("active");
  rise(b, there);
  // Another browser with the same ticket is refused. The one it was used for may join with it again, and nothing moves.
  expect(turned(join("ada", testKey("a thief"), ticket))).toEqual(["closed", REJECT_TRAVEL, "that ticket has been used"]);
  expect(places(me.pid, folder, a, b)).toEqual(["world 2"]);

  // Going back, the page waits past its ticket's time: the island refuses it, and Miami takes the survivor back.
  beat(a, b);
  const back = travel(b, there, a.world) as Uint8Array;
  clock.ms += TICKET_SECONDS * 1000;
  beat(a);
  const late = a.h.join("ada", {}, { key: keyAt("ada", 1), ticket: back });
  a.h.run(300);
  expect(turned(late)).toEqual(["closed", REJECT_TRAVEL, "that ticket has expired, and ada goes back to Miami"]);
  beat(b);
  expect(places(me.pid, folder, a, b)).toEqual(["world 2"]);
  const again = a.h.join("ada", {}, { key: keyAt("ada", 1), ticket: back });
  a.h.run(300);
  expect(turned(again)).toEqual(["closed", REJECT_TRAVEL, "ada went back to Miami"]);
  expect(t.audit(a, b)).toEqual([]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("a new survivor may not take a name another map of the cluster has, in any case", async () => {
  const clock = { ms: Date.now() };
  const a = t.server("Island", "names", clock);
  const b = t.server("Miami", "names", clock);
  const ada = t.survivor(a, "ada");
  beat(a, b);
  for (const opts of [{ intent: "create" as const, createRequest: testKey("draft") }, {}]) {
    for (const name of ["ada", "ADA"]) {
      const s = b.h.join(name, {}, { key: testKey(`another ${name}`), ...opts });
      b.h.run(300);
      expect([s.state, s.closeReason]).toEqual(["closed", REJECT_NAME]);
    }
  }
  const available = async (name: string): Promise<unknown> => {
    const req = new Request("https://play.example/survivors", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "available", name, key: Buffer.from(testKey("page")).toString("hex") }) });
    return ((await (await new SurvivorAccess(b.h.host).answer(req, "203.0.113.9")).json()) as { available: boolean }).available;
  };
  expect([await available("Ada"), await available("bo")]).toEqual([false, true]);
  // On one map too, a name in another case is taken.
  const bo = b.h.join("bo", {}, { key: testKey("bo") });
  b.h.run(300);
  expect(bo.state).toBe("active");
  expect(await available("BO")).toBe(false);
  // A map wiped since holds only its new survivors' names, so the old ones are free again.
  const names = join(a.h.host.cluster!.folder.root, "servers", `${a.world}.names`);
  const kept = readFileSync(names, "utf8");
  writeFileSync(names, "{}");
  expect(await available("Ada")).toBe(true);
  writeFileSync(names, kept);
  // Ada herself still arrives there with her ticket.
  beat(a, b);
  const ticket = travel(a, ada.session, b.world) as Uint8Array;
  const there = b.h.join("ada", {}, { key: keyAt("ada", b.world), ticket });
  b.h.run(400);
  expect(there.state).toBe("active");
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("a destination that will not take a survivor refuses before it leaves where that can be known, and otherwise it comes back whole", () => {
  const clock = { ms: Date.now() };
  // The servers run content with a thing that may not leave its server, but for one.
  const keepsake = { type: "item", class: "resource", id: "core:keepsake", stack: 100, weight: 0.01, color: 1, label: "Keepsake", travels: false } as const;
  const own = compileContent([...CORE_CONTENT, keepsake]).registry!;
  const a = t.server("Island", "refuse", clock, { reg: own });
  const b = t.server("Miami", "refuse", clock, { reg: own, maxClients: 2 });
  const c = t.server("Tampa", "refuse", clock, { reg: own, argv: ["?PreventDownloadSurvivors=True"] });
  const d = t.server("Keys", "refuse", clock);
  const folder = a.h.host.cluster!.folder;
  const { session, me } = t.survivor(a, "ada");
  const zed = t.survivor(a, "zed");
  a.h.host.items.mint(me, own.index.get("core:keepsake")!, 3);
  // The name ada on Miami is someone else's: a clash from before names were the cluster's, when Island had not said its names.
  writeFileSync(join(folder.root, "servers", `${a.world}.names`), "{}");
  b.h.join("ada", {}, { key: testKey("another ada") });
  b.h.run(300);
  beat(a, b, c, d);
  const leave = (to: number): string => a.h.host.cluster!.leave(a.h.client(session)!, to);
  expect(leave(b.world)).toBe("you are carrying Keepsake, which cannot be transferred: drop such items and try again");
  const inv = a.h.host.items.inv(me);
  a.h.host.items.burn(me, inv.item.indexOf(own.index.get("core:keepsake")!), 3);
  expect(leave(b.world)).toBe("the name ada belongs to another survivor on Miami");
  expect(leave(c.world)).toBe("Tampa takes no survivors from other servers");
  expect(leave(d.world)).toBe("Keys runs other content, which what a survivor carries may not exist in");
  // Zed may go to Miami, and then Miami fills up before it arrives.
  const ticket = travel(a, zed.session, b.world) as Uint8Array;
  b.h.join("cy", {}, { key: keyAt("cy", 2) });
  b.h.run(300);
  beat(a, b);
  expect(leave(b.world)).toBe("Miami is full");
  expect(places(me.pid, folder, a, b, c, d)).toEqual(["world 1"]);
  const turned = b.h.join("zed", {}, { key: keyAt("zed", 2), ticket });
  b.h.run(300);
  expect([turned.state, turned.closeReason]).toEqual(["closed", REJECT_FULL]);
  // Its page goes back to the island, which gives it back whole.
  const home = a.h.join("zed", {}, { key: keyAt("zed", 1) });
  a.h.run(400);
  expect(home.state).toBe("active");
  expect(a.h.host.items.held(rec(a, "zed")!).get(own.index.get("core:stone")!)).toBe(40);
  expect(places(zed.me.pid, folder, a, b, c, d)).toEqual(["world 1"]);
  commit(a, b, c, d);
  expect(auditCluster(folder, own).lines).toEqual(["the cluster balances: 4 worlds, 2 transfers recorded, 0 on the way"]);
  for (const s of [a, b, c, d]) s.h.host.shutdown();
});

test("a survivor leaves only at a terminal it stands at, which nothing harms and nobody owns; a cheat sends it from anywhere", () => {
  const clock = { ms: Date.now() };
  const a = t.server("Island", "terminal", clock, { host: { dev: true } });
  const b = t.server("Miami", "terminal", clock);
  const ada = t.survivor(a, "ada");
  beat(a, b);
  const { structs } = a.h.world;
  const kind = a.h.reg.index.get(TRAVEL_TERMINAL)!;
  // Twenty metres off, and a wall that is no terminal, are both too far from any terminal.
  const far = structs.add(kind, a.h.world.spawn.x + 20, a.h.world.hf.heightAt(a.h.world.spawn.x + 20, a.h.world.spawn.z) + 0.6, a.h.world.spawn.z, 0, 0, 1000000);
  const wall = structs.add(id("wall"), a.h.world.spawn.x + 2, 1.5, a.h.world.spawn.z + 2, 0, ada.me.team, 500);
  expect([travel(a, ada.session, b.world, far), travel(a, ada.session, b.world, wall)]).toEqual([RESULT_FAR, RESULT_FAR]);
  // The obelisk and its terminal take no harm of any kind, and belong to no tribe, so nothing joins or rests on them.
  expect([a.h.reg.structTakes[kind], a.h.reg.structTakes[a.h.reg.index.get(OBELISK)!], structs.chunks[Math.floor(far / 65536)]!.owner[far & 0xffff]]).toEqual([null, null, 0]);
  expect(a.h.host.tribes.may(ada.me, 0)).toBe(false);
  // A player has no travel command; an operator's cheat sends it from where it stands.
  expect(a.h.say(ada.session, "travel Miami").join(" ")).toContain("cheat");
  a.h.say(ada.session, "enablecheats");
  a.h.say(ada.session, "travel Miami");
  expect(ada.session.travelled?.world).toBe(b.world);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("each server's switches say what may leave it and what may come: survivors, and what they carry", () => {
  const clock = { ms: Date.now() };
  const a = t.server("Island", "switches", clock, { argv: ["?PreventUploadItems=True"] });
  const b = t.server("Miami", "switches", clock, { argv: ["?PreventDownloadItems=True"] });
  const c = t.server("Tampa", "switches", clock, { argv: ["?noTributeDownloads=True"] });
  const d = t.server("Keys", "switches", clock, { argv: ["?PreventUploadSurvivors=True"] });
  const ada = t.survivor(a, "ada");
  const cy = t.survivor(c, "cy");
  beat(a, b, c, d);
  const leave = (s: typeof a, who: typeof ada, to: number): string => s.h.host.cluster!.leave(s.h.client(who.session)!, to);
  expect(leave(a, ada, b.world)).toBe("this server does not let things leave it: drop what you carry and try again");
  expect(leave(c, cy, b.world)).toBe("Miami takes no things from other servers: drop what you carry and try again");
  const inv = a.h.host.items.inv(ada.me);
  for (let s = 0; s < inv.cap; s++) if (inv.item[s] !== 0) a.h.host.items.burn(ada.me, s, inv.count[s]!);
  expect(leave(a, ada, c.world)).toBe("Tampa takes no survivors from other servers");
  expect(d.h.host.cluster!.destinations().map((x) => x.why)).toEqual(Array(3).fill("this server does not let survivors leave it"));
  // Carrying nothing, it may go where things may not.
  expect(leave(a, ada, b.world)).toBe("");
  expect(t.audit(a, b, c, d)).toEqual([]);
  for (const s of [a, b, c, d]) s.h.host.shutdown();
});

test("full soul balls travel unless a switch or a list keeps them, lists say which things stay, and a short ticket runs out", () => {
  const clock = { ms: Date.now() };
  const keepsake = { type: "item", class: "resource", id: "core:keepsake", stack: 100, weight: 0.01, color: 1, label: "Keepsake", travels: false } as const;
  const own = compileContent([...CORE_CONTENT, keepsake]).registry!;
  const k = (name: string): number => own.index.get(`core:${name}`)!;
  const a = t.server("Island", "creatures", clock, { reg: own, argv: ["?TravelTicketSeconds=30"] });
  const b = t.server("Miami", "creatures", clock, { reg: own, argv: ["?PreventDownloadDinos=True"] });
  const c = t.server("Tampa", "creatures", clock, { reg: own });
  const folder = a.h.host.cluster!.folder;
  const ada = t.survivor(a, "ada");
  const { items, balls, records, taming } = a.h.host;
  const ents = a.h.world.ents;
  const me = a.h.ent(ada.session);
  const raptor = records.byPid.get(ents.pid[a.h.host.spawnCreature("core:raptor", ents.x[me]! + 4, ents.z[me]!, 12)]!)!;
  expect(taming.give(raptor, ada.me, 0.75)).toBe(true);
  a.h.run(100);
  items.mint(ada.me, k("soul_ball"), 1);
  expect(balls.keepIn(ada.me, items.inv(ada.me).item.indexOf(k("soul_ball")), records.entOf.get(raptor.pid)!)).toBe("");
  const list = (s: typeof a, name: string, words: string): void => expect(s.h.host.rules.set(rowOf(name)!, words, "console")).toBe("");
  const leave = (to: number): string => a.h.host.cluster!.leave(a.h.client(ada.session)!, to);
  beat(a, b, c);
  expect(leave(b.world)).toBe("Miami takes no creatures from other servers: put down your full soul balls and try again");
  expect(a.h.host.setSetting("PreventUploadDinos", "True")).toBe("");
  expect(leave(c.world)).toBe("this server does not let creatures leave it: put down your full soul balls and try again");
  expect(a.h.host.setSetting("PreventUploadDinos", "False")).toBe("");
  list(a, "PreventTransferForClassNames", "core:raptor");
  expect(leave(c.world)).toBe("the raptor in your soul ball may not leave this server: put the ball down and try again");
  list(a, "PreventTransferForClassNames", "");
  // A thing content keeps on its server travels once the allow list names it, and a list keeps any other.
  items.mint(ada.me, k("keepsake"), 2);
  expect(leave(c.world)).toBe("you are carrying Keepsake, which cannot be transferred: drop such items and try again");
  list(a, "AllowTransferForItemClassNames", "core:keepsake");
  list(a, "PreventTransferForItemClassNames", "core:stone");
  expect(leave(c.world)).toBe("you are carrying stone, which cannot be transferred: drop such items and try again");
  list(a, "PreventTransferForItemClassNames", "");

  // Tampa asks its own content and lists as the survivor arrives, and turns it away whole.
  const ticket = travel(a, ada.session, c.world) as Uint8Array;
  const turned = (): [string, number, string] => {
    const s = c.h.join("ada", {}, { key: keyAt("ada", 3), ticket });
    c.h.run(300);
    return [s.state, s.closeReason, s.closeText];
  };
  expect(turned()).toEqual(["closed", REJECT_TRAVEL, "this server takes no Keepsake from other servers, so ada must come without it"]);
  list(c, "AllowTransferForItemClassNames", "core:keepsake");
  list(c, "PreventTransferForClassNames", "core:raptor");
  expect(turned()).toEqual(["closed", REJECT_TRAVEL, "this server takes no raptor from other servers, so ada must come without its soul ball"]);
  list(c, "PreventTransferForClassNames", "");
  expect(c.h.host.setSetting("PreventDownloadDinos", "True")).toBe("");
  expect(turned()).toEqual(["closed", REJECT_TRAVEL, "this server takes no creatures from other servers, so ada must come without full soul balls"]);
  expect([places(ada.me.pid, folder, a, b, c), places(raptor.pid, folder, a, b, c)]).toEqual([["sealed"], ["sealed"]]);
  // Its thirty seconds past, the island takes it back with the ball and the tame in it.
  clock.ms += 30_000;
  beat(a);
  expect([places(ada.me.pid, folder, a, b, c), places(raptor.pid, folder, a, b, c)]).toEqual([["world 1"], ["world 1"]]);
  expect(items.inv(rec(a, "ada")!).ref!.includes(raptor.pid)).toBe(true);
  commit(a, b, c);
  expect(auditCluster(folder, own).ok).toBe(true);
  for (const s of [a, b, c]) s.h.host.shutdown();
});

test("an operator asks a running server whether the cluster balances, and is told what does not", () => {
  const clock = { ms: Date.now() };
  const a = t.server("Island", "audit", clock);
  const b = t.server("Miami", "audit", clock);
  const folder = a.h.host.cluster!.folder;
  const { session } = t.survivor(a, "ada");
  beat(a, b);
  const ticket = travel(a, session, b.world) as Uint8Array;
  commit(a, b);
  expect(a.h.host.exec("cluster audit")).toBe("the cluster balances: 2 worlds, 1 transfers recorded, 1 on the way");
  b.h.join("ada", {}, { key: keyAt("ada", 2), ticket });
  b.h.run(400);
  commit(a, b);
  expect(b.h.host.exec("cluster audit")).toBe("the cluster balances: 2 worlds, 2 transfers recorded, 0 on the way");
  beat(a, b);
  const came = folder.places()[0]!;
  expect(a.h.host.exec("cluster").split("\n").slice(1)).toEqual(["  world 2: Miami (proving:1), 1 of 70", `  ada left for Miami by transfer ${came.id}`]);
  // A file taken out of the folder by hand is missed.
  renameSync(join(folder.root, "parcels", came.file), join(t.dir, "taken out"));
  expect(a.h.host.exec("cluster audit").split("\n")).toEqual([
    `world 1 records that transfer ${came.id} left, and the folder has no file of it from there`,
    `world 2 records that transfer ${came.id} came, and the folder has no file of it taken there`,
  ]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});

test("a save that was in a cluster starts only in it, with its own folder, and two saves never share a world", () => {
  const clock = { ms: Date.now() };
  const a = t.server("Island", "guards", clock);
  t.survivor(a, "ada");
  a.h.host.shutdown();
  const start = (argv: string[], db = a.db): string => {
    try {
      createHost(reg, { dbPath: db, config: loadConfig({}, argv).rules, log: () => {} }).shutdown();
      return "";
    } catch (err) {
      return (err as Error).message;
    }
  };
  expect(start([])).toBe("this save is in the cluster test: start it with -clusterid=test and the folder it used, so that what left it can come back");
  expect(start(["-clusterid=other", `-ClusterDirOverride=${join(t.dir, "guards")}`])).toBe("this save is in the cluster test, not other: start it with -clusterid=test");
  expect(start(["-clusterid=test", `-ClusterDirOverride=${join(t.dir, "elsewhere")}`])).toStartWith(`this save is world 1 of the cluster test, and the folder ${join(t.dir, "elsewhere", "test")} does not know it`);
  // A save made alone numbers its records as world 1 too, which is taken here.
  const alone = join(t.dir, "alone.db");
  createHost(reg, { dbPath: alone, log: () => {} }).shutdown();
  expect(start(["-clusterid=test", `-ClusterDirOverride=${join(t.dir, "guards")}`], alone)).toStartWith(`world 1 of the cluster in ${join(t.dir, "guards", "test")} is the save ${a.db}`);
  // A new save takes the next world.
  const b = t.server("Miami", "guards", clock);
  expect(b.world).toBe(2);
  b.h.host.shutdown();
});

test("a server whose save is in a folder not made yet makes it, with the cluster's folder beside the save", () => {
  const host = createHost(reg, { dbPath: join(t.dir, "var", "cluster", "miami.db"), config: loadConfig({}, ["-clusterid=florida"]).rules, log: () => {} });
  expect(host.cluster!.world).toBe(1);
  expect(existsSync(join(t.dir, "var", "cluster", "clusters", "florida", "servers", "1.json"))).toBe(true);
  host.shutdown();
});

test("a transfer's file carries any record, as a save keeps it: a creature with its saddle and inventory, a loose stack", () => {
  const clock = { ms: Date.now() };
  const a = t.server("Island", "records", clock);
  const { records, items } = a.h.host;
  const rex = records.byPid.get(a.h.world.ents.pid[a.h.host.spawnCreature("core:parasaur", 240, 240, 12)]!)!;
  rex.saddle = id("saddle_parasaur");
  rex.team = 1 << 20;
  items.mint(rex, id("saddle_parasaur"), 1, 4);
  items.mint(rex, id("berry"), 20);
  const bag = records.create(id("bag"), "");
  items.mint(bag, id("stone"), 7);
  const head: ParcelHead = { format: PARCEL_FORMAT, id: "0".repeat(32), what: "creature", from: 1, to: 2, name: rex.name, pid: rex.pid, hop: 1, tick: a.h.world.tick, made: clock.ms, expires: 0, ticket: "", key: "", content: reg.baseHash, tribe: null, items: {}, pids: [rex.pid, bag.pid], seq: records.nextSeq, teams: records.nextTeam };
  const bytes = sealParcel(reg, head, [rex, bag]);
  const parcel = openParcel(bytes);
  expect(parcel.head).toEqual(head);
  const back = parcelRecords(reg, parcel);
  const plain = new RecordCodec(Uint16Array.from(reg.ids, (_, i) => i), idMap(reg, reg.ids.map((s, i): [string, number] => [s, i]), reg.ids.length), false);
  const form = (r: typeof rex): string => Buffer.from(plain.encode(r)).toString("hex");
  expect(back.map((r) => [r.pid, r.kind, r.x, r.z, form(r)])).toEqual([rex, bag].map((r) => [r.pid, r.kind, r.x, r.z, form(r)]));
  expect([back[0]!.saddle, items.held(back[0]!).get(id("berry")), items.held(back[1]!).get(id("stone"))]).toEqual([id("saddle_parasaur"), 20, 7]);
  // A byte changed anywhere breaks the seal.
  const broken = bytes.slice();
  broken[broken.length - 3] = broken[broken.length - 3]! ^ 4;
  expect(() => openParcel(broken)).toThrow("its seal does not match what it holds");
  a.h.host.shutdown();
});

test("a travelling owner keeps the tribe on both worlds and on return", () => {
  const clock = { ms: Date.now() };
  const a = t.server("Island", "tribe", clock);
  const b = t.server("Miami", "tribe", clock);
  const ada = t.survivor(a, "ada");
  const bea = t.survivor(a, "bea");
  const { tribes } = a.h.host;
  expect(tribes.create(ada.me, "Raptors")).toBe("");
  tribes.invite(ada.me, bea.me, true);
  expect(tribes.accept(bea.me)).toBe("");
  const team = ada.me.team;
  beat(a, b);
  const ticket = travel(a, ada.session, b.world) as Uint8Array;
  expect(tribes.of(bea.me)).toMatchObject({ id: team, owner: ada.me.pid, members: [bea.me.pid] });
  expect(bea.me.rank).toBe(RANK_MEMBER);
  expect(tribes.rename(bea.me, "Wolves")).toBe("only the tribe's owner may rename it");
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket });
  b.h.run(400);
  rise(b, there);
  expect(b.h.host.tribes.of(rec(b, "ada")!)).toMatchObject({ id: team, name: "Raptors", owner: ada.me.pid });
  expect(rec(b, "ada")!.rank).toBe(RANK_OWNER);
  beat(a, b);
  const back = travel(b, there, a.world) as Uint8Array;
  a.h.join("ada", {}, { key: keyAt("ada", 1), ticket: back });
  a.h.run(400);
  expect(tribes.of(rec(a, "ada")!)).toMatchObject({ id: team, owner: ada.me.pid, members: [bea.me.pid, ada.me.pid] });
  expect([rec(a, "ada")!.rank, bea.me.rank]).toEqual([RANK_OWNER, RANK_MEMBER]);
  a.h.host.shutdown();
  b.h.host.shutdown();
});
