import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { homeBox } from "../fixtures/wood-run.ts";
import { COMP_CAST } from "../../server/cast/mark.ts";
import type { CarTrip } from "../../server/ee/cars.ts";
import { LOOT_TAG } from "../../server/loot.ts";
import { ground } from "../fixtures/led-suit.ts";
import { camp, id, until } from "../kit/kit.ts";

function street(mode: CarTrip["mode"]) {
  const made = camp({ place: ground([]), host: { wild: false } });
  const { h, ada } = made, { host, world } = h, { led, records } = host;
  const c = h.client(ada)!, cars = host.ee.work!.trips.cars;
  const t: CarTrip = { mode, x: 128, z: 125, until: world.tick + 3000 };
  const car = host.spawnVehicle("core:compact", 128, 50, 0, 0, { origin: "test/street" });
  const rec = records.byPid.get(world.ents.pid[car]!)!;
  h.run(500);
  expect(led.take(c)).toBe("");
  const walk = () => {
    const go = cars.step(c, t);
    if (go.kind !== "go") throw new Error(go.words);
    expect(led.go(c, go.x, go.y, go.z, { fly: false, run: true, reach: go.reach })).toBe("");
    expect(until(h, () => !led.has(c), 6)).toBe(true);
    expect(led.take(c)).toBe("");
    return cars.step(c, t);
  };
  return { ...made, c, cars, t, car, rec, walk };
}

test("A garage order walks home after parking the last car", () => {
  const { h, ada, me } = camp({ place: ground([]), host: { wild: false } });
  try {
    homeBox(h, ada, { x: 128, z: 125 });
    const car = h.host.spawnVehicle("core:compact", 128, 50, 0, 0, { origin: "test/street" });
    h.run(500);
    expect(h.say(ada, "ee collect cars")[0]).toContain("Starting");
    expect(until(h, () => !me.own(EE).leading, 60)).toBe(true);
    const { ents } = h.world, e = h.client(ada)!.ent;
    expect(ents.z[car]!).toBeGreaterThan(93);
    expect(Math.hypot(ents.x[e]! - 128, ents.z[e]! - 125)).toBeLessThan(6);
    expect(h.client(ada)!.drive).toBe(-1);
  } finally {
    h.host.shutdown();
  }
});

test("A car search rolls and takes supplies without claiming the car", () => {
  const { h, me, c, rec, walk } = street("cars");
  try {
    const { items, urban } = h.host;
    expect(items.mint(rec, id("fiber"), 5)).toBe(5);
    expect(rec.extra.has(LOOT_TAG)).toBe(true);
    expect(walk().kind).toBe("done");
    expect(items.inv(me).total(id("fiber"))).toBeGreaterThanOrEqual(5);
    expect(rec.extra.has(LOOT_TAG)).toBe(false);
    expect(c.open).toBe(0);
    expect(rec.team).toBe(0);
    expect(rec.claim).toBeNull();
    expect(urban.occupancy.pending(c.pid)).toBeFalsy();
  } finally {
    h.host.shutdown();
  }
});

test("A garage trip claims, drives and parks an unowned car by home", () => {
  const { h, me, c, rec, walk, t, car, cars } = street("garage");
  try {
    expect(walk().kind).toBe("wait");
    expect(until(h, () => c.drive === car, 4)).toBe(true);
    expect(rec.team).toBe(me.team);
    expect(until(h, () => !h.host.led.riding(c), 30)).toBe(true);
    const { ents } = h.world;
    expect(c.drive).toBe(-1);
    expect(h.host.urban.parked(car)).toBe(true);
    expect(Math.hypot(ents.x[car]! - t.x, ents.z[car]! - t.z)).toBeLessThan(20);
    expect(cars.step(c, t).kind).toBe("done");
    expect(t.parked).toBe(1);
  } finally {
    h.host.shutdown();
  }
});

test("A driver checks ownership again while opening the door", () => {
  const { h, c, me, rec, walk, car } = street("garage");
  try {
    expect(walk().kind).toBe("wait");
    expect(h.host.urban.occupancy.pending(c.pid)?.host).toBe(rec.pid);
    rec.team = me.team + 12;
    h.world.ents.setTeam(car, rec.team);
    h.run(2300);
    expect(rec.team).toBe(me.team + 12);
    expect(c.drive).toBe(-1);
    expect(h.host.led.riding(c)).toBe(false);
    expect(c.led?.collect).toBeUndefined();
  } finally {
    h.host.shutdown();
  }
});

test("Cancelling a garage trip at the door leaves the car unclaimed", () => {
  const { h, c, rec, walk, t, cars } = street("garage");
  try {
    expect(walk().kind).toBe("wait");
    expect(h.host.urban.occupancy.pending(c.pid)?.host).toBe(rec.pid);
    cars.cancel(c, t);
    h.run(2300);
    expect(rec.team).toBe(0);
    expect(c.drive).toBe(-1);
    expect(c.led?.collect).toBeUndefined();
    expect(h.host.urban.occupancy.pending(c.pid)).toBeFalsy();
  } finally {
    h.host.shutdown();
  }
});

test("A cancellation underway brakes before leaving the driver's seat", () => {
  const { h, c, me, rec, walk, t, car, cars } = street("garage");
  try {
    expect(walk().kind).toBe("wait");
    const { ents } = h.world;
    expect(until(h, () => ents.z[car]! > 58, 5)).toBe(true);
    cars.cancel(c, t);
    expect(c.drive).toBe(car);
    expect(until(h, () => !h.host.led.riding(c), 6)).toBe(true);
    expect(c.drive).toBe(-1);
    expect(rec.team).toBe(me.team);
    expect(h.host.urban.parked(car)).toBe(true);
    expect(ents.z[car]!).toBeLessThan(104);
  } finally {
    h.host.shutdown();
  }
});

