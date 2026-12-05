// The uplink's creature search (server/search.ts): what a scan finds equals a walk of the whole store, the nearest kept
// and the best sent; whose a creature is and the row on enemies' tames; the sky's rule; no person found; the dish's
// wait, kept over a restart; the line of searches; an asker who goes mid-scan; the tame list at once; a spot from afar.

import { expect, test } from "bun:test";
import uplink from "../../modules/uplink.ts";
import type { ModuleDef } from "../../server/api/module.ts";
import { SEARCH_WAIT } from "../../server/search.ts";
import { foundOf, search, spotFound, tameList, type FindAsk } from "../../client/core/found.ts";
import type { ClientSession } from "../../client/core/session.ts";
import type { SpeciesDef } from "../../shared/content/defs.ts";
import { CMD_SEARCH, CMD_STRUCT, OWN_FOUND, RESULT_BUSY, RESULT_COOLDOWN, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK, RESULT_WAIT } from "../../shared/net/protocol.ts";
import { SEARCH_SPOT, SEX_FEMALE, TAME_STAYING, WHOSE_ALLY, WHOSE_ENEMY, WHOSE_OWN, WHOSE_WILD, writeFind, writeRow, writeTameTail, writeTamesHead } from "../../shared/net/found.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { ownKinds } from "../../client/core/readers.ts";
import { F_ALIVE, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { STRUCT_LIGHT } from "../../shared/world/upkeep.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { house } from "../fixtures/house.ts";
import type { Harness } from "../fixtures/net.ts";
import { setDown as setOnGround } from "../fixtures/beds.ts";
import { IDLE, deskAt, seated, until as untilPlays, use as useDesk } from "../fixtures/desk-seat.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { extendModules } from "../../server/settings/catalog.ts";
import { camp, creature, put, record, restart, send, survivor, until, vehicle, type Camp } from "../kit/kit.ts";

const STRANGERS = 999_101;
const ANY: FindAsk = { species: 0, least: 0, most: 0, sex: 0, whose: 0, x: 0, z: 0 };

/** A module that makes every search of `admins` an admin's, as Uplink.admin does. */
const admins = new Set<number>();
const adminModule: ModuleDef = { name: "searchadmin", api: 1, setup: (m) => m.on("uplink.search", (e) => void (admins.has(Number(e.data.pid)) && (e.data.admin = true))) };
const fields = fieldsModule();

/** A lit dish set down `dz` m north of `s`, fed and burning. */
function litDish(h: Harness, s: ClientSession, dz = 4): number {
  const ref = setDown(h, s, "core:piece_uplink", 0, dz);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 2);
  expect(send(h, s, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_LIGHT)))).toBe(RESULT_OK);
  h.run(200);
  return ref;
}

/** A survivor of `tribe` at a spot, in a Meridian helmet, seen from the sky as a stranger sees: no admin's sight. */
function searcher(h: Harness, name: string, tribe: string, at: { x: number; z: number }): ClientSession {
  const s = survivor(h, name, { tribe, at, items: { piece_uplink: 2 } });
  h.say(s, "armor meridian");
  h.run(200);
  h.client(s)!.strangerSight = true;
  return s;
}

/** The tick the dish at `ref` may search again, as its record keeps it. */
function waits(h: Harness, ref: number): number {
  return h.host.fixtures.find(ref)!.part(SEARCH_WAIT)!.ready;
}

function searchCamp(o: { rules?: Record<string, string | number | boolean>; save?: boolean } = {}): Camp & { dish: number } {
  const c = camp({ tribe: "Reds", items: { piece_uplink: 4 }, host: { modules: [uplink, adminModule, fields.def] }, ...o });
  c.h.say(c.ada, "armor meridian");
  c.h.run(200);
  c.h.client(c.ada)!.strangerSight = true;
  return { ...c, dish: litDish(c.h, c.ada) };
}

/** Sends a search and runs until its answer: the code, and the scan's finds once it ends. */
function ask(h: Harness, s: ClientSession, find: Partial<FindAsk>): number {
  const was = foundOf(s).tick;
  const code = send(h, s, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...find }));
  if (code === RESULT_OK) until(h, () => foundOf(s).tick !== was, 5);
  return code;
}

