import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { Homestead, validSite, type HomeSite } from "../../server/ee/homestead.ts";
import { homeLayout } from "../../shared/autopilot/base.ts";
import { RESULT_DAMAGED, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OK, RESULT_SHORT } from "../../shared/net/protocol.ts";
import { pieceBook } from "../../shared/world/plan.ts";
import { Found } from "../../shared/world/structures.ts";
import { WOOD_CHUNK, WOOD_SPAWN, wood } from "../fixtures/gather.ts";
import { listener } from "../fixtures/module.ts";
import { house, raise } from "../fixtures/plans.ts";
import { camp, id, put, survivor, until } from "../kit/kit.ts";

test("a starter spends one thatch floor and one box before the wooden room", () => {
  const { h, ada, me, at } = camp({ level: 4 });
  const c = h.client(ada)!, { items, fixtures } = h.host;
  const builder = new Homestead(h.host);
  const site: HomeSite = { starter: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  const floor = id("piece_foundation_thatch"), box = id("piece_storage_box");
  expect([...builder.bill(c, site)]).toEqual([[floor, 1], [box, 1]]);
  expect(builder.ready(c, site)).toBe(false);
  me.engrams.push(id("engram-piece_foundation_thatch"), id("engram-piece_storage_box"));
  expect(builder.ready(c, site)).toBe(true);
  expect(items.mint(me, floor, 1)).toBe(1);
  expect(builder.next(c, site)).toMatchObject({ kind: "wait" });
  expect(site.parts).toHaveLength(1);
  expect(fixtures.find(h.host.build.last)?.pid).toBe(site.parts![0]);
  expect([...builder.bill(c, site)]).toEqual([[box, 1]]);
  expect(items.mint(me, box, 1)).toBe(1);
  expect(builder.next(c, site)).toMatchObject({ kind: "box" });
  expect(site.starter).toBeUndefined();
  expect(site.finished).toBeUndefined();
  expect(site.boxes).toHaveLength(1);
  expect(site.corner).toBe(true);
  expect(validSite(site)).toBe(true);
  expect(validSite({ ...site, parts: [0] })).toBe(false);
  expect(validSite({ ...site, finished: "hide" })).toBe(false);
  expect(builder.bill(c, site).get(id("piece_foundation_wood"))).toBe(4);
  expect(builder.ready(c, site)).toBe(false);
  expect(items.audit()).toEqual([]);
});

test("a starter borrows a clear tribe floor without claiming it for upgrades", () => {
  const { h, ada, at, me } = camp({});
  const builder = new Homestead(h.host), c = h.client(ada)!;
  const site: HomeSite = { starter: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  const old = raise(h, house(h.reg, 2, 2, 1).slice(0, 1), me.team, at.x, at.z + 4);
  const box = id("piece_storage_box");
  expect([...builder.bill(c, site)]).toEqual([[box, 1]]);
  expect(h.host.items.mint(me, box, 1)).toBe(1);
  expect(builder.next(c, site)).toMatchObject({ kind: "box" });
  expect(site.starter).toBeUndefined();
  expect(site.fr).toBeUndefined();
  expect(site.parts).toBeUndefined();
  expect(site.boxes).toHaveLength(1);
  expect(h.host.fixtures.find(old.refs[0]!)).toBeNull();
  expect(h.host.records.byPid.get(site.boxes[0]!)).toMatchObject({ x: at.x, z: at.z + 4 });
  expect(h.host.items.audit()).toEqual([]);
});

test("an upgrade pays for the same shape and obeys reach, ownership and damage", () => {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 } });
  const bob = survivor(h, "bob", { at: { x: at.x + 2, z: at.z } });
  const { build, fixtures, items } = h.host, { structs } = h.world, c = h.client(ada)!;
  const old = raise(h, house(h.reg, 2, 2, 1).slice(0, 1), me.team, at.x, at.z + 4);
  const ref = old.refs[0]!, pid = fixtures.ensure(ref).pid;
  const stone = id("foundation_stone"), item = id("piece_foundation_stone");
  expect(build.upgrade(c, pid, stone)).toBe(RESULT_SHORT);
  expect(items.mint(me, item, 1)).toBe(1);
  expect(build.upgrade(h.client(bob)!, pid, stone)).toBe(RESULT_NOT_YOURS);
  expect(build.upgrade(c, pid, id("wall_stone"))).toBe(RESULT_INVALID);
  put(h, ada, { x: at.x - 40, z: at.z });
  expect(build.upgrade(c, pid, stone)).toBe(RESULT_FAR);
  put(h, ada, at);
  const hp = h.reg.maxHp[id("foundation_wood")]!;
  structs.mend(ref, hp - 1);
  expect(build.upgrade(c, pid, stone)).toBe(RESULT_DAMAGED);
  structs.mend(ref, hp);
  let veto = "No building here";
  build.keepClear.on(() => veto);
  expect(build.upgrade(c, pid, stone)).toBe(RESULT_DENIED);
  veto = "";
  expect(items.inv(me).total(item)).toBe(1);
  expect(build.upgrade(c, pid, stone)).toBe(RESULT_OK);
  expect(items.inv(me).total(item)).toBe(0);
  expect(fixtures.find(ref)).toMatchObject({ pid, kind: stone });
  expect(build.upgrade(c, pid, id("foundation_wood"))).toBe(RESULT_INVALID);
  expect(structs.chunks[ref >>> 16]!.hp[ref & 65535]).toBe(h.reg.maxHp[stone]);
  h.run(500);
  for (const s of [ada, bob]) {
    expect(s.world!.structs.chunks[ref >>> 16]!.kind[ref & 65535]).toBe(stone);
    expect(s.world!.structs.frameAt(ref)).toBe(old.fr);
  }
  expect(items.audit()).toEqual([]);
});

