import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { camp, id, put } from "../kit/kit.ts";

/** A survivor with a large box of goods two metres from him. */
function store(goods: Record<string, number>) {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, { items, fixtures } = h.host, production = h.host.ee.work!.production, kind = id("storage_large");
  const box = fixtures.ensure(h.world.structs.add(kind, at.x + 2, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000));
  for (const [name, n] of Object.entries(goods)) items.mint(box, id(name), n);
  const inv = items.inv(me);
  const gear = () => production.gear(c, box.pid, [box.pid], at.x, at.z);
  /** Puts one of an item in a slot with so many uses left. */
  const hold = (slot: number, name: string, left: number) => {
    items.mint(me, id(name), 1);
    const from = inv.item.findIndex((k, i) => k === id(name) && i < inv.bag);
    inv.item[slot] = inv.item[from]!;
    inv.count[slot] = 1;
    inv.dur[slot] = left;
    if (slot !== from) inv.item[from] = inv.count[from] = inv.dur[from] = 0;
    inv.touch(slot);
    inv.touch(from);
  };
  return { h, ada, me, c, at, box, items, inv, production, gear, hold };
}

test("He mends the bow and the pick on his hotbar, the broken one first, out of his boxes", () => {
  const { h, c, inv, items, production, gear, hold } = store({ wood: 200, fiber: 200, stone: 100, flint: 100, thatch: 100 });
  const bar = inv.hotbar, full = (slot: number) => items.maxDur(inv.item[slot]!, inv.quality[slot]!);
  hold(bar, "pick", 1);
  hold(bar + 1, "bow", 0);
  hold(bar + 2, "hatchet", 1000);
  inv.dur[bar + 2] = full(bar + 2);
  expect(gear().map(g => [h.reg.ids[g.task.item], g.out])).toEqual([["core:bow", true], ["core:pick", false]]);
  for (const { task } of gear()) {
    let last = "";
    for (let i = 0; i < 60 && last !== "done"; i++) {
      const step = production.next(c, task);
      if (step.kind === "blocked" || step.kind === "go") throw new Error(`${step.kind}: ${step.words}`);
      last = step.kind;
      h.run(200);
    }
    expect([last, inv.dur[task.slot!]]).toEqual(["done", full(task.slot!)]);
  }
  expect([gear(), items.audit()]).toEqual([[], []]);
  h.host.shutdown();
});

test("What he cannot pay for he leaves, as he does a waterskin that is empty and a worn spare in his pack", () => {
  const { h, inv, gear, hold } = store({ stone: 100 });
  // A crossbow takes ingots, and there are none.
  hold(inv.hotbar, "crossbow", 0);
  hold(inv.hotbar + 1, "waterskin", 0);
  expect(gear()).toEqual([]);
  // Two picks: the sound one is in his hand, and the spent one in his pack can wait.
  hold(inv.hotbar + 2, "pick", 1);
  inv.dur[inv.hotbar + 2] = h.host.items.maxDur(id("pick"), 0);
  hold(5, "pick", 1);
  expect(gear()).toEqual([]);
  inv.dur[inv.hotbar + 2] = 1;
  expect(gear().map(g => h.reg.ids[g.task.item])).toEqual(["core:pick"]);
  h.host.shutdown();
});

test("A box on a floor he does not get to is no store of his, unless he reaches through floors or lives up there", () => {
  const { h, ada, c, me, at, box } = store({ wood: 900 }), { stores } = h.host.jobs, kind = id("storage_large"), st = me.own(EE);
  const put =(dx: number, up: number) => h.host.fixtures.ensure(h.world.structs.add(kind, at.x + dx, at.y + up + h.reg.halfY[kind]!, at.z + 3, 0, me.team, 2000));
  // One a floor up, one on a foundation's height, and the home's own box.
  const above = put(4, 3), low = put(-4, .6);
  const seen = () => [above, low, box].map(b => stores.list(c).includes(b));
  st.home = box.pid;
  expect(seen()).toEqual([true, true, true]);
  h.say(ada, "setting SirEEStorageReach 0");
  expect(seen()).toEqual([false, true, true]);
  // Where the home itself is up there, so are his boxes.
  st.home = above.pid;
  expect(seen()).toEqual([true, true, true]);
  h.host.shutdown();
});

