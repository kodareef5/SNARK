import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import { V_OXYGEN } from "../../shared/sim/vitals.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { proving } from "../kit/places.ts";
import { camp, id } from "../kit/kit.ts";

function coast() {
  const home = { x: 141, z: 256 };
  const { h, ada, me } = camp({ place: proving(), at: home, host: { startingCreatures: 0 } });
  const c = h.client(ada)!, { items, fixtures, led } = h.host, { clams } = h.host.ee.work!.production;
  me.own(EE).site = { tier: "stone", finished: "stone", ...home, boxes: [] };
  const kind = id("storage_large"), x = home.x - 3;
  const box = fixtures.ensure(h.world.structs.add(kind, x, h.world.hf.heightAt(x, home.z) + h.reg.halfY[kind]!, home.z, 0, me.team, 2000));
  const task: ProductionTask = { mode: "works", item: id("clam"), amount: 1, plan: 0, autopilot: true, anchor: home };
  h.run(300);
  return { h, ada, me, home, c, box, items, led, task, clams };
}

for (const rate of [1, 50]) test(`a shallow clam is picked with the use ray, then the pearls and chitin go home at ${rate}x`, () => {
  const { h, me, home, c, box, items, led, task, clams } = coast();
  expect(h.host.rules.assign("HarvestAmountMultiplier", String(rate), "console")).toBe("");
  items.mint(me, id("silica_pearls"), 7);
  items.mint(me, id("chitin"), 6);
  expect(clams.any(c, home)).toBe(true);
  let complete = false;
  for (let i = 0; i < 30; i++) {
    if (!led.has(c)) expect(led.take(c)).toBe("");
    const step = h.host.ee.work!.production.next(c, task);
    if (step.kind === "go") {
      expect(led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, fly: step.fly !== false })).toBe("");
      for (let j = 0; j < 80 && led.progress(c) !== null; j++) h.run(100);
    } else if (step.kind === "wait") h.run(Math.max(100, ((step.wake ?? 0) - h.world.tick) * 1000 / TICK_RATE));
    else {
      expect(step.kind).toBe("done");
      complete = true;
      break;
    }
  }
  expect(complete).toBe(true);
  const stored = items.inv(box).total(id("silica_pearls"));
  expect(stored).toBeGreaterThanOrEqual(2 * rate);
  expect(stored).toBeLessThanOrEqual(4 * rate);
  expect(items.inv(me).total(id("silica_pearls"))).toBe(7);
  expect(items.inv(box).total(id("chitin"))).toBe(rate);
  expect(items.inv(me).total(id("chitin"))).toBe(6);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("he skips a bed across deep water or when low on air", () => {
  const { h, c, me, home, clams } = coast();
  expect(clams.any(c, { x: 209, z: 256 })).toBe(false);
  me.vitals!.value[V_OXYGEN] = 0;
  me.vitals!.rate[V_OXYGEN] = 0;
  expect(clams.any(c, home)).toBe(false);
  h.host.shutdown();
});

test("he leaves the clam alone when the store has no room", () => {
  const { h, c, home, clams, box, items } = coast();
  const inv = items.inv(box);
  for (let i = 0; i < inv.bag - 1; i++) inv.set(i, id("fiber"), 1, 0, 0, 0);
  // Both goods need their own slot.
  expect(clams.any(c, home)).toBe(false);
  inv.set(inv.bag - 1, id("fiber"), 1, 0, 0, 0);
  expect(clams.any(c, home)).toBe(false);
  h.host.shutdown();
});