test("a tribemate's replacement in the same cell stays theirs", () => {
  const { h, ada, at, me } = camp({});
  const builder = new Homestead(h.host), c = h.client(ada)!;
  const { items, fixtures, build } = h.host, { structs } = h.world;
  const site: HomeSite = { tier: "wood", x: at.x, z: at.z, boxes: [] };
  items.mint(me, id("piece_foundation_wood"), 2);
  expect(builder.next(c, site).kind).toBe("wait");
  const old = build.last, key = { fr: 0, k0: 0, k1: 0 };
  structs.keyAt(old, key);
  expect(builder.next(c, site).kind).toBe("wait");
  expect(structs.remove(old)).toBe(true);
  const kind = id("foundation_wood");
  const ref = structs.place(kind, key.fr, key.k0, key.k1, me.team, h.reg.maxHp[kind]!);
  expect(ref).toBe(old);
  expect(site.parts).not.toContain(fixtures.ensure(ref).pid);
  site.tier = "stone";
  items.mint(me, id("piece_foundation_stone"), 1);
  expect(builder.next(c, site).kind).toBe("blocked");
  expect(items.inv(me).total(id("piece_foundation_stone"))).toBe(1);
  expect(structs.chunks[ref >>> 16]!.kind[ref & 65535]).toBe(kind);
  expect(items.audit()).toEqual([]);
});

test("a stone house pays for the shell before its first indoor box", () => {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, { items } = h.host, { structs } = h.world;
  const builder = new Homestead(h.host);
  let site: HomeSite = { tier: "stone", x: at.x, z: at.z, boxes: [] };
  const step = builder.next(c, site);
  expect(step).toMatchObject({ kind: "need", item: id("piece_foundation_stone"), amount: 4 });
  if (step.kind !== "need") throw new Error(step.words);
  expect(step.bill).toHaveLength(5);
  for (const { item, count } of step.bill) expect(items.mint(me, item, count)).toBe(count);
  for (let i = 0; i < 32 && !site.boxes.length; i++) {
    const next = builder.next(c, site);
    if (next.kind !== "wait" && next.kind !== "box") throw new Error(next.words);
    h.run(100);
    site = JSON.parse(JSON.stringify(site));
    expect(validSite(site)).toBe(true);
  }
  expect(site.boxes).toHaveLength(1);
  for (const { item } of step.bill) expect(items.inv(me).total(item)).toBe(0);
  const rows = new Found(), forms: string[] = [], book = pieceBook(h.reg);
  const n = structs.rowsOf(site.fr!, rows);
  for (let i = 0; i < n; i++) {
    const ref = rows.refs[i]!, kind = structs.chunks[ref >>> 16]!.kind[ref & 65535]!;
    if (kind === id("storage_box")) continue;
    expect(book.tier[kind]).toBe(2);
    forms.push(book.name[kind]!);
  }
  expect(forms.filter(form => form === "foundation")).toHaveLength(4);
  expect(forms.filter(form => form === "ceiling")).toHaveLength(4);
  expect(forms.filter(form => form === "door")).toHaveLength(2);
  expect(items.audit()).toEqual([]);
});