test("A garage trip passes over traffic, claims, owned and broken cars", () => {
  const { h, me, rec, cars, t, c, car } = street("garage");
  try {
    const { ents } = h.world;
    rec.extra.set(COMP_CAST, new Uint8Array(1));
    expect(cars.step(c, t).kind).toBe("blocked");
    rec.extra.delete(COMP_CAST);
    rec.team = me.team;
    ents.setTeam(car, me.team);
    expect(cars.step(c, t).kind).toBe("blocked");
    rec.team = 0;
    ents.setTeam(car, 0);
    rec.claim = { driven: 5, from: 1, taken: 3 };
    expect(cars.step(c, t).kind).toBe("blocked");
    rec.claim = null;
    ents.vz[car] = 2;
    expect(cars.step(c, t).kind).toBe("blocked");
    ents.vz[car] = 0;
    ents.fuel[ents.vrow[car]!] = 0;
    expect(cars.step(c, t).kind).toBe("blocked");
    expect(cars.step(c, { ...t, mode: "cars" }).kind).toBe("go");
    expect(rec.extra.has(LOOT_TAG)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("An empty hold sends the scavenger to another street car", () => {
  const { h, c, rec, t, cars } = street("cars");
  try {
    rec.extra.delete(LOOT_TAG);
    h.host.items.mint(rec, id("fiber"), 1);
    const next = h.host.spawnVehicle("core:compact", 128, 70, 0, 0, { origin: "test/next" });
    expect(cars.step(c, t).kind).toBe("go");
    expect(t.target).toBe(rec.pid);
    h.host.items.burnItem(rec, id("fiber"), 1);
    expect(cars.step(c, t).kind).toBe("go");
    expect(t.target).toBe(h.world.ents.pid[next]!);
    expect(c.open).toBe(0);
    expect(rec.team).toBe(0);
  } finally {
    h.host.shutdown();
  }
});

test("The scavenger leaves excess weight in the hold and closes it", () => {
  const { h, c, me, rec, walk } = street("cars");
  try {
    rec.extra.delete(LOOT_TAG);
    const { items } = h.host, stone = id("stone"), bag = items.inv(me);
    const limit = .9 * me.carryWeight![1], before = bag.total(stone);
    const added = items.mint(rec, stone, Math.ceil(limit / items.table.weight[stone]!) + 20);
    expect(walk().kind).toBe("done");
    const kept = items.inv(rec).total(stone);
    expect(kept).toBeGreaterThan(0);
    expect(bag.total(stone) + kept).toBe(added + before);
    expect(bag.weight(items.table)).toBeLessThanOrEqual(limit);
    expect(c.open).toBe(0);
  } finally {
    h.host.shutdown();
  }
});

import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { collection, firsts, wish } from "../../server/ee/catalogue.ts";
import { caughtBy } from "../../server/ee/ownership.ts";

test("A requested public car is driven, kept by its collector and returned to home storage", () => {
  const { h, ada, me } = camp({ place: ground([]), host: { wild: false } });
  try {
    const { box } = homeBox(h, ada, { x: 128, z: 125 });
    const st = me.own(EE), { items, ee, records } = h.host, c = h.client(ada)!;
    Object.assign(st, { site: { tier: "stone", finished: "stone", x: 128, z: 125, boxes: [box.pid] }, policy: { ...EE_DEFAULTS } });
    items.mint(box, id("soul_ball"), 1);
    const e = h.host.spawnVehicle("core:compact", 128, 50, 0, 0, { origin: "test/street" });
    const rec = records.byPid.get(h.world.ents.pid[e]!)!;
    items.mint(rec, id("fiber"), 7);
    h.run(500);
    expect(h.say(ada, "ee fetch compact")[0]).toContain("compact");
    expect(wish(me)).toBe("core:compact");
    const work = ee.work!;
    expect(work.trips.collect(c, st)).toBeUndefined();
    st.policy!.car = true;
    const trip = work.trips.collect(c, st)!;
    expect(trip?.collection).toBe("requested");
    expect(work.depart(c, trip)).toBe("");
    expect(until(h, () => c.drive === e, 40)).toBe(true);
    expect(until(h, () => !st.leading, 90)).toBe(true);
    expect(st.note).toBe("Stored the car at home");
    expect(rec.stored).toBeGreaterThan(0);
    expect(rec.part(caughtBy)?.pid).toBe(me.pid);
    expect(items.inv(me).total(id("fiber"))).toBeGreaterThanOrEqual(7);
    expect(items.inv(box).total(id("soul_ball_full"))).toBe(1);
    expect(work.production.collector.balls(me, items.inv(box))).toHaveLength(1);
    expect(firsts.list(me)[0]?.kind).toBe("core:compact");
    expect(wish(me)).toBeUndefined();
    expect(collection(h.world, me, st.site, [])?.pages).toBeGreaterThan(0);
  } finally { h.host.shutdown(); }
});

test("A collection trip never boards with cargo it cannot take or without a real ball", () => {
  const { h, rec, me, walk, car, c, cars, t } = street("collection");
  try {
    h.host.items.mint(rec, id("stone"), 800);
    expect(walk().kind).toBe("blocked");
    h.host.items.mint(me, id("soul_ball"), 1);
    expect(cars.step(c, t).kind).toBe("blocked");
    expect(h.host.items.inv(rec).total(id("stone"))).toBeGreaterThan(0);
    expect(rec.team).toBe(0);
    expect(h.host.urban.parked(car)).toBe(true);
  } finally { h.host.shutdown(); }
});