/** What a walk of every slot finds for `find`: the nearest 128 by distance and index, those a sky eye may see, the best `most`. */
function brute(h: Harness, s: ClientSession, find: Partial<FindAsk>, most = 16, enemies = false): number[] {
  const f = { ...ANY, ...find };
  const side = h.world.dims.chunksX * 64;
  [f.x, f.z] = [Math.min(Math.max(f.x, 0), side), Math.min(Math.max(f.z, 0), side)];
  const ents = h.world.ents, c = h.client(s)!, team = record(h, s).team, reg = h.reg;
  const rows: [number, number][] = [];
  for (let e = 0; e < ents.cap; e++) {
    if ((ents.flags[e]! & (F_ALIVE | F_PLAYER | F_PROP)) !== F_ALIVE) continue;
    const k = ents.kind[e]!, d = reg.defs[k] as SpeciesDef | null;
    if (d?.type !== "species" || d.class !== "creature" || reg.vehicle[k] || (f.species !== 0 && k !== f.species)) continue;
    if (ents.level[e]! < f.least || ents.level[e]! > (f.most || 65535)) continue;
    const t = ents.team[e]!, whose = t === 0 ? WHOSE_WILD : t === team ? WHOSE_OWN : h.world.trust.alliances.allied(team, t) ? WHOSE_ALLY : WHOSE_ENEMY;
    const mask = (f.whose || 15) & (enemies ? 15 : 7);
    if ((mask & (1 << whose)) === 0) continue;
    const female = h.host.records.byPid.get(ents.pid[e]!)?.genome?.female;
    if (f.sex !== 0 && (female ? 2 : 1) !== f.sex) continue;
    rows.push([(ents.x[e]! - f.x) ** 2 + (ents.z[e]! - f.z) ** 2, e]);
  }
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return rows.slice(0, 128).map(([, e]) => e).filter((e) => !h.host.skySight.farHides(c, e, true)).slice(0, most).map((e) => ents.handleOf(e));
}

/** A search whose answer is checked against the walk, in the tick the scan ended. */
function same(h: Harness, s: ClientSession, find: Partial<FindAsk>, most = 16, enemies = false): number[] {
  const scans = h.host.search.stats.scans;
  expect(send(h, s, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...find }))).toBe(RESULT_OK);
  expect(until(h, () => h.host.search.stats.scans > scans, 5)).toBe(true);
  const want = brute(h, s, find, most, enemies);
  const was = foundOf(s).tick;
  until(h, () => foundOf(s).tick !== was, 2);
  expect(foundOf(s).creatures.map((r) => r.handle)).toEqual(want);
  return want;
}

/** Wild creatures of a few kinds and levels scattered round (x, z), staying where they are put. */
function herd(h: Harness, x: number, z: number, n: number, seed = 1): number[] {
  const kinds = ["dodo", "raptor", "parasaur", "trike"];
  let r = seed;
  const rand = (): number => ((r = (r * 16807) % 2147483647) / 2147483647);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(creature(h, kinds[i % kinds.length]!, { x: x + (rand() - 0.5) * 160, z: z + (rand() - 0.5) * 160 }, 1 + Math.floor(rand() * 60)).e);
  return out;
}

test("a search finds what a walk of the whole store finds, by species, level, sex and whose", () => {
  const { h, ada, at } = searchCamp({ rules: { UplinkSearchCooldown: 0 } });
  h.host.search.slice = 300;
  herd(h, at.x, at.z, 60);
  const dodo = h.reg.index.get("core:dodo")!;
  const near = { x: at.x + 30, z: at.z - 20 };
  expect(same(h, ada, near).length).toBe(16);
  same(h, ada, { ...near, species: dodo });
  same(h, ada, { ...near, least: 20, most: 40 });
  same(h, ada, { ...near, sex: SEX_FEMALE });
  same(h, ada, { ...near, whose: 1 << WHOSE_WILD, species: dodo, least: 10 });
  expect(h.host.search.stats.slices).toBeGreaterThan(h.host.search.stats.scans);
  h.say(ada, "setting UplinkSearchResults 32");
  expect(same(h, ada, near, 32).length).toBe(32);
  // A search asks for no more than 32, and the place is held to the map.
  h.say(ada, "setting UplinkSearchResults 100");
  expect(h.host.rules.num("UplinkSearchResults")).toBeLessThanOrEqual(32);
  const off = same(h, ada, { x: -5000, z: 1e9 }, 32);
  expect(foundOf(ada).x).toBe(0);
  expect(off.length).toBe(32);
});

