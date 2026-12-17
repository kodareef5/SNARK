import { expect, test } from "bun:test";
import type { ProductionTask } from "../../server/ee/production.ts";
import { stackOf } from "../../shared/sim/items.ts";
import type { Works } from "../../server/ee/projects.ts";
import { woods } from "../fixtures/wood-run.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { id, put, until } from "../kit/kit.ts";

function compound() {
  const run = woods({ off: 8, rules: { HarvestAmountMultiplier: 50, ItemStackSizeMultiplier: 10 } });
  const { h, me, st, box } = run, { items, fixtures } = h.host, { structs } = h.world;
  const boxes = st.boxes = [box.pid], works: Works[] = [];
  st.site = { tier: "stone", finished: "stone", x: box.x, z: box.z, boxes, works, fr: structs.frames.make(0, 0, 0, 0, me.team).gid };
  const shelf = (key: string, dx: number) => {
    const kind = id("storage_large"), x = box.x + dx, z = box.z;
    const frame = structs.frames.make(0, 0, 0, 0, me.team);
    const ref = structs.add(kind, x, h.world.hf.heightAt(x, z) + h.reg.halfY[kind]!, z, 0, me.team, 2000);
    structs.putOnDeck(ref, frame);
    const store = fixtures.ensure(ref);
    boxes.push(store.pid);
    works.push({ key, x, z, ox: 0, oy: 0, oz: 0, yaw: 0, fr: frame.gid, fit: 1, shell: true, done: true });
    return store;
  };
  const task: ProductionTask = { mode: "make", item: id("pick"), plan: 0, amount: 1, autopilot: true, home: box.pid, stores: boxes, anchor: box };
  return { ...run, warehouse: shelf("warehouse", 6), shelf, works, task, items, production: h.host.ee.work!.production };
}

