// Bags on the ground (server/ee/bags.ts): on his own work he steps aside for one that holds something worth having, sorts
// it where his pack is full, leaves what is worth nothing or is another tribe's, and goes on with what he was at.

import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { savedInterruption } from "../../server/ee/saved-work.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { stackOf } from "../../shared/sim/items.ts";
import { camp, id, pos, put, record, survivor, until } from "../kit/kit.ts";

/** A survivor on his way somewhere by himself, with a home box behind him, and a way to leave a bag beside his path. */
function walking(home: Record<string, number> = {}) {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, st = me.own(EE), { items, records, death } = h.host, { bags } = h.host.ee.work!.production;
  const kind = id("storage_large"), box = h.host.fixtures.ensure(h.world.structs.add(kind, at.x - 4, at.y + h.reg.halfY[kind]!, at.z - 6, 0, me.team, 2000));
  for (const [name, n] of Object.entries(home)) items.mint(box, id(name), n);
  Object.assign(st, { home: box.pid, homeX: box.x, homeZ: box.z, boxes: [box.pid] });
  /** What `by`'s harvest left past what it could hold, `dx` metres aside and `dz` on. */
  const leave = (by: typeof me, dx: number, dz: number, goods: Record<string, number>) => {
    const e = records.entOf.get(by.pid)!, { ents } = h.world, x = ents.x[e]!, z = ents.z[e]!;
    ents.x[e] = at.x + dx;
    ents.z[e] = at.z + dz;
    for (const [name, n] of Object.entries(goods)) expect(death.overflow(by, id(name), n)).toBe(n);
    ents.x[e] = x;
    ents.z[e] = z;
    return [...records.byPid.values()].filter(r => r.kind === id("bag")).at(-1)!;
  };
  const go = () => {
    h.say(ada, `ee go ${at.x} ${at.z + 60}`);
    h.run(200);
    st.active = true;
  };
  const holds = (r: typeof me, ...names: string[]) => names.map(name => items.inv(r).total(id(name)));
  return { h, ada, me, c, at, st, items, records, bags, leave, go, holds, box };
}

test("He steps aside for a bag with something worth having, leaves what the home has heaps of, and walks on", () => {
  const { h, ada, me, c, at, st, bags, leave, go, holds } = walking({ meat: 400 });
  const bag = leave(me, 7, 14, { meat: 60, keratin: 80, hide: 120 });
  go();
  expect(until(h, () => st.queue[0]?.auto === "loot", 12)).toBe(true);
  expect(until(h, () => st.queue[0]?.auto !== "loot", 25)).toBe(true);
  expect(holds(me, "keratin", "hide", "meat")).toEqual([80, 120, 0]);
  expect(holds(bag, "keratin", "hide", "meat")).toEqual([0, 0, 60]);
  // The window he opened is shut, his walk goes on, and he does not turn back for the meat.
  expect([c.open, st.queue[0]?.mode, bags.next(c, st)]).toEqual([0, "trip", undefined]);
  expect(bags.list(c)).toContain("60 meat: nothing I need in it");
  expect(until(h, () => pos(h, ada).z > at.z + 50, 40)).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("With a full pack he puts what the home has heaps of into the bag, and takes the keratin out of it", () => {
  const { h, me, st, items, leave, go, holds } = walking({ hide: 6000 }), inv = items.inv(me), hide = id("hide");
  const bag = leave(me, 5, 12, { keratin: 60 });
  const free = inv.item.subarray(0, inv.bag).reduce((n, item) => n + Number(!item), 0);
  items.mint(me, hide, free * stackOf(hide, 0, items.table));
  expect(inv.room(id("keratin"), 0, items.table)).toBe(0);
  const had = inv.total(hide);
  go();
  expect(until(h, () => st.queue[0]?.auto === "loot", 12)).toBe(true);
  expect(until(h, () => st.queue[0]?.auto !== "loot", 25)).toBe(true);
  expect(holds(me, "keratin")).toEqual([60]);
  // What he gave for it lies in the bag: nothing is lost.
  expect(holds(bag, "keratin")[0]).toBe(0);
  expect(holds(bag, "hide")[0]! + inv.total(hide)).toBe(had);
  expect(holds(bag, "hide")[0]).toBeGreaterThan(0);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("What another tribe left is theirs, a bag his player marks is left for good, and poor ones are no detour", () => {
  const { h, ada, me, c, at, st, bags, leave, go } = walking({ flint: 1000 });
  const bob = survivor(h, "bob", { at: { x: at.x + 60, z: at.z - 60 } }), theirs = record(h, bob);
  const looks = () => {
    h.world.tick += 2 * TICK_RATE;
    return bags.next(c, st)?.target;
  };
  go();
  h.run(100);
  put(h, ada, { x: at.x, z: at.z + 10 });
  // Another tribe's harvest, and flint that the home has heaps of.
  leave(theirs, 4, 12, { keratin: 100 });
  leave(me, -5, 12, { flint: 50 });
  expect(looks()).toBeUndefined();
  // Stone the home is short of is taken where he passes it, and not from afar.
  const far = leave(me, 26, 12, { stone: 40 });
  expect(looks()).toBeUndefined();
  const near = leave(me, 8, 12, { stone: 40, polymer: 5 });
  expect(looks()).toBe(near.pid);
  expect(h.say(ada, "ee bags").join()).toContain("50 flint: nothing I need in it");
  // His player does not want it. What falls into it later changes nothing.
  put(h, ada, { x: at.x + 8, z: at.z + 11 });
  expect(h.say(ada, "ee skip bag").join()).toContain("I leave that bag");
  h.host.items.mint(near, id("polymer"), 5);
  expect(looks()).not.toBe(near.pid);
  expect(far.inv!.total(id("stone"))).toBe(40);
  // An act of this kind in an older queue is read back as one, and comes to nothing without its bag.
  expect(savedInterruption({ auto: "loot", mode: "trip", x: 1, y: 2, z: 3, reach: 1.4, fly: false, target: near.pid, label: "a bag on the ground" })).toBe(true);
  h.host.shutdown();
});