test("the nearest 128 are kept before the sky's rule, and the best sent nearest first", () => {
  const { h, ada, at } = searchCamp({ rules: { UplinkSearchCooldown: 0 } });
  // 130 dodos in a stranger's shield, every one nearer the place than five more in the open beyond it.
  const mid = { x: at.x + 60, z: at.z + 60 };
  const inside: number[] = [], beyond: number[] = [];
  for (let i = -7; i <= 7 && inside.length < 130; i++) for (let j = -7; j <= 7 && inside.length < 130; j++) if (i * i + j * j <= 49) inside.push(creature(h, "dodo", { x: mid.x + i * 1.4, z: mid.z + j * 1.4 }).e);
  for (let i = 0; i < 5; i++) beyond.push(creature(h, "dodo", { x: mid.x + 20 + i * 2, z: mid.z }).e);
  expect(inside.length).toBe(130);
  const shield = fields.heard.m!.fields.raise(strangerShell(mid.x, 0, mid.z, 11, { owner: STRANGERS, flags: 0 })) as number;
  h.run(300);
  const dodo = h.reg.index.get("core:dodo")!;
  // The 128 nearest are all hidden, so nothing comes, though five beyond are in the open.
  expect(same(h, ada, { ...mid, species: dodo })).toEqual([]);
  expect(beyond.every((e) => !h.host.skySight.farHides(h.client(ada)!, e, true))).toBe(true);
  fields.heard.m!.fields.remove(shield);
  h.run(300);
  const found = same(h, ada, { ...mid, species: dodo });
  const ents = h.world.ents, d = (handle: number): number => Math.hypot(ents.x[ents.resolve(handle)]! - mid.x, ents.z[ents.resolve(handle)]! - mid.z);
  expect(found.length).toBe(16);
  for (let i = 1; i < found.length; i++) expect(d(found[i]!)).toBeGreaterThanOrEqual(d(found[i - 1]!));
  expect(found.every((x) => inside.includes(ents.resolve(x)))).toBe(true);
});

test("wild, own and allied tames are found; another tribe's only with the row", () => {
  const { h, ada, at, me } = searchCamp({ rules: { UplinkSearchCooldown: 0 } });
  const place = { x: at.x - 70, z: at.z + 50 };
  const [wild, own, ally, enemy] = [0, 1, 2, 3].map((i) => creature(h, "raptor", { x: place.x + i * 3, z: place.z }).e);
  const greens = STRANGERS + 1;
  const own_ = (e: number, team: number): void => {
    h.world.ents.setTeam(e, team);
    h.host.records.byPid.get(h.world.ents.pid[e]!)!.team = team;
  };
  own_(own!, me.team);
  own_(ally!, greens);
  own_(enemy!, STRANGERS);
  h.world.trust.alliances.add(7, me.team);
  h.world.trust.alliances.add(7, greens);
  const raptor = h.reg.index.get("core:raptor")!;
  const whose = (): number[] => foundOf(ada).creatures.map((r) => r.whose);
  same(h, ada, { ...place, species: raptor });
  expect(whose().slice(0, 3).sort()).toEqual([WHOSE_WILD, WHOSE_OWN, WHOSE_ALLY]);
  expect(foundOf(ada).creatures.slice(0, 3).map((r) => h.world.ents.resolve(r.handle)).sort()).toEqual([wild!, own!, ally!].sort());
  expect(foundOf(ada).creatures.some((r) => r.whose === WHOSE_ENEMY)).toBe(false);
  // Asking for another tribe's alone finds nothing while the row is off.
  same(h, ada, { ...place, species: raptor, whose: 1 << WHOSE_ENEMY });
  expect(foundOf(ada).creatures).toEqual([]);
  h.say(ada, "setting UplinkSearchEnemyTames true");
  same(h, ada, { ...place, species: raptor }, 16, true);
  expect(whose()).toContain(WHOSE_ENEMY);
  same(h, ada, { ...place, species: raptor, whose: (1 << WHOSE_OWN) | (1 << WHOSE_ALLY) }, 16, true);
  expect(whose().sort()).toEqual([WHOSE_OWN, WHOSE_ALLY].sort());
  h.world.trust.alliances.remove(7, greens);
  h.world.trust.alliances.remove(7, me.team);
});

