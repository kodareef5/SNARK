import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { vesselBatch, vesselOrder } from "../../server/ee/provisions.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { V_WATER } from "../../shared/sim/vitals.ts";
import { homeBox } from "../fixtures/wood-run.ts";
import { camp, id, pond, until } from "../kit/kit.ts";

function base(level = 30) {
  const made = camp({ level, place: pond(), host: { wild: false } });
  const { h, ada, me, at } = made, { host } = h;
  const { box } = homeBox(h, ada, { x: at.x + 3, z: at.z });
  const c = h.client(ada)!, st = me.own(EE), work = host.ee.work!;
  const service = work.provisions;
  st.active = true;
  const order = () => vesselOrder(h.world, me, [box], work.production.learning);
  const start = () => {
    const trip = service.next(c, st);
    if (!trip) throw new Error("No water trip");
    expect(work.depart(c, trip)).toBe("");
    st.active = true;
  };
  return { ...made, c, st, box, service, order, start };
}

const skin = id("waterskin"), jar = id("water_jar");

test("The skin order fits existing stock and affordable hand recipes", () => {
  const { h, me, box, st } = base();
  try {
    const { items, ee } = h.host;
    const batch = () => vesselBatch(h.world, me, [box], ee.work!.production.learning);
    items.mint(box, id("hide"), 12);
    items.mint(me, id("fiber"), 24);
    expect(batch()).toEqual({ item: "core:waterskin", amount: 2 });
    items.mint(me, id("fiber"), 24);
    expect(batch()).toEqual({ item: "core:waterskin", amount: 3 });
    st.site = { tier: "wood", progressive: true, x: box.x, z: box.z, boxes: [box.pid] };
    expect(batch()?.amount).toBe(2);
    st.site.finished = "wood";
    items.mint(box, skin, 1);
    expect(batch()?.amount).toBe(2);
    items.mint(me, skin, 2);
    expect(batch()).toBeUndefined();
  } finally {
    h.host.shutdown();
  }
});

test("A thirsty survivor leaves with one skin even when more are affordable", () => {
  const { h, c, me, box, st, service } = base();
  try {
    const { items, survival } = h.host;
    items.mint(me, skin, 1);
    items.mint(box, id("hide"), 8);
    items.mint(me, id("fiber"), 24);
    survival.add(me, V_WATER, -survival.value(me, V_WATER) + 5);
    expect(service.next(c, st)).toBeDefined();
  } finally {
    h.host.shutdown();
  }
});

