import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import type { ProductionStep, ProductionTask } from "../../server/ee/production.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { city } from "../fixtures/city.ts";
import { count, id, pos, put, record, survivor } from "../kit/kit.ts";

/** A street with a car that still has all of it, and one on its roof that has only its body left. Home is up the street. */
function street() {
  const c = city([{ kind: "core:compact_abandoned_beige", x: 120, z: 120 }, { kind: "core:compact_abandoned_roof_black", x: 104, z: 112 }]);
  const h = c.h, ada = survivor(h, "ada"), me = record(h, ada), cl = h.client(ada)!, home = { x: 100, z: 120 };
  const { items, fixtures, led } = h.host, { scrap } = h.host.ee.work!.production.industry;
  put(h, ada, home);
  me.own(EE).site = { tier: "stone", finished: "stone", ...home, boxes: [] };
  items.mint(me, id("pick_metal"), 1);
  const kind = id("storage_large");
  const box = fixtures.ensure(h.world.structs.add(kind, home.x - 3, h.reg.halfY[kind]!, home.z, 0, me.team, 2000));
  const task: ProductionTask = { mode: "works", item: id("crystal"), amount: 1, plan: 0, autopilot: true, anchor: home };
  /** The trip as his work runs it: he walks where a step sends him, and waits as long as it says. */
  const trip = (wanted: ReadonlySet<number>): ProductionStep => {
    for (let i = 0; i < 600; i++) {
      // His work holds the lead through a job. A walk that arrives gives it back to a body nobody runs.
      if (!led.has(cl)) expect(led.take(cl)).toBe("");
      const step = scrap.step(cl, me, task, wanted);
      if (step.kind === "go") {
        led.go(cl, step.x, step.y, step.z, { reach: step.reach, run: true });
        for (let t = 0; t < 40 && Math.hypot(pos(h, ada).x - step.x, pos(h, ada).z - step.z) > step.reach + .3; t++) h.run(250);
      } else if (step.kind === "wait") h.run(Math.max(100, ((step.wake ?? 0) - h.world.tick) * 1000 / TICK_RATE));
      else return step;
    }
    throw new Error("the trip did not end");
  };
  return { c, h, ada, me, cl, home, box, scrap, trip, items };
}

test("He goes to the wreck that still has what the home is short of, and passes the one that has not", () => {
  const { c, cl, home, scrap } = street();
  const [car, roof] = c.refs as [number, number];
  // The car on its roof is the nearer, and gives ore and ingots alone.
  expect(scrap.find(cl, home, 300, new Set([id("crystal")]))).toBe(car);
  expect(scrap.find(cl, home, 300, new Set([id("ore")]))).toBe(roof);
  expect(scrap.find(cl, home, 300, new Set([id("silica_pearls")]))).toBeUndefined();
  expect(scrap.find(cl, home, 10, new Set([id("crystal")]))).toBeUndefined();
  expect(scrap.any(cl, home, new Set([id("crystal")]))).toBe(true);
  c.h.host.shutdown();
});

test("He takes a wreck apart with his pick and brings what it gave home to a box", () => {
  const { c, h, ada, box, trip, items } = street();
  const car = c.refs[0]!;
  const end = trip(new Set([id("crystal"), id("oil")]));
  expect(end).toMatchObject({ kind: "done", words: "Salvaged 1 wreck" });
  // Its fittings gave the crystal and its cabin and engine the oil. The shell that is left has neither, and he leaves it.
  expect(c.id(car)).toBe("core:zzzzzzzwreck_compact_abandoned_shell");
  const got = (name: string) => items.inv(box).total(id(name)) + count(h, ada, "core:" + name);
  expect(["crystal", "oil", "electronics", "polymer", "gasoline", "ingot", "ore"].map(got)).toEqual([4, 4, 6, 10, 4, 6, 0]);
  // What he came for is in the box, and none of it is still on him.
  expect([items.inv(box).total(id("crystal")), count(h, ada, "core:crystal")]).toEqual([4, 0]);
  // With nothing asked for he takes no wreck apart.
  expect(trip(new Set())).toMatchObject({ kind: "done" });
  expect(c.id(c.refs[1]!)).not.toBe("");
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});
