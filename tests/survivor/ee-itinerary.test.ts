import { expect, test } from "bun:test";
import { camp, id } from "../kit/kit.ts";
import { surveyNearby, visited, atlas, REGION } from "../../server/ee/atlas.ts";
import { goals, observeGoals, reserveFor } from "../../server/ee/goals.ts";
import { order } from "../../server/ee/guide.ts";
import { estimate, rankTrips, type Candidate } from "../../server/ee/itinerary.ts";

test("The long project reserves only its last bottleneck and can lend it to a capacity upgrade", () => {
  const stock = new Map([[3, 100]]), lacks = new Map([[3, 80]]);
  const request = { away: 2, lacks }, scarce = new Set([3]);
  expect(reserveFor(request, stock, false, scarce)).toEqual([[3, 30]]);
  expect(reserveFor(request, stock, true, scarce)).toEqual([]);
  lacks.set(6, 1);
  expect(reserveFor(request, stock, false, scarce)).toEqual([]);
  expect(stock.get(3)).toBe(100);
});

test("A proven pocket of pearls that helps two projects beats an equal chance to wander", () => {
  const { h, me, at } = camp({ host: { wild: false } });
  try {
    const w = h.world, good = id("silica_pearls"), records = h.host.records;
    const lacks = new Map([[good, 50]]);
    observeGoals(w, records, me, [{ key: "camp", item: id("electronics"), lacks, away: 20 }, { key: "pad", item: id("stone"), lacks, away: 90 }]);
    order(me, w.mapHash, "first pad", at);
    for (const amount of [100, 200]) visited(w, records, me, at.x, at.z, { item: "core:silica_pearls", amount });
    const bid = (key: string): Candidate => ({ key, when: "test", purpose: "supply", remaining: 1, action: { mode: "trip", label: key, x: at.x, z: at.z } });
    const a = bid("clams"), b = bid("scout"), fire = { ...bid("works"), purpose: "prerequisite" as const };
    const choices = [b, a, fire];
    rankTrips(w, me, at, at, choices, true);
    expect(a.estimate).toMatchObject({ first: true, amount: 150, projects: 2, chance: 1 });
    expect(choices).toEqual([fire, a, b]);
    a.action.destination = { x: 5000, z: 1000 };
    const far = estimate(me, w, at, at, a, goals.list(me), true);
    expect(far.minutes).toBeGreaterThan(12);
    expect(far.amount).toBe(1);
    expect(far.chance).toBeLessThan(.03);
  } finally { h.host.shutdown(); }
});

import { workshopBill, roomForDelivery } from "../../server/ee/round.ts";

test("a station bill responds to new work but not to the same stops in another order or speculative tidying", () => {
  const { h, me } = camp({ host: { wild: false } });
  try {
    const make = { kind: "craft" as const, item: id("fiber"), station: me, runs: 1 };
    const light = { kind: "light" as const, station: me };
    const look = { steps: [make, light], chores: 1, goalSteps: 1 };
    const key = workshopBill(look);
    expect(key).toBe(workshopBill({ ...look, steps: [light, make, light] }));
    make.runs++;
    expect(key).not.toBe(workshopBill(look));
    expect(workshopBill({ ...look, goalSteps: 0, chores: 0 })).toBe("");
  } finally { h.host.shutdown(); }
});

test("Equipment outside the pack never crowds out a station delivery", () => {
  const bag = { bag: 40, item: new Uint16Array(54).fill(1) };
  bag.item.fill(0, 35, 40);
  expect(roomForDelivery(bag)).toBeTrue();
  bag.item[35] = 1;
  expect(roomForDelivery(bag)).toBeFalse();
});