test("a creature under a stranger's roof or in a stranger's shield is left out; the tribe's own under a roof is kept", () => {
  const { h, ada, at, me } = searchCamp({ rules: { UplinkSearchCooldown: 0 } });
  const b = house(h.world.structs, 0, at.x + 100, at.z + 100, STRANGERS);
  b.room(0, 0, 2, { s: () => "-" });
  const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
  const under = { x: at.x + 103, y: floor, z: at.z + 103 };
  const hid = creature(h, "dodo", under).e;
  const mine = creature(h, "dodo", { ...under, x: under.x + 0.8 }).e;
  h.world.ents.setTeam(mine, me.team);
  h.host.records.byPid.get(h.world.ents.pid[mine]!)!.team = me.team;
  const open = creature(h, "dodo", { x: at.x + 103, z: at.z + 90 }).e;
  const shielded = creature(h, "dodo", { x: at.x + 115, z: at.z + 90 }).e;
  const shield = fields.heard.m!.fields.raise(strangerShell(at.x + 115, 0, at.z + 90, 4, { owner: STRANGERS, flags: 0 })) as number;
  h.run(500);
  const dodo = h.reg.index.get("core:dodo")!;
  const found = same(h, ada, { x: under.x, z: under.z, species: dodo }).map((x) => h.world.ents.resolve(x));
  expect(found).toContain(mine);
  expect(found).toContain(open);
  expect(found).not.toContain(hid);
  expect(found).not.toContain(shielded);
  fields.heard.m!.fields.remove(shield);
});

test("no person is found: not a survivor, nor one of Cast's people, nor a vehicle", () => {
  const { h, ada, at } = searchCamp();
  const bob = survivor(h, "bob", { at: { x: at.x - 100, z: at.z - 100 } });
  const car = vehicle(h, bob, "compact", { at: { x: at.x - 96, z: at.z - 100 } });
  const civilian = h.host.spawnCreature("core:civilian", at.x - 104, at.z - 100, 1, "wild");
  expect(civilian).toBeGreaterThanOrEqual(0);
  const dodo = creature(h, "dodo", { x: at.x - 100, z: at.z - 104 }).e;
  const found = same(h, ada, { x: at.x - 100, z: at.z - 100 }).map((x) => h.world.ents.resolve(x));
  expect(found[0]).toBe(dodo);
  for (const e of [h.ent(bob), car.e, civilian]) expect(found).not.toContain(e);
});

test("a dish waits after a search, over a restart too; an admin's search does not wait", () => {
  const { h, ada, at, dish } = searchCamp({ save: true });
  herd(h, at.x, at.z, 4);
  expect(ask(h, ada, at)).toBe(RESULT_OK);
  const ready = foundOf(ada).ready;
  expect(ready).toBeGreaterThan(h.world.tick + 50 * 30);
  expect(ask(h, ada, at)).toBe(RESULT_COOLDOWN);
  expect([foundOf(ada).phase, foundOf(ada).ready]).toEqual(["refused", ready]);
  const next = restart(h);
  const back = survivor(next, "ada");
  next.run(300);
  next.client(back)!.strangerSight = true;
  expect(waits(next, dish)).toBe(ready);
  expect(ask(next, back, at)).toBe(RESULT_COOLDOWN);
  admins.add(next.client(back)!.pid);
  expect(ask(next, back, at)).toBe(RESULT_OK);
  admins.clear();
  expect(waits(next, dish)).toBe(ready);
  until(next, () => next.world.tick >= ready, 70);
  expect(ask(next, back, at)).toBe(RESULT_OK);
  next.host.shutdown();
});

test("a second asker waits behind the first, a ninth is refused, and each is told its place", () => {
  const { h, ada, at } = searchCamp({ rules: { UplinkSearchCooldown: 0 } });
  h.host.search.slice = 64;
  // Four more of the Reds, and four Blues through a dish of their own.
  const others = ["bob", "cid", "dot", "eve", "fay", "gus", "hal", "ivy"].map((n, i) => searcher(h, n, i < 4 ? "Reds" : "Blues", { x: at.x + 2 + i, z: at.z }));
  litDish(h, others[4]!, -4);
  expect(send(h, ada, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...at }))).toBe(RESULT_OK);
  expect(send(h, ada, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...at }))).toBe(RESULT_BUSY);
  const codes = others.map((s) => send(h, s, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...at })));
  expect(codes).toEqual([RESULT_OK, RESULT_OK, RESULT_OK, RESULT_OK, RESULT_OK, RESULT_OK, RESULT_OK, RESULT_WAIT]);
  h.run(100);
  expect(others.slice(0, 7).map((s) => [foundOf(s).phase, foundOf(s).place])).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => ["waiting", n]));
  expect(foundOf(others[7]!).phase).toBe("refused");
  expect(until(h, () => foundOf(others[0]!).phase === "scanning", 10)).toBe(true);
  expect(foundOf(others[1]!).place).toBe(1);
  expect(until(h, () => others.slice(0, 7).every((s) => foundOf(s).tick > 0), 60)).toBe(true);
  expect(h.host.search.held).toBe(0);
});

