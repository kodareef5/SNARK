import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import { V_OXYGEN } from "../../shared/sim/vitals.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { proving } from "../kit/places.ts";
import { camp, id } from "../kit/kit.ts";

import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { suitUp } from "../fixtures/led-suit.ts";
import { geography } from "../../server/ee/geography.ts";
import { place, settlements } from "../../server/ee/settlement.ts";

// Two beds on the floor of an eight-metre-deep bay.
function bay() {
  const heights = Uint16Array.from({ length: 257 ** 2 }, (_, i) =>
    (32 - Math.min(9, Math.max(0, (i % 257) - 73))) * 256);
  const nodes = [{ kinds: ["core:clam"], first: Uint32Array.from({ length: 65 }, (_, i) => i > 34 ? 2 : 0),
    kind: new Uint8Array(2), yaw: new Uint16Array(2), x: Uint16Array.of(40 * 1024, 52 * 1024), z: Uint16Array.of(3 * 1024, 3 * 1024) }];
  return { map: writeMap(flatMap(8, { heights, seaLevel: -1, nodes })), at: () => ({ x: 141, z: 256 }) };
}

function coast(place = proving()) {
  const home = { x: 141, z: 256 };
  const { h, ada, me } = camp({ place, at: home, host: { startingCreatures: 0 } });
  const c = h.client(ada)!, { items, fixtures, led } = h.host, { clams } = h.host.ee.work!.production;
  me.own(EE).site = { tier: "stone", finished: "stone", ...home, boxes: [] };
  const kind = id("storage_large"), x = home.x - 3;
  const box = fixtures.ensure(h.world.structs.add(kind, x, h.world.hf.heightAt(x, home.z) + h.reg.halfY[kind]!, home.z, 0, me.team, 2000));
  const task: ProductionTask = { mode: "works", item: id("clam"), amount: 1, plan: 0, autopilot: true, anchor: home };
  h.run(300);
  return { h, ada, me, home, c, box, items, led, task, clams };
}

for (const rate of [1, 50]) test(`a shallow clam is picked with the use ray, then the pearls go home at ${rate}x`, () => {
  const { h, me, home, c, box, items, led, task, clams } = coast();
  expect(h.host.rules.assign("HarvestAmountMultiplier", String(rate), "console")).toBe("");
  items.mint(me, id("silica_pearls"), 7);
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
  for (let i = 0; i < inv.bag; i++) inv.set(i, id("fiber"), 1, 0, 0, 0);
  expect(clams.any(c, home)).toBe(false);
  h.host.shutdown();
});

test("a sound helmet brings several shells home in one trip, including a deep dive", () => {
  const { h, ada, me, c, box, items, led, task, clams } = coast(bay());
  suitUp(h, ada);
  const sea = geography(h.world);
  for (let i = 0; i < 20 && !sea.complete; i++) { clams.chart(); h.run(100); }
  expect(sea.clams.map(b => b.depth)).toEqual([8, 8]);
  task.amount = 24;
  let bottom = 0;
  let complete = false;
  for (let i = 0; i < 1500; i++) {
    if (!led.has(c)) expect(led.take(c)).toBe("");
    const step = h.host.ee.work!.production.next(c, task);
    bottom = Math.min(bottom, h.world.ents.y[c.ent]!);
    if (step.kind === "go") {
      expect(led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, fly: step.fly !== false })).toBe("");
      for (let j = 0; j < 600 && led.progress(c) !== null; j++) h.run(100);
    } else if (step.kind === "wait") h.run(Math.max(100, ((step.wake ?? 0) - h.world.tick) * 1000 / TICK_RATE));
    else {
      expect(step.kind).toBe("done");
      complete = true;
      break;
    }
  }
  expect(complete).toBe(true);
  expect(bottom).toBeLessThan(-7);
  expect(items.inv(box).total(id("silica_pearls"))).toBeGreaterThanOrEqual(4);
  expect(items.inv(me).total(id("silica_pearls"))).toBe(0);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A saved camp over the original landing sends the next dive to a clear bank", () => {
  const { h, ada, me, c, task, clams, home } = coast(bay());
  try {
    suitUp(h, ada);
    const chart = geography(h.world);
    for (let i = 0; i < 20 && !chart.complete; i++) { clams.chart(); h.run(100); }
    const site = place(h.world, "shore", "resource", home.x, home.z);
    site.camp = { key: "field-camp", ...home, ox: 0, oy: 0, oz: 0, yaw: 0, fit: 5, shell: true, done: true };
    expect(settlements.replace(me, [site])).toBeTrue();
    const step = clams.step(c, me, task);
    expect(step.kind).toBe("go");
    if (step.kind !== "go") throw new Error(step.words);
    expect(Math.hypot(step.x - home.x, step.z - home.z)).toBeGreaterThanOrEqual(10);
    const { hf } = h.world, y = hf.heightAt(step.x, step.z);
    expect(hf.waterTop(step.x, y, step.z)).toBeLessThanOrEqual(y);
  } finally { h.host.shutdown(); }
});

test("An isolated first shell still wins over a shoal twice as far from home", () => {
  const { h } = coast(bay());
  try {
    const chart = geography(h.world);
    for (let i = 0; i < 20 && !chart.complete; i++) { h.host.ee.work!.production.clams.chart(); h.run(100); }
    const a = chart.clams[0]!;
    const home = { x: a.x + 10000, z: a.z };
    chart.clams.push({ ...a, key: a.key + 100000, x: a.x + 4700 });
    expect(chart.route(home, () => true)[0]!.x).toBe(a.x + 4700);
  } finally { h.host.shutdown(); }
});