test("Spare scouting picks dry unvisited land, respects exclusions and records no visit by planning", () => {
  const { h, me } = camp({ host: { wild: false } });
  try {
    const w = { ...h.world, hf: { sizeX: REGION * 6, sizeZ: REGION * 6, heightAt: () => 1,
      waterTop: (x: number) => x > REGION * 3 ? 2 : 0 } } as unknown as typeof h.world;
    const home = { x: 2.5 * REGION, z: 2.5 * REGION };
    const ok = (x: number, z: number) => x > home.x || z > home.z;
    const first = surveyNearby(w, me, home, ok)!;
    expect(first).toEqual({ x: home.x, z: home.z + REGION });
    const post = { x: home.x + 50, z: home.z + REGION + 40 };
    const street = [home, { x: home.x + REGION, z: home.z }, { x: home.x - REGION, z: home.z }, post];
    expect(surveyNearby(w, me, home, ok, street)).toEqual(post);
    const farther = { x: home.x, z: home.z + 3.25 * REGION };
    expect(surveyNearby(w, me, home, ok, [farther])).toEqual(first);
    expect(surveyNearby(w, me, home, (_, z) => z > home.z + 3 * REGION, [farther])).toEqual(farther);
    expect(surveyNearby(w, me, home, (_, z) => z > home.z + 3 * REGION)).toBeUndefined();
    expect(atlas.list(me)).toHaveLength(0);
    visited(w, h.host.records, me, first.x, first.z);
    expect(surveyNearby(w, me, home, ok)).not.toEqual(first);
    expect(surveyNearby(w, me, home, ok, street)).not.toEqual(post);
    expect(surveyNearby(w, me, home, () => false)).toBeUndefined();
    expect(atlas.list(me)).toHaveLength(1);
  } finally { h.host.shutdown(); }
});

import { turnedBack, retracing } from "../../server/ee/atlas.ts";
import { TICK_RATE } from "../../shared/coords.ts";

test("A failed supply approach rests across jobs, leaving home and an alternate source available", () => {
  const { h, me, at } = camp({ host: { wild: false } });
  try {
    const w = h.world, records = h.host.records;
    const turn = (distance: number) => turnedBack(w, records, me, at.x + distance, at.z, at);
    const skipped = (distance: number, side = 0) => retracing(w, me, at, at.x + distance, at.z + side);
    turn(55);
    expect(skipped(800)).toBe(false);
    turn(1850);
    expect(skipped(1800)).toBe(true);
    expect(skipped(2200, 100)).toBe(true);
    expect(skipped(2200, 500)).toBe(false);
    expect(skipped(1200)).toBe(false);
    expect(skipped(10)).toBe(false);
    expect(skipped(-2000)).toBe(false);
    expect(retracing(w, me, { x: at.x + 1850, z: at.z }, at.x + 2400, at.z)).toBe(false);
    w.tick += 3600 * TICK_RATE;
    expect(skipped(2000)).toBe(false);
  } finally { h.host.shutdown(); }
});

import { EE } from "../../server/ee/ee.ts";

test("He remembers where a threat turned him back after he returns home", () => {
  // Miami, 2026-12-19: the trap's one trike in reach stood by a rex. He turned back there, walked home, and the job
  // failed at home, where a turn is not kept: thirteen minutes on he flew to the same trike, for eight hours.
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const c = h.client(ada)!, st = me.own(EE), pilot = h.host.ee.work!.pilot, home = { x: at.x - 400, z: at.z };
    st.active = true;
    st.site = { x: home.x, z: home.z, boxes: [], tier: "wood" } as typeof st.site;
    const beyond = { x: at.x + 40, z: at.z + 10 }, aside = { x: at.x, z: at.z + 600 };
    expect(h.host.ee.safeTrip(c, beyond.x, beyond.z, false)).toBe(true);
    // Not a trip's, or near home: nothing is kept.
    pilot.turnedAway(c, st, { auto: "works", mode: "make", label: "works", x: 0, z: 0 });
    expect(h.host.ee.safeTrip(c, beyond.x, beyond.z, false)).toBe(true);
    st.site = { ...st.site!, x: at.x - 100 };
    pilot.turnedAway(c, st, { auto: "trap", mode: "make", label: "trap", x: 0, z: 0 });
    st.site = { ...st.site!, x: home.x };
    expect(h.host.ee.safeTrip(c, beyond.x, beyond.z, false)).toBe(true);
    // The trap's, four hundred metres out: the place past it is not his to try again, another way is.
    pilot.turnedAway(c, st, { auto: "trap", mode: "make", label: "trap", x: 0, z: 0 });
    expect(h.host.ee.safeTrip(c, beyond.x, beyond.z, false)).toBe(false);
    expect(h.host.ee.safeTrip(c, aside.x, aside.z, false)).toBe(true);
    h.world.tick += 3600 * TICK_RATE;
    expect(h.host.ee.safeTrip(c, beyond.x, beyond.z, false)).toBe(true);
  } finally { h.host.shutdown(); }
});

