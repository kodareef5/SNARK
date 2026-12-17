import { test, expect } from "bun:test";
import { atlas, visited, turnedBack, retracing } from "../../server/ee/atlas.ts";
import { contacts } from "../../server/ee/contacts.ts";
import { goals, observeGoals } from "../../server/ee/goals.ts";
import { EE } from "../../server/ee/ee.ts";
import { caughtBy, migrateCatches, rememberCatch } from "../../server/ee/ownership.ts";
import { validOrder } from "../../server/ee/saved-work.ts";
import { bookDelivery, localPlaces, place, settlements, surveyHome } from "../../server/ee/settlement.ts";
import { RecordCodec, idMap, rebaseTicks } from "../../server/persist/codec.ts";
import { camp, id, tame } from "../kit/kit.ts";

test("A legacy home and field store gain independent records. Only receipts count toward deliveries", () => {
  const { h, at, me } = camp({ host: { wild: false } });
  try {
    const w = h.world, st = me.own(EE), records = h.host.records;
    const depot = 321;
    st.site = { x: at.x, z: at.z, boxes: [], tier: "wood", works: [
      { key: "collection", x: 20, z: 24, ox: 0, oy: 0, oz: 0, yaw: 0, done: true, fit: 1, depot, resource: "core:ore", delivered: 80 },
    ] };
    const original = JSON.stringify(st.site);
    const stock = new Map([[me, new Map([[id("wood"), 20]])]]);
    surveyHome(w, records, me, st, at, [], new Map(), stock);
    expect(localPlaces(me, w).map(s => [s.id, s.units, s.stock])).toEqual([["home", 0, []], ["depot-321", 80, []]]);
    bookDelivery(w, records, me.pid, depot, 0);
    bookDelivery(w, records, me.pid, depot, 7);
    expect(localPlaces(me, w)[1]).toMatchObject({ deliveries: 1, units: 87 });
    expect(JSON.stringify(st.site)).toBe(original);
    const codec = new RecordCodec(Uint16Array.from(h.reg.ids, (_, i) => i), idMap(h.reg, h.reg.ids.map((n, i) => [n, i]), h.reg.ids.length), false);
    const loaded = codec.decode({ pid: me.pid, kind: me.kind, x: 0, y: 0, z: 0, yaw: 0, data: codec.encode(me) })!;
    expect(loaded.part(EE)?.site).toEqual(st.site);
    expect(localPlaces(loaded, w)).toEqual(localPlaces(me, w));
    expect(localPlaces(loaded, { ...w, mapHash: w.mapHash + 1 })).toHaveLength(0);
  } finally {
    h.host.shutdown();
  }
});

test("A camp with nothing left on its bill still gets an order its save accepts", () => {
  const { h, at } = camp();
  try {
    const { colonies } = h.host.ee.work!.production, field = place(h.world, "depot-7", "resource", at.x + 60, at.z);
    // The shell stands and every fitting is placed, in the step before the camp is marked done.
    field.camp = { key: "camp", x: field.ground.x, z: field.ground.z, ox: 0, oy: 0, oz: 0, yaw: 0, shell: true, fit: 99 };
    expect(colonies.bill(field)).toEqual([]);
    const order = { x: at.x, z: at.z, mode: "make", label: "Building the field camp", auto: "camp", item: "core:template_hammer" };
    expect(validOrder({ ...order, amount: 0 })).toBeFalse();
    expect(validOrder({ ...order, amount: colonies.amount(field) })).toBeTrue();
  } finally {
    h.host.shutdown();
  }
});

test("A full book refuses excess rows, malformed points and oversized stock without dropping the home", () => {
  const { h, me, at } = camp();
  try {
    const home = place(h.world, "home", "home", at.x, at.z);
    expect(settlements.replace(me, [home])).toBeTrue();
    expect(settlements.replace(me, [{ ...home, ground: { ...home.ground, x: NaN } }])).toBeFalse();
    expect(settlements.replace(me, Array(settlements.limit + 1).fill(home))).toBeFalse();
    const large = { ...home, stock: Array(64).fill(["a".repeat(64), 9999]) };
    expect(settlements.replace(me, Array(settlements.limit).fill(large))).toBeFalse();
    expect(settlements.list(me)).toEqual([home]);
  } finally {
    h.host.shutdown();
  }
});