test("a scan is called off when its asker unlinks, leaves the tribe, dies or goes", () => {
  const { h, ada, at } = searchCamp({ rules: { UplinkSearchCooldown: 0 } });
  h.host.search.slice = 64;
  const scan = (s: ClientSession): void => {
    expect(send(h, s, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...at }))).toBe(RESULT_OK);
    expect(h.host.search.held).toBe(1);
  };
  const off = (act: () => void): void => {
    const dropped = h.host.search.stats.dropped;
    act();
    h.run(200);
    expect([h.host.search.held, h.host.search.stats.dropped]).toEqual([0, dropped + 1]);
  };
  h.say(ada, "setting UplinkRange 60");
  scan(ada);
  off(() => put(h, ada, { x: at.x + 100, z: at.z }));
  expect([foundOf(ada).phase, foundOf(ada).code]).toEqual(["refused", RESULT_DENIED]);
  put(h, ada, at);
  const bob = searcher(h, "bob", "Reds", { x: at.x + 2, z: at.z });
  const cid = searcher(h, "cid", "Reds", { x: at.x + 3, z: at.z });
  const dan = survivor(h, "dan", { tribe: "Reds", at: { x: at.x + 4, z: at.z } });
  scan(bob);
  off(() => h.say(bob, "tribe leave"));
  scan(ada);
  off(() => h.say(ada, "suicide"));
  scan(cid);
  off(() => h.ends[h.sessions.indexOf(cid)]!.close());
  // With no helmet and no desk there is no search, and out of signal none either.
  expect(send(h, dan, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...at }))).toBe(RESULT_DENIED);
  h.say(dan, "armor meridian");
  put(h, dan, { x: at.x + 100, z: at.z });
  expect(send(h, dan, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...at }))).toBe(RESULT_FAR);
});

test("the tribe's tames are listed at once, with no scan and no wait", () => {
  const { h, ada, at, me } = searchCamp();
  const [a, b] = [0, 1].map((i) => creature(h, "raptor", { x: at.x + 10 + i * 4, z: at.z }).e);
  for (const e of [a!, b!]) {
    h.world.ents.setTeam(e, me.team);
    h.host.records.byPid.get(h.world.ents.pid[e]!)!.team = me.team;
  }
  h.host.records.byPid.get(h.world.ents.pid[a!]!)!.name = "Bitey";
  creature(h, "raptor", { x: at.x + 12, z: at.z + 4 });
  h.run(11000);
  const scans = h.host.search.stats.scans;
  expect(send(h, ada, CMD_SEARCH, (w) => w.bits(1, 2))).toBe(RESULT_OK);
  h.run(100);
  const tames = foundOf(ada).tames;
  expect(tames.map((t) => [h.world.ents.resolve(t.handle), t.whose, t.state])).toEqual([[a, WHOSE_OWN, TAME_STAYING], [b, WHOSE_OWN, TAME_STAYING]]);
  expect(tames[0]!.name).toBe("Bitey");
  expect(h.host.search.stats.scans).toBe(scans);
  // One a second; a search meanwhile does not wait on it.
  expect(send(h, ada, CMD_SEARCH, (w) => w.bits(1, 2))).toBe(RESULT_BUSY);
  expect(ask(h, ada, at)).toBe(RESULT_OK);
  // An ally's tames are listed while the server shares uplinks with allies.
  const greens = STRANGERS + 2;
  const theirs = creature(h, "dodo", { x: at.x + 20, z: at.z }).e;
  h.world.ents.setTeam(theirs, greens);
  h.host.records.byPid.get(h.world.ents.pid[theirs]!)!.team = greens;
  h.world.trust.alliances.add(9, me.team);
  h.world.trust.alliances.add(9, greens);
  h.run(11000);
  expect(tameList(ada)).toBeGreaterThan(0);
  h.run(100);
  expect(foundOf(ada).tames.map((t) => h.world.ents.resolve(t.handle))).toEqual([a, b]);
  h.say(ada, "setting UplinkShareWithAllies true");
  h.run(1000);
  expect(tameList(ada)).toBeGreaterThan(0);
  h.run(100);
  expect(foundOf(ada).tames.map((t) => [h.world.ents.resolve(t.handle), t.whose])).toEqual([[a, WHOSE_OWN], [b, WHOSE_OWN], [theirs, WHOSE_ALLY]]);
});