import { compare, intent, prerequisite, type Purpose } from "../../server/ee/agenda.ts";

test("A fast optional trip cannot outrank recovery or the last achievable milestone", () => {
  const bid = (key: string, purpose: Purpose): Candidate => ({
    key, purpose, remaining: 1, action: { label: key, mode: "trip", x: 0, z: 0 }, when: key,
  });
  const bonus = { ...bid("street", "optional"), first: true, override: 999 };
  const build = bid("project", "finish"), store = bid("empty", "recover");
  expect([bonus, build, store].sort(compare)).toEqual([store, build, bonus]);
  build.action.mode = "settle";
  expect(prerequisite([build, store], build)).toBe(store);
});

test("Expedition supplies carry the waiting forge and actual intermediate through selection", () => {
  const { h, me } = camp({ host: { wild: false } });
  try {
    observeGoals(h.world, h.host.records, me, [{ key: "upgrade", item: id("piece_forge_industrial"), lacks: new Map([[id("chitin"), 2373]]), away: 30 }]);
    const goal = intent({ key: "works", purpose: "prerequisite", remaining: 1, when: "supplies",
      action: { label: "Stock", mode: "make", x: 0, z: 0 } }, goals.list(me),
      { production: { key: "core:round_shotgun", minimum: true, item: "core:round_pistol", amount: 12 } });
    expect(goal).toMatchObject({ project: "upgrade", via: "core:round_shotgun", result: "produce", item: "core:round_pistol", amount: 12 });
  } finally { h.host.shutdown(); }
});

import { recordVisit, recent, rested } from "../../server/ee/voyage.ts";
test("A salvage trip values its own cargo, accounts for misses and can use the short pad route", () => {
  const { h, me, at } = camp({ host: { wild: false } });
  try {
    const where = { x: at.x + 2000, z: at.z };
    const bid: Candidate = { key: "salvage", purpose: "supply", when: "test", remaining: 1, action: {
      mode: "make", label: "wrecks", x: at.x, z: at.z, item: "core:oil",
      voyage: { where, want: [["core:oil", 9]], expected: [["core:oil", 20]], work: 15, unload: 25 },
    } };
    const read = (pads = [] as typeof where[]) => estimate(me, h.world, at, at, bid, [], true, pads);
    expect(read().item).toBe("core:oil");
    expect(read().amount).toBe(20);
    expect(read().minutes).toBeGreaterThan(6);
    expect(read([at, where]).minutes).toBeLessThan(2);
    recordVisit(h.world, h.host.records, me, where, "salvage", "core:oil", 0, 30, "access");
    expect(read().amount).toBe(10);
    const last = () => recent(h.world, me, where, "salvage", "core:oil");
    expect(rested(h.world, last())).toBeFalse();
    h.world.tick += 3000;
    expect(rested(h.world, last())).toBeTrue();
    recordVisit(h.world, h.host.records, me, where, "salvage", "core:oil", 0, 120, "empty");
    expect(rested(h.world, last())).toBeFalse();
    recordVisit(h.world, h.host.records, me, where, "salvage", "core:oil", 80, 120, "success");
    visited(h.world, h.host.records, me, where.x, where.z);
    expect(last()).toMatchObject({ trips: 3, amount: 80, seconds: 270, misses: 0 });
  } finally { h.host.shutdown(); }
});