test("A box he stands by and can open from no side counts as one he has no way to", () => {
  const { h, ada, c, me, at, box } = store({ wood: 900 }), { stores } = h.host.jobs, kind = id("storage_large"), wall = id("wall_stone");
  h.host.fixtures.ensure(h.world.structs.add(kind, at.x - 12, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000));
  h.say(ada, "setting SirEEStorageReach 0");
  put(h, ada, { x: at.x - 0.6, z: at.z });
  // A wall between them. He never gets to the far side of it here, as when a door there will not open to him.
  h.world.structs.add(wall, at.x + .7, at.y + h.reg.halfY[wall]!, at.z, 1, me.team, 2000);
  const owner = {}, said: string[] = [];
  for (let i = 0; i < 12 && !stores.isShut(c, box); i++) said.push(stores.open(c, owner, box)!.kind);
  expect([said.at(-1), said.filter(k => k === "blocked").length, stores.list(c).includes(box)]).toEqual(["blocked", 2, false]);
  h.host.shutdown();
});

test("A box two walks in a row to which have failed is left out for a while, and the goods come from another", () => {
  const { h, ada, c, me, at, box, items, production } = store({ wood: 900 }), { stores } = h.host.jobs, kind = id("storage_large");
  const other = h.host.fixtures.ensure(h.world.structs.add(kind, at.x - 12, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000));
  items.mint(other, id("wood"), 100);
  h.say(ada, "setting SirEEStorageReach 0");
  expect(h.host.led.take(c)).toBe("");
  put(h, ada, { x: at.x - 5, z: at.z });
  const task: ProductionTask = { mode: "make", item: id("wood"), amount: 1, plan: 0, autopilot: true };
  /** He sets out for it, as his work does, and the walk comes to nothing. */
  const fail = () => {
    const step = production.store(c, task, box.pid, id("wood"), 10, true);
    if (step.kind !== "go") throw new Error(`${step.kind}: ${step.words}`);
    stores.walking(c, step.x, step.z);
    stores.walkFailed(c);
  };
  fail();
  expect(stores.list(c).includes(box)).toBe(true);
  // A walk elsewhere that fails says nothing of the box.
  stores.walking(c, at.x - 30, at.z);
  stores.walkFailed(c);
  fail();
  expect(stores.list(c).includes(box)).toBe(true);
  fail();
  expect([stores.isShut(c, box), stores.list(c).includes(box), stores.list(c).includes(other)]).toEqual([true, false, true]);
  // It is shut to him alone: another of the tribe may come to it from a better side.
  const bob = h.client(h.join("bob"))!;
  expect(stores.isShut(bob, box)).toBe(false);
  // What no other box has he looks for in it after all.
  items.mint(box, id("flint"), 5);
  expect([stores.shutWith(c, id("flint")), stores.shutWith(c, id("thatch"))]).toEqual([[box], []]);
  expect(production.prefetch(c, task, [{ item: id("flint"), count: 5 }])).toMatchObject({ kind: "go" });
  // In half an hour he tries it again.
  h.world.tick += 1801 * TICK_RATE;
  expect([stores.isShut(c, box), stores.list(c).includes(box)]).toEqual([false, true]);
  h.host.shutdown();
});

test("By hand he opens the box, lets its window stand, and then takes out of it; a second time he does not wait", () => {
  const { h, ada, c, at, box, inv, items, production } = store({ wood: 30 });
  h.say(ada, "setting SirEEStorageReach 0");
  // Led and standing: an order to walk would take him off while the window stands open.
  expect(h.host.led.take(c)).toBe("");
  put(h, ada, { x: at.x, z: at.z });
  const task: ProductionTask = { mode: "make", item: id("wood"), amount: 1, plan: 0 };
  const take = () => production.store(c, task, box.pid, id("wood"), 10, true);
  expect(take()).toMatchObject({ kind: "wait", words: expect.stringContaining("Opening") });
  expect([c.open, inv.total(id("wood"))]).toEqual([box.pid, 0]);
  const from = h.world.tick;
  while (!inv.total(id("wood")) && h.world.tick - from < 5 * TICK_RATE) {
    h.run(50);
    expect(take().kind).toBe("wait");
  }
  expect(h.world.tick - from).toBeGreaterThanOrEqual(Math.round(0.8 * TICK_RATE));
  expect(h.world.tick - from).toBeLessThan(1.2 * TICK_RATE);
  const had = inv.total(id("wood"));
  take();
  expect([had, inv.total(id("wood")), items.audit()]).toEqual([10, 20, []]);
  h.host.shutdown();
});