test("a matching house gets another box without taking over a neighbour's home", () => {
  const { h, me, at, ada } = camp({ host: { startingCreatures: 0 } });
  const builder = new Homestead(h.host), c = h.client(ada)!;
  const pieces = house(h.reg, 2, 2, 1);
  const own = raise(h, pieces, me.team, at.x, at.z + 4);
  const site: HomeSite = { tier: "wood", x: at.x, z: at.z + 4, boxes: [] };
  expect(builder.ready(c, site)).toBe(false);
  me.engrams.push(id("engram-piece_storage_box"));
  expect(builder.ready(c, site)).toBe(true);
  expect(builder.next(c, site)).toMatchObject({ kind: "need", item: id("piece_storage_box") });
  expect(site.fr).toBe(own.fr);
  const other = raise(h, pieces, me.team + 10, at.x + 64, at.z);
  const foreign = { ...site, fr: other.fr };
  h.host.items.mint(me, id("piece_storage_box"), 1);
  expect(builder.next(c, foreign).kind).toBe("blocked");
  expect(builder.next(c, site)).toMatchObject({ kind: "box" });
  expect(h.host.items.audit()).toEqual([]);
});

test("automatic building needs the whole bill from stock or learned recipes", () => {
  const { h, ada, at, me } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, { items, fixtures } = h.host;
  const builder = new Homestead(h.host), kind = id("storage_box");
  const ref = h.world.structs.add(kind, at.x + 2, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 500);
  const box = fixtures.ensure(ref);
  const site: HomeSite = { tier: "wood", x: at.x, z: at.z, boxes: [box.pid] };
  expect(builder.ready(c, site)).toBe(false);
  items.mint(box, id("piece_wall_wood"), 7);
  items.mint(box, id("piece_door_wood"), 2);
  items.mint(me, id("piece_foundation_wood"), 4);
  items.mint(me, id("piece_ceiling_wood"), 4);
  me.engrams.push(id("engram-piece_storage_box"));
  expect(builder.ready(c, site)).toBe(false);
  items.mint(me, id("piece_wall_wood"), 1);
  expect(builder.ready(c, site)).toBe(true);
  expect(builder.ready(c, { ...site, boxes: [] })).toBe(false);
  expect(builder.ready(c, { ...site, tier: "stone" })).toBe(false);
  me.engrams.push(...["wall", "foundation", "door", "ceiling"].map(form => id(`engram-piece_${form}_stone`)));
  expect(builder.ready(c, { ...site, tier: "stone" })).toBe(true);
  expect(items.audit()).toEqual([]);
});

