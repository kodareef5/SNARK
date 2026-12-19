import { expect, test } from "bun:test";
import { geography } from "../../server/ee/geography.ts";
import { EE } from "../../server/ee/ee.ts";
import type { ProductionStep, ProductionTask } from "../../server/ee/production.ts";
import { generatorPearls, networkBill } from "../../server/ee/industry.ts";
import { JET_CUIRASS } from "../../shared/sim/character.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { city } from "../fixtures/city.ts";
import type { Assignment } from "../../server/ee/work.ts";
import { recent } from "../../server/ee/voyage.ts";
import { count, id, pos, put, record, survivor, until } from "../kit/kit.ts";

const NO_WAY = "he found no way there";

/** A street with a car that still has all of it, and one on its roof that has only its body left. Home is up the street. */
function street(bus = false) {
  const c = city([{ kind: "core:compact_abandoned_beige", x: 120, z: 120 }, { kind: "core:compact_abandoned_roof_black", x: 104, z: 112 },
    ...bus ? [{ kind: "core:zzzzroad_bus_abandoned", x: 133, z: 120 }] : []]);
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

test("A suited builder can bring crystal from the next district when nearby wrecks run out", () => {
  const { c, cl, home, h, me, scrap } = street(true);
  try {
    const map = geography(h.world), want = new Set([id("crystal")]);
    map.wrecks.push(c.refs[2]!);
    map.complete = true;
    expect(scrap.find(cl, home, 10, want)).toBeUndefined();
    h.world.ents.jetGear[cl.ent] = JET_CUIRASS;
    expect(scrap.find(cl, home, 10, want)).toBe(c.refs[2]!);
    expect(scrap.find(cl, home, 30, want)).toBe(c.refs[0]!);
    me.own(EE).policy = { ...EE_DEFAULTS, suit: false };
    expect(scrap.find(cl, home, 10, want)).toBeUndefined();
  } finally { h.host.shutdown(); }
});

test("A dry home gets pearls from a bus past the compact, and stops stocking them at twelve", () => {
  const { c, cl, home, h, box, items, trip } = street(true);
  const pearl = id("silica_pearls"), industry = h.host.ee.work!.production.industry;
  const map = geography(h.world);
  expect(industry.plan(cl, home, true).scrap.has(pearl)).toBe(false);
  map.complete = true;
  map.wrecks.push(c.refs[2]!);
  const need = () => industry.plan(cl, home, true).scrap.get(pearl);
  expect(need()).toBe(12);
  items.mint(box, pearl, 9);
  expect(need()).toBe(3);
  expect(industry.scrap.find(cl, home, 10, new Set([pearl]))).toBe(c.refs[2]!);
  expect(trip(new Set([pearl])).kind).toBe("done");
  expect(c.id(c.refs[0]!)).toBe("core:compact_abandoned_beige");
  expect(items.inv(box).total(pearl)).toBe(12);
  expect(need()).toBeUndefined();
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("The two sites share one element and electronics bill, including work in progress", () => {
  const { h } = street();
  try {
    const have = new Map<number, number>(), making = new Map<number, number>();
    const bill = (pads = 1) => networkBill(h.reg, have, making, 2, pads);
    expect(bill().get(id("silica_pearls"))).toBe(7120);
    expect(bill(2).get(id("silica_pearls"))).toBe(13220);
    expect(bill().get(id("crystal"))).toBe(4300);
    have.set(id("electronics"), 332);
    expect(bill().get(id("silica_pearls"))).toBe(6124);
    making.set(id("element"), 100);
    expect(bill().get(id("silica_pearls"))).toBe(2124);
    have.set(id("piece_teleporter_large"), 1);
    making.set(id("piece_tek_generator"), 2);
    expect(bill().size).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a generator reserve credits finished components, the queue and the generator itself", () => {
  const { h } = street();
  try {
    const have = new Map<number, number>(), making = new Map<number, number>();
    const left = () => generatorPearls(h.reg, have, making);
    expect(left()).toBe(510);
    have.set(id("element"), 10);
    expect(left()).toBe(110);
    making.set(id("electronics"), 25);
    expect(left()).toBe(35);
    have.set(id("silica_pearls"), 40);
    expect(left()).toBe(0);
    have.clear();
    making.set(id("piece_tek_generator"), 1);
    expect(left()).toBe(0);
  } finally { h.host.shutdown(); }
});

test("the dry reserve waits for a mature workshop and respects the travel setting", () => {
  const { c, cl, home, me, h, box, items } = street(true);
  try {
    const state = me.own(EE), map = geography(h.world), smithy = id("smithy");
    map.complete = true;
    map.wrecks.push(c.refs[2]!);
    state.active = true;
    h.host.fixtures.ensure(h.world.structs.add(smithy, home.x + 4, h.reg.halfY[smithy]!, home.z, 0, me.team, 2000));
    const pearl = id("silica_pearls");
    items.mint(box, pearl, 12);
    const plan = () => h.host.ee.work!.production.industry.plan(cl, home, true);
    expect(plan().powerStock).toBeFalsy();
    h.world.tick += 3601 * TICK_RATE;
    const mature = plan();
    expect(mature.powerStock).toBe(true);
    expect(mature.scrap.get(pearl)).toBe(498);
    state.policy = { ...EE_DEFAULTS, teleport: false };
    expect(plan().powerStock).toBeFalsy();
    expect(plan().scrap.has(pearl)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("A polymer trip describes its wreck, useful oil and remaining rungs", () => {
  const { c, h, cl, home, scrap } = street();
  try {
    const route = scrap.route(cl, home, new Map([[id("oil"), 10], [id("polymer"), 25]]), id("polymer"))!;
    expect(route.ref).toBe(c.refs[0]!);
    expect(route.where).not.toEqual(home);
    expect(route.want).toEqual([["core:polymer", 25], ["core:oil", 10]]);
    expect(route.expected).toContainEqual(["core:polymer", 10]);
    expect(route.expected).toContainEqual(["core:oil", 4]);
  } finally { h.host.shutdown(); }
});

test("He tries other sides of a wreck and leaves blocked wrecks for later", () => {
  const { c, h, me, cl, home, scrap } = street();
  try {
    const want = new Set([id("crystal")]), car = c.refs[0]!;
    const task: ProductionTask = { mode: "works", item: id("crystal"), amount: 1, plan: 0, autopilot: true, anchor: home };
    const next = (): ProductionStep => {
      let step = scrap.step(cl, me, task, want);
      for (let i = 0; i < 3 && step.kind === "wait"; i++) step = scrap.step(cl, me, task, want);
      return step;
    };
    const places = new Set<string>();
    let step = next();
    for (; step.kind === "go" && step.words === "Going to a wreck"; step = next()) {
      expect(step.missed!("he was stopped at a fence")).toBe(false);
      places.add(step.x.toFixed(1) + "," + step.z.toFixed(1));
      expect(step.missed!(NO_WAY)).toBe(true);
      expect(places.size).toBeLessThanOrEqual(8);
    }
    expect(places.size).toBeGreaterThan(4);
    // The nearest wreck is the first choice of the next trip, so it is not offered again until it has rested.
    expect(step).toMatchObject({ kind: "blocked", words: "No wreck I could work" });
    expect([scrap.find(cl, home, 300, want), scrap.any(cl, home, want)]).toEqual([undefined, false]);
    h.world.tick += 1801 * TICK_RATE;
    expect(scrap.find(cl, home, 300, want)).toBe(car);
  } finally { h.host.shutdown(); }
});

test("He changes sides on one trip and keeps credit for an interrupted haul", () => {
  const { h, ada, me, cl, home, items } = street();
  const { led } = h.host, work = h.host.ee.work!, st = me.own(EE), real = led.go.bind(led);
  try {
    const where = { x: 120, z: 120 }, wreckWalks: string[] = [];
    const salvage = (): Assignment => ({ mode: "make", auto: "salvage", label: "Salvaging", ...home, item: "core:crystal", amount: 4,
      task: { mode: "works", item: id("crystal"), amount: 4, plan: 0, autopilot: true, anchor: home },
      voyage: { where, want: [["core:crystal", 4]], expected: [["core:crystal", 4]], work: 45, unload: 15 } } as Assignment);
    // The way-finder refuses the first two sides he asks for.
    led.go = ((...a: Parameters<typeof real>) => {
      const side = a[1].toFixed(1) + "," + a[3].toFixed(1);
      if (Math.hypot(a[1] - where.x, a[3] - where.z) < 5 && !wreckWalks.includes(side)) wreckWalks.push(side);
      return wreckWalks.indexOf(side) === 0 || wreckWalks.indexOf(side) === 1 ? NO_WAY : real(...a);
    }) as typeof led.go;
    h.host.ee.work!.production.industry.plan = (() => ({ scrap: new Map([[id("crystal"), 4]]), steps: [], stations: new Map(), wild: new Map(), fetch: [] })) as never;
    h.say(ada, "ee auto");
    const order = salvage();
    st.queue.splice(0, Infinity, order);
    expect(until(h, () => count(h, ada, "crystal") > 0, 40)).toBe(true);
    expect(st.queue[0]).toBe(order);
    expect(wreckWalks.length).toBeGreaterThanOrEqual(3);

    const pilot = work.pilot, memory = () => pilot["memory"](st), now = () => pilot["time"]();
    const finish = (start: number, why?: string) => {
      const a = salvage();
      pilot["departed"].set(a, { tick: h.world.tick - 100 * TICK_RATE, counts: [start] });
      pilot.finish(cl, st, a, why);
      return recent(h.world, me, where, "salvage", "core:crystal")!;
    };
    // He stands far from home with the crystal on him.
    put(h, ada, { x: home.x, z: home.z + 100 });
    items.mint(me, id("crystal"), 10);
    const held = count(h, ada, "crystal");
    expect(finish(held - 10, NO_WAY)).toMatchObject({ state: "success", amount: 10, misses: 0 });
    expect(memory().barred("salvage", now())).toBe(false);
    expect(finish(held, NO_WAY)).toMatchObject({ state: "access", misses: 1 });
    expect(memory().barred("salvage", now())).toBe(true);
    // The home is still as short of other things as it was: that is no judgement on this trip.
    expect(finish(held - 10)).toMatchObject({ state: "success", misses: 0 });
    expect(memory().barred("salvage", now())).toBe(false);
  } finally { led.go = real; h.host.shutdown(); }
});