test("Automatic deliveries keep working stock near home and only put new excess loads in the warehouse", () => {
  const { h, c, box, me, items, warehouse, works, production, task } = compound();
  const wood = id("wood"), choose = () => production.inventory(c, task, wood, true).pid;
  items.mint(box, wood, 1900);
  items.mint(me, wood, 120);
  expect(choose()).toBe(box.pid);
  items.mint(box, wood, 150);
  expect(choose()).toBe(warehouse.pid);
  const manual = production.inventory(c, { ...task, autopilot: false }, wood);
  expect(manual.pid).toBe(box.pid);
  expect(production.inventory(c, task, wood)).toEqual({ ...manual, pid: warehouse.pid });
  expect(items.inv(box).total(wood)).toBe(2050);
  expect(items.inv(warehouse).total(wood)).toBe(0);
  expect(production.lighten(c, task, [{ item: wood, count: 20 }])).toMatchObject({ kind: "go", x: warehouse.x, z: warehouse.z });
  // He was on his way there, and is now sent elsewhere: what he sets out for next is chosen afresh.
  production["ctx"].stores.walking(c, box.x, box.z - 9);
  works[0]!.done = false;
  expect(choose()).toBe(box.pid);
  works[0]!.done = true;
  items.mint(warehouse, wood, items.inv(warehouse).room(wood, 0, items.table) - 3);
  expect(choose()).toBe(box.pid);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("The box he is on his way to stays the nearest, so two that stand back to back do not send him to and fro", () => {
  const { h, ada, c, me, box, items, warehouse, task, production } = compound(), stores = production["ctx"].stores, wood = id("wood");
  h.host.rules.put(rowOf("SirEEStorageReach")!, 0 as never, "file");
  items.mint(me, wood, 4);
  const nearest = () => [stores.list(c, box)[0]!.pid, production.inventory(c, task, wood, true).pid];
  put(h, ada, { x: box.x + 4, z: box.z - 4 });
  expect(nearest()).toEqual([warehouse.pid, warehouse.pid]);
  // He sets out for the other one, and passes the first on his way there.
  put(h, ada, { x: box.x + 2, z: box.z - 4 });
  expect(nearest()).toEqual([box.pid, box.pid]);
  expect(stores.open(c, {}, box)).toMatchObject({ kind: "go" });
  put(h, ada, { x: box.x + 4, z: box.z - 4 });
  expect(nearest()).toEqual([box.pid, box.pid]);
  // Sent somewhere else, he has it off his mind.
  stores.walking(c, box.x + 40, box.z);
  expect(nearest()).toEqual([warehouse.pid, warehouse.pid]);
  h.host.shutdown();
});

test("Small leftovers stay nearby and recipe withdrawals pick one adequate box, leaving remote supplies alone", () => {
  const { h, ada, c, me, box, items, warehouse, works, shelf, production, task } = compound();
  const wood = id("wood"), stone = id("stone"), depot = shelf("tower", -3);
  works.at(-1)!.depot = depot.pid;
  items.mint(box, wood, 2000);
  items.mint(warehouse, wood, 80);
  items.mint(me, wood, 4);
  items.mint(box, stone, 1);
  items.mint(warehouse, stone, 50);
  items.mint(depot, stone, 100);
  put(h, ada, { x: box.x, z: box.z - 2 });
  expect(production.inventory(c, task, wood).pid).toBe(box.pid);
  expect(production.inventory(c, task, stone)).toMatchObject({ count: 51 });
  expect(production.inventory(c, { ...task, autopilot: false }, stone)).toMatchObject({ count: 151, pid: depot.pid });
  const take = () => production.prefetch(c, task, [{ item: stone, count: 25 }]);
  expect(take()).toMatchObject({ kind: "go", x: warehouse.x, z: warehouse.z });
  put(h, ada, { x: warehouse.x, z: warehouse.z - 2 });
  expect(take()).toMatchObject({ kind: "wait", taken: { item: stone, count: 25 } });
  expect([box, warehouse, depot].map(b => items.inv(b).total(stone))).toEqual([1, 25, 100]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("New ore stages at the industrial workshop and flows to the warehouse once enough is on hand", () => {
  const { h, c, box, me, items, warehouse, shelf, production, task } = compound();
  const foundry = shelf("foundry", -5), ore = id("ore"), gas = id("gasoline");
  items.mint(box, ore, 100);
  items.mint(me, ore, 200);
  items.mint(me, gas, 3);
  expect(production.inventory(c, task, ore, true).pid).toBe(foundry.pid);
  expect(production.inventory(c, task, gas, true).pid).toBe(foundry.pid);
  items.mint(foundry, ore, 5900);
  expect(production.inventory(c, task, ore, true).pid).toBe(warehouse.pid);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A box of heavy stacks waits until a full stack can be moved in one trip", () => {
  const { h, c, box, shelf, items, production, warehouse } = compound();
  const store = shelf("tower", -5), wood = id("wood"), total = stackOf(wood, 0, items.table) * items.inv(store).bag;
  expect(items.mint(store, wood, total)).toBe(total);
  const plan = production.industry.plan(c, box, true);
  expect(plan.steps.some(s => s.kind === "move" && s.to === warehouse)).toBe(false);
  h.host.shutdown();
});

test("An idle round clears crowded managed boxes in bulk, respecting holds, the home box and work reserves", () => {
  const { h, ada, c, box, st, warehouse, shelf, items, production, task } = compound();
  const store = shelf("tower", -5), fiber = id("fiber"), stack = stackOf(fiber, 0, items.table);
  const source = items.inv(store), total = stack * source.bag;
  expect(items.mint(store, fiber, total)).toBe(total);
  const plan = () => production.industry.plan(c, box, true);
  const overflow = () => plan().steps.find(s => s.kind === "move" && s.to === warehouse);
  const actual = overflow();
  expect(actual?.kind).toBe("move");
  if (actual?.kind !== "move") throw Error("Expected warehouse transfer");
  expect([actual.from.pid, actual.item, actual.count]).toEqual([store.pid, fiber, stack * 4]);
  const { stores } = h.host.jobs;
  expect(stores.overflow(c, [store, warehouse], plan().loose, () => false)).toBeUndefined();
  st.home = store.pid;
  expect(overflow()).toBeUndefined();
  st.home = box.pid;
  const stock = new Map([[store, new Map([[fiber, 2000 + stack]])]]);
  expect(stores.overflow(c, [store, warehouse], stock, () => true)).toBeUndefined();
  st.site!.boxes = [warehouse.pid, box.pid];
  expect(overflow()).toBeUndefined();
  st.site!.boxes.push(store.pid);
  const run: ProductionTask = { ...task, mode: "works", item: id("ingot") };
  for (let i = 0; i < 24; i++) {
    const step = production.next(c, run);
    if (step.kind === "done") break;
    if (step.kind === "go") put(h, ada, { x: step.x, z: step.z - 1.5 });
    else expect(step.kind).toBe("wait");
    h.run(200);
  }
  const moved = items.inv(warehouse).total(fiber);
  expect(moved).toBeGreaterThanOrEqual(2 * stack);
  expect(source.total(fiber)).toBe(total - moved);
  expect(overflow()).toBeUndefined();
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("The gather job delivers the entire excess fiber harvest to the warehouse in one trip", () => {
  const { h, c, site, box, st, items, warehouse } = compound(), { jobs } = h.host;
  const fiber = id("fiber");
  items.mint(box, fiber, 2250);
  let result: string | undefined;
  expect(jobs.begin(c, jobs.kind("fiber")!, site.x, site.z, {
    amount: 60, homeOnly: true, bulk: true, onDone: reason => result = reason,
  })).toBe("");
  expect(until(h, () => result !== undefined, 40)).toBe(true);
  expect([result, st.trips, items.inv(box).total(fiber)]).toEqual(["", 1, 2250]);
  expect(items.inv(warehouse).total(fiber)).toBeGreaterThan(60);
  expect(items.inv(warehouse).total(id("berry"))).toBeGreaterThan(0);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

import { camp } from "../kit/kit.ts";
import { upstairs, walk } from "../fixtures/led-ways.ts";

test("with hand transfers enabled a ground-floor box does not hide an upstairs box", () => {
  const { h, ada, me, at } = camp({ host: { wild: false }, rules: { SirEEStorageReach: 0 } });
  try {
    const house = upstairs(h, me.team, { x: at.x, z: at.z + 10 }), c = h.client(ada)!;
    const { fixtures, ee, items } = h.host, stores = ee.work!.production["ctx"].stores;
    const kind = id("storage_box");
    const box = (x: number, y: number, z: number) =>
      fixtures.ensure(h.world.structs.add(kind, x, y + h.reg.halfY[kind]!, z, 0, me.team, 1000));
    const below = box(at.x - 3, 0, at.z - 2), above = box(house.on.x, house.top, house.on.z);
    expect(stores.list(c).map(r => r.pid)).toEqual(expect.arrayContaining([below.pid, above.pid]));
    const owner = {}, go = stores.open(c, owner, above);
    if (go?.kind !== "go") throw Error("No approach to the upper floor");
    const went = walk(h, ada, go, { fly: false, reach: go.reach, limit: 30 });
    expect(went.arrived).toBeTrue();
    expect(h.world.ents.y[c.ent]!).toBeCloseTo(house.top, 1);
    expect(stores.open(c, owner, above)).toBeNull();
    expect(c.open).toBe(above.pid);
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("With no bag slots left he stows surplus stacks before giving back a lone ingredient", () => {
  const { h, c, me, items, production, task } = compound();
  try {
    const bag = items.inv(me), stone = id("stone"), meat = id("meat");
    items.mint(me, stone, 420);
    const room = bag.item.subarray(0, bag.bag).filter(k => !k).length;
    items.mint(me, meat, room * stackOf(meat, 0, items.table));
    expect(bag.item.subarray(0, bag.bag).includes(0)).toBe(false);
    const stored: number[] = [];
    production.store = (_c, _t, _pid, kind) => {
      stored.push(kind);
      return { kind: "wait", words: "" };
    };
    production.lighten(c, task, []);
    expect(stored).toEqual([meat]);
    production.lighten(c, task, [{ item: meat, count: bag.total(meat) }]);
    expect(stored).toEqual([meat, stone]);
  } finally { h.host.shutdown(); }
});

test("a blocked warehouse entrance sends overflow to another building without hiding the remaining stock", () => {
  const { h, c, ada, me, items, warehouse, box, production, task, works } = compound();
  try {
    const { structs } = h.world, frame = structs.frames.get(works[0]!.fr!)!;
    const ref = structs.add(warehouse.kind, warehouse.x + 3, warehouse.y, warehouse.z, 0, me.team, 2000);
    structs.putOnDeck(ref, frame);
    const other = h.host.fixtures.ensure(ref), wood = id("wood");
    items.mint(other, wood, 19);
    items.mint(box, wood, 2050);
    items.mint(me, wood, 120);
    const stores = h.host.jobs.stores;
    put(h, ada, { x: box.x, z: box.z - 8 });
    expect(h.host.led.take(c)).toBe("");
    expect(production.inventory(c, task, wood).pid).not.toBe(box.pid);
    for (let i = 0; i < 2; i++) {
      expect(stores.open(c, task, warehouse)?.kind).toBe("go");
      stores.walkFailed(c);
    }
    expect(production.inventory(c, task, wood)).toMatchObject({ pid: box.pid, count: 2069 });
    expect(stores.delivery(c, [other], wood, 120)).toEqual([other]);
    put(h, ada, { x: other.x, z: other.z - 1.5 });
    expect(production.inventory(c, task, wood).pid).toBe(other.pid);
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});