test("A confirmed catch keeps its owner through a rollover and record reload. An identical animal is left alone", () => {
  const { h, ada, me, at } = camp();
  try {
    const first = tame(h, ada, "parasaur").rec, other = tame(h, ada, "parasaur", { at: { x: at.x + 5, z: at.z } }).rec;
    const st = me.own(EE);
    st.site = { tier: "stone", boxes: [], x: at.x, z: at.z, tames: [
      { species: "core:parasaur", level: 1, tick: 1, pid: first.pid },
      { species: "core:parasaur", level: 1, tick: 2 },
    ] };
    migrateCatches(h.host.records, me, st.site, h.reg.ids);
    st.site.tames = [];
    expect(first.part(caughtBy)?.pid).toBe(me.pid);
    expect(other.part(caughtBy)).toBeUndefined();
    rememberCatch(h.host.records, other, first);
    const codec = new RecordCodec(Uint16Array.from(h.reg.ids, (_, i) => i), idMap(h.reg, h.reg.ids.map((n, i) => [n, i]), h.reg.ids.length), false);
    const saved = codec.decode({ pid: first.pid, kind: first.kind, x: 0, y: 0, z: 0, yaw: 0, data: codec.encode(first) })!;
    expect(saved.part(caughtBy)?.pid).toBe(me.pid);
  } finally {
    h.host.shutdown();
  }
});

test("Projects, sightings and regional yields persist separately and follow a change of clock", () => {
  const { h, me, at } = camp();
  try {
    const w = h.world, records = h.host.records;
    observeGoals(w, records, me, [{ key: "upgrade", item: id("piece_forge_industrial"), lacks: new Map([[id("ingot"), 70]]), away: 10 }]);
    visited(w, records, me, at.x, at.z, { item: "core:silica_pearls", amount: 150 });
    visited(w, records, me, at.x, at.z, { item: "core:silica_pearls", amount: 250 });
    turnedBack(w, records, me, at.x + 500, at.z, at);
    expect(contacts.replace(me, [{ map: w.mapHash, pid: 55, standing: "avoid", x: 50, z: 52, seen: w.tick, until: w.tick + 30 }])).toBeTrue();
    const codec = new RecordCodec(Uint16Array.from(h.reg.ids, (_, i) => i), idMap(h.reg, h.reg.ids.map((n, i) => [n, i]), h.reg.ids.length), false);
    const copy = codec.decode({ pid: me.pid, kind: me.kind, x: 0, y: 0, z: 0, yaw: 0, data: codec.encode(me) })!;
    rebaseTicks(copy, 100);
    expect(goals.list(copy)[0]).toMatchObject({ item: "core:piece_forge_industrial", missing: [["core:ingot", 70]], started: w.tick + 100 });
    expect(atlas.list(copy)[0]).toMatchObject({ yields: [["core:silica_pearls", 400, 2]], seen: w.tick + 100 });
    expect(contacts.list(copy)[0]).toMatchObject({ standing: "avoid", until: w.tick + 130 });
    expect(copy.part(EE)?.site).toBeUndefined();
    expect(retracing(w, copy, at, at.x + 520, at.z)).toBeTrue();
    w.tick += 3600 * 30;
    expect(retracing(w, copy, at, at.x + 520, at.z)).toBeTrue();
    w.tick += 100;
    expect(retracing(w, copy, at, at.x + 520, at.z)).toBeFalse();
  } finally {
    h.host.shutdown();
  }
});

import { fieldDelivery, shoreDelivery } from "../../server/ee/settlement.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";

test("A bulk depot needs two substantial crystal deliveries from one distant district", () => {
  const { h, at, me, ada } = camp({ host: { wild: false } });
  try {
    const st = me.own(EE), home = st.site = { x: at.x + 600, z: at.z, tier: "metal" as const, boxes: [] };
    const delivery = (n: number) => fieldDelivery(h.world, h.host.records, me, home, at, n, "salvage");
    const offer = () => h.host.ee.work!.production.colonies.offer(h.client(ada)!, me);
    delivery(99);
    delivery(400);
    expect(offer()).toBeUndefined();
    delivery(500);
    expect(offer()).toMatchObject({ id: "salvage", resource: "core:crystal", units: 900, deliveries: 2 });
    st.policy = { ...EE_DEFAULTS, teleport: false };
    expect(offer()).toBeUndefined();
  } finally { h.host.shutdown(); }
});

test("Only repeat deliveries via the same distant coast earn a landing camp", () => {
  const { h, at, me, ada } = camp({ host: { wild: false } });
  try {
    const w = h.world, st = me.own(EE), records = h.host.records, c = h.client(ada)!;
    const home = st.site = { x: at.x + 3000, z: at.z, tier: "metal" as const, boxes: [] };
    const offer = () => h.host.ee.work!.production.colonies.offer(c, me);
    shoreDelivery(w, records, me, at, at, 1200);
    shoreDelivery(w, records, me, home, at, 0);
    expect(localPlaces(me, w)).toHaveLength(0);
    shoreDelivery(w, records, me, home, at, 1000);
    shoreDelivery(w, records, me, home, { x: at.x, z: at.z + 900 }, 400);
    expect(offer()).toBeUndefined();
    shoreDelivery(w, records, me, home, at, 1200);
    expect(offer()).toMatchObject({ id: "shore", units: 2200, deliveries: 2, stage: "delivered" });
    st.policy = { ...EE_DEFAULTS, teleport: false };
    expect(offer()).toBeUndefined();
  } finally { h.host.shutdown(); }
});