test("a found creature far off is spotted for the tribe; one never found, or hidden since, is not", () => {
  const { h, ada, at, me } = searchCamp();
  const far = creature(h, "trike", { x: at.x + 100, z: at.z + 100 }).e;
  const other = creature(h, "trike", { x: at.x - 100, z: at.z - 100 }).e;
  const trike = h.reg.index.get("core:trike")!;
  h.say(ada, "setting UplinkSearchResults 1");
  const found = same(h, ada, { x: at.x + 100, z: at.z + 100, species: trike }, 1);
  expect(found.map((x) => h.world.ents.resolve(x))).toEqual([far]);
  expect(send(h, ada, CMD_SEARCH, (w) => (w.bits(SEARCH_SPOT, 2), w.u32(h.world.ents.handleOf(other))))).toBe(RESULT_INVALID);
  const code = send(h, ada, CMD_SEARCH, (w) => (w.bits(SEARCH_SPOT, 2), w.u32(found[0]!)));
  expect(code).toBe(RESULT_OK);
  expect(h.host.tactical.spotted(me.team)).toContain(far);
  expect(spotFound(ada, found[0]!)).toBeGreaterThan(0);
  // A roof built over it takes the mark off within a second.
  const b = house(h.world.structs, 0, h.world.ents.x[far]! - 3, h.world.ents.z[far]! - 3, STRANGERS);
  b.room(0, 0, 2, { s: () => "-" });
  h.run(1500);
  expect(h.host.tactical.spotted(me.team)).not.toContain(far);
  expect(search(ada, { ...ANY })).toBeGreaterThan(0);
});

artTest("a survivor at a desk in signal searches with no helmet, and not once she stands up", () => {
  extendModules([uplink]);
  const made = seated(["ada"], { modules: [uplink] });
  const { h, sessions: [ada], at } = made;
  h.say(ada!, "tribe create Desk");
  const dish = setOnGround(made, ada!, "piece_uplink", at.x - 4, at.z).ref;
  h.host.items.mint(h.host.fixtures.ensure(dish), h.reg.index.get("core:element")!, 2);
  expect(send(h, ada!, CMD_STRUCT, (w) => (w.u32(dish), w.u8(STRUCT_LIGHT)))).toBe(RESULT_OK);
  h.run(300);
  creature(h, "dodo", { x: at.x + 6, z: at.z - 6 });
  const ref = deskAt(made, ada!, at.x, at.z + 6);
  expect(send(h, ada!, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...at }))).toBe(RESULT_DENIED);
  expect(useDesk(h, ada!, ref)).toBe(RESULT_OK);
  expect(untilPlays(h, h.ent(ada!), IDLE)).toBe(true);
  expect(ask(h, ada!, at)).toBe(RESULT_OK);
  expect(foundOf(ada!).creatures.length).toBeGreaterThan(0);
  h.pilots[0]!.moveZ = 127;
  h.run(300);
  h.pilots[0]!.moveZ = 0;
  h.run(4000);
  expect(h.host.rest.seatedAt(h.client(ada!)!)).toBe(-1);
  expect(send(h, ada!, CMD_SEARCH, (w) => writeFind(w, { ...ANY, ...at }))).toBe(RESULT_DENIED);
  h.host.shutdown();
});

test("a tame list of many pages is taken whole once its last page comes", () => {
  const s = {} as ClientSession;
  const page = (n: number, last: boolean, from: number): void => {
    const w = new BitWriter(4096);
    writeTamesHead(w, 77, n, last, 2);
    for (const k of [from, from + 1]) {
      writeRow(w, k, 3, 10, false, WHOSE_OWN, k, 0);
      writeTameTail(w, TAME_STAYING, `t${k}`);
    }
    expect(ownKinds.read(OWN_FOUND, s, new BitReader(w.bytes()))).toBe(true);
  };
  page(0, false, 1);
  expect(foundOf(s).tames).toEqual([]);
  page(1, true, 3);
  expect(foundOf(s).tames.map((t) => [t.handle, t.name])).toEqual([[1, "t1"], [2, "t2"], [3, "t3"], [4, "t4"]]);
  expect(foundOf(s).tamesTick).toBe(77);
});