test("Autopilot fills three skins on one visit and banks both spares", () => {
  const { h, ada, c, me, box, st, service } = base();
  try {
    st.active = false;
    const { items } = h.host;
    for (const [name, n] of [["pick", 1], ["hatchet", 1], ["fiber", 36], ["hide", 12]] as const) items.mint(me, id(name), n);
    h.say(ada, "ee auto build off");
    h.say(ada, "ee auto");
    const bag = items.inv(me), shelf = items.inv(box), { ents, hf } = h.world;
    let visits = 0, wet = false;
    const stocked = () => {
      const y = ents.y[c.ent]!, inside = y < hf.waterTop(ents.x[c.ent]!, y, ents.z[c.ent]!);
      if (inside && !wet) visits++;
      wet = inside;
      return shelf.total(skin) === 2 && bag.total(skin) === 1;
    };
    expect(until(h, stocked, 65)).toBe(true);
    expect(visits).toBe(1);
    expect(bag.dur[bag.item.indexOf(skin)]).toBe(100);
    expect(shelf.dur[shelf.item.indexOf(skin)]).toBe(100);
    expect(shelf.dur[shelf.item.lastIndexOf(skin)]).toBe(100);
    expect(service.next(c, st)).toBeUndefined();
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("Spent skins trade for home spares until all need one shared refill", () => {
  const { h, c, me, box, st, service, start } = base();
  try {
    const { items } = h.host, bag = items.inv(me), shelf = items.inv(box);
    items.mint(me, skin, 1);
    items.mint(box, skin, 2);
    items.setDur(box, shelf.item.indexOf(skin), 100);
    items.setDur(box, shelf.item.lastIndexOf(skin), 100);
    const full = () => bag.total(skin) === 1 && bag.dur[bag.item.indexOf(skin)] === 100;
    for (let n = 0; n < 2; n++) {
      start();
      expect(until(h, full, 5)).toBe(true);
      expect(shelf.total(skin)).toBe(2);
      expect(service.next(c, st)).toBeUndefined();
      h.run(500);
      items.setDur(me, bag.item.indexOf(skin), 0);
    }
    start();
    expect(until(h, () => full() && shelf.total(skin) === 2, 18)).toBe(true);
    expect(shelf.dur[shelf.item.indexOf(skin)]).toBe(100);
    expect(shelf.dur[shelf.item.lastIndexOf(skin)]).toBe(100);
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A skin comes first and a jar waits for materials and a level", () => {
  const { h, me, box, order } = base();
  try {
    const { items } = h.host;
    expect(order()).toBeUndefined();
    items.mint(box, id("hide"), 8);
    items.mint(me, id("fiber"), 12);
    expect(order()).toBe("core:waterskin");
    items.mint(me, skin, 1);
    expect(order()).toBe("core:waterskin");
    items.mint(box, id("crystal"), 2);
    items.mint(box, id("paste"), 7);
    expect(order()).toBe("core:water_jar");
    items.mint(box, jar, 1);
    expect(order()).toBeUndefined();
  } finally {
    h.host.shutdown();
  }
});

test("Autopilot makes and fills both water containers without a manual order", () => {
  const { h, ada, me, box, st } = base();
  try {
    st.active = false;
    const { items } = h.host;
    for (const [name, n] of [["pick", 1], ["hatchet", 1], ["fiber", 24], ["hide", 16]] as const) items.mint(me, id(name), n);
    h.say(ada, "ee auto build off");
    h.say(ada, "ee auto");
    const bag = items.inv(me), shelf = items.inv(box);
    expect(until(h, () => shelf.dur[shelf.item.indexOf(skin)] === 100, 65)).toBe(true);
    expect(bag.dur[bag.item.indexOf(skin)]).toBe(100);
    expect(st.active).toBe(true);
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A water run fills a carried skin and leaves a full jar at home", () => {
  const { h, me, box, start, c, st, service } = base();
  try {
    const { items } = h.host;
    items.mint(me, skin, 1);
    items.mint(box, jar, 1);
    const inv = items.inv(me), shelf = items.inv(box);
    items.setDur(box, shelf.item.indexOf(jar), 100);
    start();
    expect(until(h, () => shelf.dur[shelf.item.indexOf(jar)] === 200, 18)).toBe(true);
    expect(inv.dur[inv.item.indexOf(skin)]).toBe(100);
    expect(c.open).toBe(0);
    expect(service.next(c, st)).toBeUndefined();
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("No water run borrows a blueprint or ignores a storage veto", () => {
  const { h, me, box, st, c, service } = base();
  try {
    const { items } = h.host;
    items.mint(me, skin, 1);
    const inv = items.inv(me);
    inv.flags[inv.item.indexOf(skin)] = FLAG_BLUEPRINT;
    expect(service.next(c, st)).toBeUndefined();
    items.mint(box, jar, 1);
    st.policy = { ...EE_DEFAULTS, stores: false };
    expect(service.next(c, st)).toBeUndefined();
    st.policy = { ...EE_DEFAULTS, water: "off" };
    expect(service.next(c, st)).toBeUndefined();
    expect(items.inv(box).total(jar)).toBe(1);
  } finally {
    h.host.shutdown();
  }
});

test("A new survivor waits for the waterskin engram level", () => {
  const { h, me, order } = base(1);
  try {
    h.host.items.mint(me, id("fiber"), 12);
    h.host.items.mint(me, id("hide"), 4);
    expect(order()).toBeUndefined();
  } finally {
    h.host.shutdown();
  }
});

test("The normal hand recipe makes the first skin for the shallow water trip", () => {
  const { h, c, me, order, start } = base(5);
  try {
    const { items, ee } = h.host, inv = items.inv(me);
    items.mint(me, id("fiber"), 12);
    items.mint(me, id("hide"), 4);
    expect(order()).toBe("core:waterskin");
    const work = ee.work!.production;
    const task = { mode: "make", item: skin, amount: 1, plan: 0, approved: "menu", autopilot: true } as const;
    expect(work.next(c, task).kind).toBe("wait");
    expect(until(h, () => inv.total(skin) > 0, 7)).toBe(true);
    expect(work.next(c, task).kind).toBe("done");
    expect(inv.total(id("hide"))).toBe(0);
    expect(inv.total(id("fiber"))).toBe(0);
    start();
    expect(until(h, () => inv.dur[inv.item.indexOf(skin)] === 100, 14)).toBe(true);
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A lost home box stops the water run before moving a partial jar", () => {
  const { h, c, me, box, st, service } = base();
  try {
    const { items, led } = h.host;
    items.mint(box, jar, 1);
    const inv = items.inv(box), slot = inv.item.indexOf(jar);
    items.setDur(box, slot, 100);
    expect(led.take(c)).toBe("");
    const trip = service.next(c, st)!;
    expect(trip).toBeDefined();
    const chunk = h.world.structs.chunks[box.at >>> 16]!;
    chunk.owner[box.at & 65535] = me.team + 1;
    expect(trip.step().kind).toBe("blocked");
    expect(inv.dur[slot]).toBe(100);
    expect(items.inv(me).total(jar)).toBe(0);
    expect(c.open).toBe(0);
  } finally {
    h.host.shutdown();
  }
});

test("Three failed shore approaches pause the search and keep the last drink", () => {
  const { h, me, c, st, service } = base();
  try {
    const { items, led } = h.host;
    items.mint(me, jar, 1);
    const inv = items.inv(me), slot = inv.item.indexOf(jar);
    items.setDur(me, slot, 100);
    expect(led.take(c)).toBe("");
    const trip = service.next(c, st)!;
    for (let i = 0; i < 3; i++) {
      expect(trip.step().kind).toBe("go");
      expect(trip.failed!("No route")).toBe(i < 2);
    }
    expect(service.next(c, st)).toBeUndefined();
    expect(inv.dur[slot]).toBe(100);
  } finally {
    h.host.shutdown();
  }
});