test("a pin on a tribe floor makes room for one box in a hand-built base", () => {
  const { h, ada, me, at } = camp({ items: { piece_storage_box: 1 } });
  const c = h.client(ada)!, { pins, items } = h.host;
  const plot = house(h.reg, 2, 2, 1).slice(0, 4);
  const x = at.x, z = at.z + 5;
  raise(h, plot, me.team, x, z);
  raise(h, plot, me.team + 3, x + 70, z);
  pins.place(me.team, me.pid, x, z, 0, false, "Store");
  pins.place(me.team, me.pid, x + 70, z, 0, false, "Outside");
  expect(h.say(ada, "ee add storage at Outside")[0]).toContain("tribe");
  expect(h.say(ada, "ee add storage at Store")[0]).toContain("Starting");
  h.run(2500);
  const st = h.host.ee.state(c)!;
  expect(st.note).toContain("Storage ready");
  expect(st.queue).toEqual([]);
  expect(h.host.records.byPid.get(st.home)).toMatchObject({ x, z, team: me.team });
  expect(items.inv(me).total(id("piece_storage_box"))).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("a forge spends one paid item after reach, ownership and veto checks", () => {
  const module = listener("forgecheck", ["build.place"]);
  module.heard.each = e => e.refuse("No hot work");
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0, modules: [module.def] } });
  const builder = new Homestead(h.host), c = h.client(ada)!, { build, items, fixtures } = h.host;
  const { fr } = raise(h, house(h.reg, 2, 2, 1), me.team, at.x, at.z + 6, 16384);
  const site: HomeSite = { tier: "wood", fr, x: at.x, z: at.z, boxes: [] };
  const item = id("piece_forge"), kind = id("forge");
  expect(builder.station(c, site, kind)).toMatchObject({ kind: "need", item, amount: 1, bill: [{ item, count: 1 }] });
  expect(items.mint(me, item, 1)).toBe(1);
  expect(builder.station(c, site, id("storage_box")).kind).toBe("blocked");
  const other = survivor(h, "bob", { at: { x: at.x - 4, z: at.z } });
  expect(builder.station(h.client(other)!, site, kind).kind).toBe("blocked");
  put(h, ada, { x: at.x - 40, z: at.z });
  expect(builder.station(c, site, kind).kind).toBe("go");
  put(h, ada, at);
  expect(builder.station(c, site, kind).kind).toBe("blocked");
  expect(module.heard.lines).toHaveLength(1);
  expect(items.inv(me).total(item)).toBe(1);
  module.heard.each = null;
  expect(builder.station(c, site, kind).kind).toBe("wait");
  expect(items.inv(me).total(item)).toBe(0);
  expect(fixtures.find(build.last)).toMatchObject({ kind, team: me.team });
  expect(h.world.structs.deck.at(build.last)?.fr).toBe(fr);
  const forge = fixtures.find(build.last)!;
  expect(builder.approach(c, site, forge)).toBeDefined();
  expect(builder.approach(h.client(other)!, site, forge)).toBeUndefined();
  expect(builder.approach(c, { ...site, fr: fr + 1 }, forge)).toBeUndefined();
  expect(site.boxes).toEqual([]);
  expect(items.audit()).toEqual([]);
});

test("a new metal plot leaves room for the shell after setting up a smithy", () => {
  const { h, ada, at, me } = camp({ items: { piece_smithy: 1 } });
  const builder = new Homestead(h.host), c = h.client(ada)!, { build, items, fixtures } = h.host;
  const site: HomeSite = { tier: "metal", x: at.x, z: at.z, boxes: [] };
  const before = builder.bill(c, site);
  const stand = builder.station(c, site, id("smithy"));
  // The walker stops within a metre of a goal, so a step clear has to be longer than that.
  expect(stand).toMatchObject({ kind: "go", reach: 1 });
  expect(Math.hypot((stand as { x: number }).x - at.x, (stand as { z: number }).z - at.z)).toBeGreaterThan(1);
  put(h, ada, stand as { x: number; z: number });
  expect(builder.station(c, site, id("smithy")).kind).toBe("wait");
  expect(fixtures.find(build.last)).toMatchObject({ kind: id("smithy"), team: me.team });
  expect(h.world.structs.deck.at(build.last)).toBeUndefined();
  expect(items.inv(me).total(id("piece_smithy"))).toBe(0);
  expect(site.fr).toBeUndefined();
  expect(builder.bill(c, site)).toEqual(before);
  expect(builder.next(c, site)).toMatchObject({ kind: "need", item: id("piece_foundation_metal"), amount: 4 });
  expect(items.audit()).toEqual([]);
});

