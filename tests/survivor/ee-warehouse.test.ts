import { expect, test } from "bun:test";
import type { ProductionTask } from "../../server/ee/production.ts";
import type { Works } from "../../server/ee/projects.ts";
import { woods } from "../fixtures/wood-run.ts";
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
  works[0]!.done = false;
  expect(choose()).toBe(box.pid);
  works[0]!.done = true;
  items.mint(warehouse, wood, items.inv(warehouse).room(wood, 0, items.table) - 3);
  expect(choose()).toBe(box.pid);
  expect(items.audit()).toEqual([]);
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
