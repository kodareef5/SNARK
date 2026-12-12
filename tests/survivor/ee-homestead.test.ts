import { expect, test } from "bun:test";
import { Homestead, validSite, type HomeSite } from "../../server/ee/homestead.ts";
import { pieceBook } from "../../shared/world/plan.ts";
import { Found } from "../../shared/world/structures.ts";
import { house, raise } from "../fixtures/plans.ts";
import { camp, id } from "../kit/kit.ts";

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