test("the first room reuses its starter box and prices the missing shell", () => {
  const { h, ada, at, me } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, home = new Homestead(h.host), { items } = h.host;
  const site: HomeSite = { progressive: true, starter: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  expect(home.status(c, site)).toEqual({ ready: false, missing: 2 });
  expect(site.fr).toBeUndefined();
  for (const [piece, count] of home.bill(c, site)) items.mint(me, piece, count);
  expect(home.next(c, site).kind).toBe("wait");
  expect(home.next(c, site).kind).toBe("box");
  expect(site.finished).toBeUndefined();
  expect(site.boxes).toHaveLength(1);
  const bill = home.bill(c, site);
  expect(bill.get(id("piece_foundation_wood"))).toBe(9);
  expect(bill.get(id("piece_ceiling_wood"))).toBe(9);
  expect(bill.get(id("piece_wall_wood"))).toBe(12);
  expect(bill.get(id("piece_door_wood"))).toBe(2);
  expect(bill.get(id("piece_campfire"))).toBe(1);
  expect(bill.has(id("piece_storage_box"))).toBe(false);
  expect(home.status(c, site)).toEqual({ ready: false, missing: 33 });
  expect(validSite(site)).toBe(true);
  expect(validSite({ ...site, project: "vault" })).toBe(false);
  expect(validSite({ ...site, project: "outpost" })).toBe(false);
  expect(validSite({ ...site, outpost: true })).toBe(false);
  expect(home.status(c, { ...site, project: "outpost" }).blocked).toContain("stone house");
  expect(home.hasVaultSpace(c, site)).toBe(false);
  expect(home.extraVault(c, site)).toBeUndefined();
  expect(validSite({ ...site, progressive: 2 })).toBe(false);
  expect(validSite({ ...site, vault: -1 })).toBe(false);
  const bob = survivor(h, "bob", { at: { x: at.x + 3, z: at.z } });
  expect(home.status(h.client(bob)!, site).blocked).toContain("ours");
  expect(items.audit()).toEqual([]);
});

test("the stone staircase has an opening, a landing and no upstairs exit", () => {
  const plan = homeLayout("stone");
  const stairs = plan.find(p => p.form === "stairs")!;
  expect(stairs.up).toBe("n");
  const [x, z] = stairs.cell;
  const spans = plan.filter(p => p.form === "ceiling" && !p.level && p.cell[0] === x);
  expect(spans.some(p => p.cell[1] === z)).toBe(false);
  expect(spans.some(p => p.cell[1] === z - 1)).toBe(true);
  expect(plan.some(p => p.level && (p.form === "door" || p.form === "doorframe"))).toBe(false);
});

test("a tree regrowing on the next floor delays the upgrade until cleared", () => {
  const map = wood([{ kind: "core:tree", x: 160, z: 164 }, { kind: "core:tree", x: 175, z: 157 }]);
  const { h, ada, at, me } = camp({ place: { map, at: () => WOOD_SPAWN }, items: { hatchet: 1 } });
  const c = h.client(ada)!, home = new Homestead(h.host), { items, jobs } = h.host, field = h.world.nodeField!;
  field.set(WOOD_CHUNK, 0, false, true);
  const site: HomeSite = { progressive: true, starter: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  for (const [piece, count] of home.bill(c, site)) items.mint(me, piece, count);
  expect(home.next(c, site).kind).toBe("wait");
  expect(home.next(c, site).kind).toBe("box");
  items.mint(me, id("piece_foundation_wood"), 2);
  expect(home.next(c, site).kind).toBe("wait");
  field.set(WOOD_CHUNK, 0, true);
  const node = WOOD_CHUNK * 256;
  expect(home.next(c, site)).toMatchObject({ kind: "gather", material: "wood", node });
  expect(items.inv(me).total(id("piece_foundation_wood"))).toBe(1);
  field.set(WOOD_CHUNK, 0, false);
  expect(jobs.begin(c, jobs.kind("wood")!, at.x, at.z, { bag: true, amount: 1, node })).toBe("");
  expect(jobs.of(c)).toBeNull();
  expect(field.standing(WOOD_CHUNK, 1)).toBe(id("tree"));
  expect(home.next(c, site).kind).toBe("wait");
  expect(items.inv(me).total(id("piece_foundation_wood"))).toBe(0);
});

test("A rock at the edge of a new floor leaves a walkable centre", () => {
  const map = wood([{ kind: "core:rock", x: 162.25, z: 164, variant: 0 }]);
  const { h, ada, at, me } = camp({ place: { map, at: () => WOOD_SPAWN } });
  try {
    const c = h.client(ada)!, home = new Homestead(h.host), field = h.world.nodeField!;
    field.set(WOOD_CHUNK, 0, false, true);
    const site: HomeSite = { progressive: true, starter: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
    for (const [piece, count] of home.bill(c, site)) h.host.items.mint(me, piece, count);
    expect(home.next(c, site).kind).toBe("wait");
    expect(home.next(c, site).kind).toBe("box");
    h.host.items.mint(me, id("piece_foundation_wood"), 2);
    expect(home.next(c, site).kind).toBe("wait");
    const row = field.store.chunks[WOOD_CHUNK]!;
    const edge = (standing: boolean) => {
      field.set(WOOD_CHUNK, 0, standing);
      field.store.put(WOOD_CHUNK, 0, row.kind[0]!, row.x[0]!, at.y + .6, row.z[0]!, row.yaw[0]!, 0, row.hp[0]!, 1);
    };
    edge(true);
    expect(home.next(c, site)).toMatchObject({ kind: "gather", material: "stone", node: WOOD_CHUNK * 256 });
    edge(false);
    expect(home.next(c, site).kind).toBe("wait");
  } finally {
    h.host.shutdown();
  }
});

test("the starter chooses a box it can make before taking another load", () => {
  const { h, ada, at, me } = camp({
    host: { startingCreatures: 0 }, level: 16,
    items: { stone: 180, wood: 49, thatch: 350, fiber: 100 },
    rules: { HarvestAmountMultiplier: 50, ItemStackSizeMultiplier: 10 },
  });
  const c = h.client(ada)!, home = new Homestead(h.host), { items } = h.host;
  const site: HomeSite = { progressive: true, starter: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  const st = me.own(EE);
  st.engram = "auto";
  const large = id("piece_storage_large"), small = id("piece_storage_box");
  expect(items.inv(me).weight(items.table)).toBeGreaterThan(me.carryWeight![1]);
  expect(home.bill(c, site).get(small)).toBe(1);
  items.mint(me, id("wood"), 1);
  expect(home.bill(c, site).get(large)).toBe(1);
  st.engram = "never";
  expect(home.bill(c, site).get(small)).toBe(1);
  me.engrams.push(id("engram-piece_storage_large"));
  expect(home.bill(c, site).get(large)).toBe(1);
  items.mint(me, id("piece_foundation_thatch"), 1);
  expect(home.next(c, site).kind).toBe("wait");
  expect(home.next(c, site)).toMatchObject({ kind: "need", item: large });
  items.mint(me, large, 1);
  expect(home.next(c, site).kind).toBe("box");
  expect(home.hasShelf(c, site)).toBe(false);
  expect(home.extra(c, site)).toBeUndefined();
  expect(home.bill(c, site).has(small)).toBe(false);
  expect(home.bill(c, site).has(large)).toBe(false);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("extra storage respects the owner and the one-box limit on a floor", () => {
  const { h, ada, at, me } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, home = new Homestead(h.host), { items, build } = h.host;
  const bob = survivor(h, "bob", { at: { x: at.x - 3, z: at.z } });
  const floor = raise(h, house(h.reg, 2, 2, 1).slice(0, 1), me.team, at.x, at.z + 4);
  const site: HomeSite = { progressive: true, fr: floor.fr, tier: "wood", x: at.x, z: at.z, boxes: [] };
  expect(home.hasShelf(c, site)).toBe(true);
  expect(home.hasShelf(h.client(bob)!, site)).toBe(false);
  let blocked = true;
  build.keepClear.on(() => blocked ? "Reserved" : "");
  expect(home.hasShelf(c, site)).toBe(false);
  blocked = false;
  items.mint(me, id("piece_storage_box"), 1);
  expect(home.storage(c, { x: at.x, z: at.z + 5 }).kind).toBe("box");
  expect(home.hasShelf(c, site)).toBe(false);
  expect(home.extra(c, site)).toBeUndefined();
  expect(site.boxes).toEqual([]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a low level builder shelters the starter box with thatch and upgrades the same frame to wood", () => {
  const { h, ada, me, at } = camp({ level: 4, host: { startingCreatures: 0 } });
  const c = h.client(ada)!, home = new Homestead(h.host), { items, records, progression } = h.host;
  let site: HomeSite = { progressive: true, starter: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  for (const [piece, n] of home.bill(c, site)) items.mint(me, piece, n);
  expect(home.next(c, site).kind).toBe("wait");
  expect(home.next(c, site).kind).toBe("box");
  const frame = site.fr, first = records.byPid.get(site.boxes[0]!)!;
  items.mint(first, id("fiber"), 37);
  const floor = id("piece_foundation_wood");
  // Supplied pieces and the player's learning policy take precedence.
  items.mint(first, floor, 1);
  expect(home.bill(c, site).get(floor)).toBe(9);
  const slot = first.inv!.item.indexOf(floor);
  items.burn(first, slot, 1);
  me.own(EE).engram = "never";
  expect(home.bill(c, site).get(floor)).toBe(9);
  me.own(EE).engram = "auto";
  const shell = home.bill(c, site);
  expect(home.status(c, site)).toEqual({ ready: false, missing: 13, stage: "Thatch 2×2 cover" });
  expect([...shell]).toEqual([
    [id("piece_foundation_thatch"), 3], [id("piece_wall_thatch"), 4],
    [id("piece_door_thatch"), 1], [id("piece_ceiling_thatch"), 4], [id("piece_campfire"), 1],
  ]);
  const finish = (bill: Map<number, number>) => {
    const { led } = h.host;
    for (let i = 0; i < 110; i++) {
      const step = home.next(c, site);
      if (step.kind === "box" || step.kind === "need" && !bill.get(step.item)) {
        expect([...bill.values()].every(n => n === 0)).toBe(true);
        return;
      }
      if (step.kind === "go") {
        expect(led.take(c)).toBe("");
        expect(led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true })).toBe("");
        expect(until(h, () => !led.has(c), 60)).toBe(true);
      } else if (step.kind === "need") {
        expect(items.mint(me, step.item, 1)).toBe(1);
        bill.set(step.item, bill.get(step.item)! - 1);
      } else if (step.kind !== "wait") throw new Error(step.words);
      h.run(100);
      site = JSON.parse(JSON.stringify(site));
    }
    throw new Error("The house never finished");
  };
  finish(shell);
  expect(site.parts).toHaveLength(13);
  expect(site.campfire).toBeDefined();
  const remainder = home.bill(c, site);
  expect(home.status(c, site)).toEqual({ ready: false, missing: 19, stage: "Thatch 3×3" });
  expect(remainder.get(id("piece_foundation_thatch"))).toBe(5);
  expect(remainder.has(id("piece_campfire"))).toBe(false);
  finish(remainder);
  expect(site.parts).toHaveLength(32);
  expect(site.finished).toBeUndefined();
  expect(site.campfire).toBeDefined();
  expect(home.status(c, site).ready).toBe(false);
  const parts = [...site.parts!], fire = site.campfire;
  me.xp = progression.xpFor(me, 13);
  const woodBill = home.bill(c, site);
  expect(woodBill.get(floor)).toBe(9);
  expect(woodBill.has(id("piece_campfire"))).toBe(false);
  finish(woodBill);
  expect(site).toMatchObject({ fr: frame, parts, campfire: fire, boxes: [first.pid], finished: "wood" });
  expect(home.status(c, site)).toEqual({ ready: true, missing: 0 });
  expect(items.inv(first).total(id("fiber"))).toBe(37);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("the boosted builder goes straight from the starter box to wood", () => {
  const { h, ada, me, at } = camp({ level: 4, host: { startingCreatures: 0 }, rules: { XPMultiplier: 50, EarlyBuildingXPMultiplier: .25 } });
  const c = h.client(ada)!, home = new Homestead(h.host);
  const site: HomeSite = { progressive: true, starter: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  for (const [piece, n] of home.bill(c, site)) h.host.items.mint(me, piece, n);
  expect(home.next(c, site).kind).toBe("wait");
  expect(home.next(c, site).kind).toBe("box");
  expect(home.bill(c, site).get(id("piece_foundation_wood"))).toBe(9);
  expect(home.status(c, site).stage).toBeUndefined();
  h.host.shutdown();
});

test("an early storage shortage can pay for a second thatch floor", () => {
  const { h, ada, at, me } = camp({ host: { startingCreatures: 0 }, level: 4 });
  const c = h.client(ada)!, home = new Homestead(h.host), { items, build, records } = h.host;
  const site: HomeSite = { progressive: true, starter: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  const floor = id("piece_foundation_thatch"), box = id("piece_storage_box");
  items.mint(me, floor, 1);
  items.mint(me, box, 1);
  expect(home.next(c, site).kind).toBe("wait");
  expect(home.next(c, site).kind).toBe("box");
  const first = records.byPid.get(site.boxes[0]!)!;
  expect(items.mint(first, id("wood"), 1500)).toBe(1500);
  expect(home.hasShelf(c, site)).toBe(false);
  expect(home.extra(c, site)).toBeUndefined();
  let veto = "Reserved";
  build.keepClear.on(() => veto);
  expect(home.hasShelf(c, site, true)).toBe(false);
  expect(home.extra(c, site, "auto", true)).toBeUndefined();
  veto = "";
  const bob = survivor(h, "bob", { at: { x: at.x - 3, z: at.z } });
  expect(home.hasShelf(h.client(bob)!, site, true)).toBe(false);
  expect(home.hasShelf(c, site, true)).toBe(true);
  expect(home.extra(c, site, "auto", true)).toMatchObject({
    kind: "need", item: floor, bill: [{ item: floor, count: 1 }, { item: box, count: 1 }],
  });
  expect(site.parts).toHaveLength(1);
  items.mint(me, floor, 1);
  expect(home.extra(c, site, "auto", true)).toMatchObject({ kind: "wait" });
  expect(items.inv(me).total(floor)).toBe(0);
  expect(site.parts).toHaveLength(2);
  expect(home.hasShelf(c, site)).toBe(true);
  expect(home.extra(c, site, "auto", true)).toMatchObject({ kind: "need", item: box });
  items.mint(me, box, 1);
  expect(home.extra(c, site, "auto", true)?.kind).toBe("box");
  expect(site.boxes).toHaveLength(2);
  expect(items.inv(first).total(id("wood"))).toBe(1500);
  expect(home.hasShelf(c, site)).toBe(false);
  // The two storage floors already count towards the thatch shelter. Wood later upgrades both.
  expect(home.bill(c, site).get(floor)).toBe(2);
  me.xp = h.host.progression.xpFor(me, 11);
  expect(home.bill(c, site).get(id("piece_foundation_wood"))).toBe(9);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a raised floor clears a curb and saves an entrance with a slope", () => {
  const { h, ada, at, me } = camp({ level: 4 });
  const home = new Homestead(h.host), c = h.client(ada)!;
  const site: HomeSite = { starter: true, progressive: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  const curb = id("ceiling_wood"), top = at.y + .2;
  h.world.structs.add(curb, at.x, top - h.reg.halfY[curb]!, at.z + 4, 0, 0, 1000);
  h.host.items.mint(me, id("piece_foundation_thatch"), 1);
  h.host.items.mint(me, id("piece_storage_box"), 1);
  expect(home.next(c, site)).toMatchObject({ kind: "wait" });
  expect(site.porch).toBe(true);
  expect(validSite(site)).toBe(true);
  const saved = JSON.parse(JSON.stringify(site));
  expect(home.next(c, saved)).toMatchObject({ kind: "box" });
  expect(home.bill(c, saved).get(id("piece_roof_thatch"))).toBe(1);
  expect(h.host.records.byPid.get(saved.boxes[0])!.y).toBeGreaterThan(top);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A floor a little over the ground gets a ramp at its door, by the file's number", () => {
  const ramped = (over: number) => {
    const { h, ada, at, me } = camp({ level: 4 });
    h.host.tune.read(`RampOverMetres=${over}\n`);
    const home = new Homestead(h.host), c = h.client(ada)!;
    const site: HomeSite = { starter: true, progressive: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
    // A curb a hand high lifts the floor a little.
    const curb = id("ceiling_wood");
    h.world.structs.add(curb, at.x, at.y + .1 - h.reg.halfY[curb]!, at.z + 4, 0, 0, 1000);
    h.host.items.mint(me, id("piece_foundation_thatch"), 1);
    expect(home.next(c, site)).toMatchObject({ kind: "wait" });
    h.host.shutdown();
    return !!site.porch;
  };
  expect([ramped(.25), ramped(.5)]).toEqual([true, false]);
});

test("one legal floor is enough for storage when a house will not fit", () => {
  const { h, ada, at, me } = camp({ level: 4 });
  const home = new Homestead(h.host), c = h.client(ada)!;
  const site: HomeSite = { starter: true, progressive: true, tier: "wood", x: at.x, z: at.z, boxes: [] };
  let cramped = true;
  h.host.build.keepClear.on((x, z) => cramped && Math.hypot(x - at.x, z - at.z - 4) > 1.5 ? "Reserved" : "");
  h.host.items.mint(me, id("piece_foundation_thatch"), 1);
  h.host.items.mint(me, id("piece_storage_box"), 1);
  expect(home.next(c, site)).toMatchObject({ kind: "wait" });
  expect(site.standalone).toBe(true);
  expect(validSite(site)).toBe(true);
  expect(home.next(c, site)).toMatchObject({ kind: "box" });
  expect(site.boxes).toHaveLength(1);
  expect(site.fr).toBeUndefined();
  expect(validSite(site)).toBe(true);
  cramped = false;
  expect(home.bill(c, site).get(id("piece_foundation_wood"))).toBeGreaterThan(0);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});
