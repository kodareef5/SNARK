// Sir. EE protects a led survivor, stores the load and tells the player what happened.
import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { covered } from "../../server/ee/senses.ts";
import { EE } from "../../server/ee/ee.ts";
import { JOB_WORK } from "../../server/ee/jobs.ts";
import { LINES, SAY_DOOR, SAY_HURT, SAY_NO_FOOD, SAY_SPENT, SAY_WELCOME, SAY_WELCOME_OVER, lineOf, tally } from "../../server/ee/lines.ts";
import { DOOR_THROUGH } from "../../server/led-doors.ts";
import { REJECT_KICKED } from "../../shared/net/protocol.ts";
import { V_FOOD, V_HEALTH, V_WATER } from "../../shared/sim/vitals.ts";
import { ground, suitedCamp, wall } from "../fixtures/led-suit.ts";
import { harvestRange } from "../fixtures/gather.ts";
import { listener } from "../fixtures/module.ts";
import type { Harness } from "../fixtures/net.ts";
import { ballast, boxOf, homeBox, hut, kindAt, said, told, woods } from "../fixtures/wood-run.ts";
import { camp, count, creature, id, pilot, pond, pos, put, record, survivor, tame, until, yard } from "../kit/kit.ts";

const ways = (occasion: number, word = ""): string[] => LINES[occasion]!.map((_, at) => lineOf(occasion, at, word));
/** The share of a vital a survivor has, and that share set. */
const share = (h: Harness, s: ClientSession, vital: number): number => h.host.survival.value(record(h, s), vital) / (record(h, s).vitals!.max[vital]! / 1e6);
const setShare = (h: Harness, s: ClientSession, vital: number, to: number): void => h.host.survival.add(record(h, s), vital, (to - share(h, s, vital)) * (record(h, s).vitals!.max[vital]! / 1e6));

for (const walled of [false, true]) {
  test(`A roaming raptor leaves the worker alive with ${walled ? "a hut" : "an open box"}`, () => {
    const { h, ada, me, c, st, box } = woods({ off: walled ? 12 : 30, items: { hatchet: 5 } });
    if (walled) hut(h, me.team, box);
    h.say(ada, "ee wood");
    expect(until(h, () => st.job !== null, 5)).toBe(true);
    const at = pos(h, ada);
    creature(h, "raptor", { x: at.x + 4, z: at.z - 5 });
    h.run(10000);
    expect(h.host.care.unsafe(c, at.x, at.z)).toBe(true);
    expect(h.host.care.unsafe(c, at.x, at.z - 50)).toBe(true);
    h.run(290000);
    expect(st.leading).toBe(true);
    expect(c.ent).toBeGreaterThanOrEqual(0);
    expect(h.host.survival.value(me, V_HEALTH)).toBe(100);
    expect(st.trips).toBeGreaterThan(0);
    expect(h.host.items.audit()).toEqual([]);
    h.host.shutdown();
  });
}

test("A hunter already chasing the survivor loses her at home", () => {
  const { h, ada, me, c, st, box } = woods({ off: 12, items: { hatchet: 5 } });
  const door = hut(h, me.team, box);
  h.say(ada, "ee wood");
  expect(until(h, () => st.job !== null, 5)).toBe(true);
  const at = pos(h, ada);
  const raptor = creature(h, "raptor", { x: at.x + 4, z: at.z - 5 });
  h.host.creatures.mind.stay(raptor.e, h.world.tick);
  expect(until(h, () => h.host.creatures.mind.targetOf(raptor.e) === c.ent, 4)).toBe(true);
  expect(until(h, () => st.doing.startsWith("Sheltering"), 12)).toBe(true);
  expect([kindAt(h, door.door), h.host.creatures.mind.targetOf(raptor.e)]).toEqual([door.shut, -1]);
  expect(h.host.survival.value(me, V_HEALTH)).toBeGreaterThan(50);
  h.run(300000);
  expect(c.ent).toBeGreaterThanOrEqual(0);
  expect(st.leading).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("He waits inside a close hut until the trees are safe", () => {
  const { h, ada, me, c, st, box } = woods({ off: 12 });
  const door = hut(h, me.team, box);
  h.say(ada, "ee wood");
  const at = pos(h, ada);
  const raptor = creature(h, "raptor", { x: at.x + 4, z: at.z - 5 });
  h.host.creatures.mind.stay(raptor.e, h.world.tick + 12_000);
  expect(until(h, () => st.doing.startsWith("Sheltering"))).toBe(true);
  h.host.items.mint(box, id("meat_cooked"), 2);
  setShare(h, ada, V_FOOD, 0.2);
  h.run(300000);
  expect(share(h, ada, V_FOOD)).toBeGreaterThan(0.3);
  expect(boxOf(h, box).meat_cooked ?? 0).toBe(0);
  expect(c.open).toBe(0);
  const p = pos(h, ada);
  expect([st.leading, kindAt(h, door.door), h.host.care.busy(c)]).toEqual([true, door.shut, true]);
  expect(Math.hypot(p.x - box.x, p.z - box.z)).toBeLessThan(2.5);
  expect(h.host.care.unsafe(c, at.x, at.z)).toBe(true);
  expect(h.host.survival.value(me, V_HEALTH)).toBe(100);
  h.host.discardCreature(raptor.rec);
  expect(until(h, () => st.trips > 0, 180)).toBe(true);
  h.host.shutdown();
});

test("He sees a hunter before a bite, waits in shelter and takes up the job", () => {
  const { h, ada, me, c, st, box } = woods({ off: 30, rules: { SirEEStorageReach: 0 } });
  h.say(ada, "ee wood");
  const at = pos(h, ada), raptor = creature(h, "raptor", { x: at.x + 4, z: at.z - 5 });
  const health = h.host.survival.value(me, V_HEALTH);
  expect(until(h, () => h.host.care.busy(c), 3)).toBe(true);
  expect(h.host.survival.value(me, V_HEALTH)).toBe(health);
  expect([h.host.jobs.count, st.job, h.host.led.has(c), st.doing]).toEqual([0, null, true, "Danger nearby, retreating"]);
  h.host.discardCreature(raptor.rec);
  expect(until(h, () => st.doing.startsWith("Sheltering"))).toBe(true);
  expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(2.5);
  h.run(29000);
  expect([h.host.jobs.count, h.host.care.busy(c), h.host.led.has(c)]).toEqual([0, true, true]);
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK)).toBe(true);
  expect(h.host.care.busy(c)).toBe(false);
  h.host.combat.onHarm.emit(me, 3, null, pos(h, ada).x, pos(h, ada).z - 2);
  h.run(30000);
  expect([h.host.care.busy(c), h.host.led.has(c)]).toEqual([true, true]);
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK)).toBe(true);
  h.host.shutdown();
});

test("A blow interrupts a trip and a second blow resets the wait", () => {
  const { h, ada, me, at } = camp();
  const c = h.client(ada)!, st = () => h.host.ee.state(c)!;
  h.say(ada, `ee go ${at.x} ${at.z + 80}`);
  h.run(2000);
  h.host.survival.crushed(me, 10);
  h.run(500);
  expect([h.host.led.has(c), st().doing]).toEqual([true, `To ${Math.round(at.x)}, ${Math.round(at.z + 80)}`]);
  const from = pos(h, ada);
  h.host.combat.onHarm.emit(me, 4, null, from.x, from.z - 3);
  h.run(200);
  expect(ways(SAY_HURT, "clear of it")).toContain(said(ada).at(-1)!);
  expect(st().doing).toBe("Taking you clear: you were attacked");
  expect(until(h, () => st().doing.startsWith("Sheltering"), 40)).toBe(true);
  expect(Math.abs(pos(h, ada).x - from.x)).toBeLessThan(2);
  expect(pos(h, ada).z - from.z).toBeGreaterThan(57);
  expect(pos(h, ada).z - from.z).toBeLessThan(61);
  h.run(18000);
  const lines = said(ada).length;
  h.host.combat.onHarm.emit(me, 3, null, pos(h, ada).x + 3, pos(h, ada).z);
  expect(until(h, () => st().doing.startsWith("Sheltering"))).toBe(true);
  h.run(18000);
  expect([h.host.care.busy(c), said(ada).length]).toEqual([true, lines]);
  expect(until(h, () => !h.host.led.has(c), 45)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z - 80)).toBeLessThan(2.5);
});

test("He runs to a safe bed and lets a new order override shelter", () => {
  const { h, ada, me } = camp();
  const c = h.client(ada)!, st = () => h.host.ee.state(c)!;
  Object.assign(pilot(h, ada), { yaw: 0, pitch: -0.6 });
  h.run(200);
  expect(h.say(ada, "place sleeping_bag")[0]).toStartWith("placed ");
  const bed = h.host.beds.places(me, 2).find((p) => p.ref >= 0)!;
  h.say(ada, `ee go ${bed.x} ${bed.z - 40}`);
  expect(until(h, () => !h.host.led.has(c), 30)).toBe(true);
  h.say(ada, `ee go ${bed.x + 30} ${bed.z - 40}`);
  h.run(1000);
  h.host.combat.onHarm.emit(me, 4, null, pos(h, ada).x + 2, pos(h, ada).z);
  h.run(200);
  expect(st().doing).toBe("Taking you home: you were attacked");
  expect(until(h, () => st().doing.startsWith("Sheltering"))).toBe(true);
  expect(Math.hypot(pos(h, ada).x - bed.x, pos(h, ada).z - bed.z)).toBeLessThan(2.5);
  h.say(ada, `ee go ${bed.x + 15} ${bed.z}`);
  expect(h.host.care.busy(c)).toBe(false);
  expect(until(h, () => st().queue.length === 1, 8)).toBe(true);
  expect(st().queue[0]?.z).toBeCloseTo(bed.z - 40);
  h.say(ada, "ee cancel");
  expect(Math.hypot(pos(h, ada).x - bed.x - 15, pos(h, ada).z - bed.z)).toBeLessThan(2.5);
});

test("He feeds safe meals and seeks supplies only when food gets low", () => {
  const { h, ada, me, c, st } = woods({ off: 15, items: { hatchet: 2, spoiled_meat: 4, meat: 2, narcoberry: 3, meat_cooked: 3 } });
  h.say(ada, "ee wood");
  h.run(2000);
  const health = h.host.survival.value(me, V_HEALTH), carried = (): number[] => ["meat_cooked", "spoiled_meat", "meat", "narcoberry"].map((item) => count(h, ada, item));
  setShare(h, ada, V_FOOD, 0.51);
  h.run(2500);
  expect(carried()).toEqual([3, 4, 2, 3]);
  setShare(h, ada, V_FOOD, 0.39);
  h.run(1500);
  expect(carried()).toEqual([2, 4, 2, 3]);
  h.run(3000);
  expect(carried()).toEqual([1, 4, 2, 3]);
  h.run(3000);
  expect([carried(), share(h, ada, V_FOOD) > 0.6, h.host.survival.value(me, V_HEALTH) >= health]).toEqual([[1, 4, 2, 3], true, true]);
  setShare(h, ada, V_FOOD, 0.2);
  h.run(8000);
  expect(carried()).toEqual([0, 4, 2, 3]);
  expect(said(ada).filter((l) => ways(SAY_NO_FOOD, "eat").includes(l))).toHaveLength(1);
  expect([h.host.jobs.count, h.host.led.has(c)]).toEqual([1, true]);
  setShare(h, ada, V_FOOD, 0.09);
  expect(until(h, () => h.host.care.busy(c), 5)).toBe(true);
  h.run(100);
  expect([st.doing, h.host.led.has(c)]).toEqual(["Checking home for food", true]);
  expect(ways(SAY_SPENT, "starving")).toContain(said(ada).at(-1)!);
  expect(until(h, () => share(h, ada, V_FOOD) > 0.15, 30)).toBe(true);
  expect([count(h, ada, "meat"), count(h, ada, "spoiled_meat"), c.open]).toEqual([2, 4, 0]);
  expect(count(h, ada, "narcoberry")).toBeGreaterThanOrEqual(3);
});

test("He takes only safe servings from the assigned box and resumes", () => {
  const { h, ada, c, box } = woods({ off: 12 });
  h.host.items.mint(box, id("meat"), 2);
  h.host.items.mint(box, id("meat_cooked"), 4);
  setShare(h, ada, V_FOOD, 0.24);
  h.say(ada, "ee wood");
  expect(until(h, () => h.host.care.busy(c), 3)).toBe(true);
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK)).toBe(true);
  expect(share(h, ada, V_FOOD)).toBeGreaterThan(0.6);
  expect(boxOf(h, box)).toMatchObject({ meat: 2, meat_cooked: 2 });
  expect([c.open, h.host.items.audit()]).toEqual([0, []]);
});

test("He picks and eats real berries on the way to his destination", () => {
  const { h, ada, at } = camp({ place: { map: harvestRange(), at: h => h.world.spawn } });
  const c = h.client(ada)!;
  setShare(h, ada, V_FOOD, 0.28);
  h.say(ada, `ee go ${at.x} ${at.z - 50}`);
  expect(until(h, () => h.host.care.busy(c), 3)).toBe(true);
  expect(until(h, () => share(h, ada, V_FOOD) > 0.30, 20)).toBe(true);
  expect(count(h, ada, "fiber")).toBeGreaterThan(0);
  expect(until(h, () => !h.host.led.has(c), 90)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z + 50)).toBeLessThan(2.5);
  expect(h.host.items.audit()).toEqual([]);
});

function hungryAtCamp() {
  const { h, ada, me, at } = camp({ items: { meat: 1, wood: 1 } });
  const c = h.client(ada)!, kind = id("campfire");
  const ref = h.world.structs.add(kind, at.x + 10, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000);
  const fire = h.host.fixtures.ensure(ref);
  setShare(h, ada, V_FOOD, 0.05);
  h.say(ada, `ee go ${at.x} ${at.z + 35}`);
  expect(until(h, () => !!fire.fire, 10)).toBe(true);
  return { h, ada, c, fire, at };
}

test("A takeover stops cooking and puts out the fire he lit", () => {
  const { h, ada, c, fire } = hungryAtCamp();
  pilot(h, ada).moveX = 1;
  h.run(250);
  expect([h.host.led.has(c), c.open, !!fire.fire]).toEqual([false, 0, false]);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("He walks to the campfire to cook raw meat, eats it and resumes", () => {
  const { h, ada, c, fire, at } = hungryAtCamp();
  expect(Math.hypot(pos(h, ada).x - fire.x, pos(h, ada).z - fire.z)).toBeLessThan(3);
  expect(until(h, () => !h.host.led.has(c), 45)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z - 35)).toBeLessThan(2);
  expect(share(h, ada, V_FOOD)).toBeGreaterThan(0.2);
  expect([count(h, ada, "meat"), count(h, ada, "meat_cooked"), c.open, !!fire.fire]).toEqual([0, 0, 0, false]);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("He finds a hidden pond and remembers the shore beyond sight", () => {
  const { h, ada, at } = camp({ place: pond() });
  const c = h.client(ada)!, hf = h.world.hf;
  for (let i = 0; i < hf.nx; i++) hf.setSample(i, (at.z + 4) / hf.cell, 1.8);
  setShare(h, ada, V_WATER, 0.25);
  h.say(ada, `ee go ${at.x + 12} ${at.z}`);
  expect(until(h, () => share(h, ada, V_WATER) > 0.6, 20)).toBe(true);
  expect(until(h, () => !h.host.led.has(c), 20)).toBe(true);
  put(h, ada, { x: at.x, z: 4 });
  setShare(h, ada, V_WATER, 0.25);
  h.say(ada, `ee go ${at.x + 30} 4`);
  expect(until(h, () => share(h, ada, V_WATER) > 0.6, 65)).toBe(true);
  expect(pos(h, ada).z).toBeGreaterThan(at.z + 9);
  expect(until(h, () => !h.host.led.has(c), 60)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x - 30, pos(h, ada).z - 4)).toBeLessThan(2);
  h.host.shutdown();
});

/** Metres from a survivor to a hut's door, 1.5 m along its wall from the middle. */
const toDoor = (h: Harness, s: ClientSession, box: { x: number; z: number }, far = false): number => Math.hypot(pos(h, s).x - (box.x - 1.5), pos(h, s).z - (box.z + (far ? 3 : -3)));

test("He opens and shuts the hut on the way in and out of storage", () => {
  const { h, ada, me, c, st, box } = woods({ off: 30, rules: { SirEEStorageReach: 0 } });
  const door = hut(h, me.team, box);
  ballast(h, ada, 70);
  h.say(ada, "ee wood");
  // The door is open only while she is at it, and she is inside with it shut as the load goes in.
  let swings = 0, was = door.shut, furthest = 0, open = 0, stored = "";
  const watch = (): boolean => {
    const kind = kindAt(h, door.door);
    if (kind !== was) swings++;
    was = kind;
    if (kind === door.open) (open++, (furthest = Math.max(furthest, toDoor(h, ada, box))));
    if (c.open === st.home && stored === "") stored = `${kind === door.shut ? "shut" : "open"}, ${pos(h, ada).z > box.z - 3 ? "inside" : "outside"}`;
    return st.trips === 1 && st.doing.startsWith("Chopping") && pos(h, ada).z < box.z - 7;
  };
  expect(until(h, watch, 90)).toBe(true);
  expect([swings, kindAt(h, door.door), stored, furthest < 3.5, open < 90, h.host.led.has(c)]).toEqual([4, door.shut, "shut, inside", true, true, true]);
  expect(boxOf(h, box).wood! + boxOf(h, box).thatch!).toBe(st.stored);
  expect(said(ada).some((l) => l.includes("door"))).toBe(false);
});

test("He leaves a locked door alone and explains why the trip stopped", () => {
  const { h, ada, c, st, box } = woods({ off: 30, rules: { SirEEStorageReach: 0 } });
  const bob = survivor(h, "bob", { at: { x: box.x + 20, z: box.z + 20 } });
  const door = hut(h, record(h, bob).team, box);
  ballast(h, ada, 70);
  h.say(ada, "ee wood");
  let swings = 0;
  expect(until(h, () => (kindAt(h, door.door) === door.shut || swings++, !h.host.led.has(c)), 90)).toBe(true);
  h.run(300);
  expect([swings, st.trips, st.jobWhy]).toEqual([0, 0, "he found no way there: a door on the way is not yours to open"]);
  expect(said(ada).at(-1)!).toContain("I found no way there: a door on the way is not yours to open");
});

test("He reports a blocked door once and carries on working", () => {
  const { h, ada, me, c, st, box } = woods({ off: 30, rules: { SirEEStorageReach: 0 } });
  const door = hut(h, me.team, box);
  const dodo = tame(h, ada, "dodo");
  put(h, ada, { x: box.x, z: box.z - 38 });
  ballast(h, ada, 70);
  h.say(ada, "ee wood");
  // Her dodo steps into the doorway as she comes through it.
  const blocks = (): boolean => {
    const p = h.host.led.passage(c);
    if (p?.step === DOOR_THROUGH && pos(h, ada).z > box.z - 2.2) {
      h.world.ents.setPosition(dodo.e, box.x - 1.5, pos(h, ada).y, box.z - 3);
      h.host.creatures.mind.stay(dodo.e, h.world.tick + 3000);
      return true;
    }
    return false;
  };
  expect(until(h, blocks, 60)).toBe(true);
  expect(until(h, () => st.trips === 2, 120)).toBe(true);
  const told = said(ada).filter((l) => l.includes("door"));
  expect(told).toEqual([told[0]!]);
  expect(LINES[SAY_DOOR]!.map((l) => l.replace("{}", "something stands in it"))).toContain(told[0]!);
  expect([kindAt(h, door.door), h.host.led.has(c), h.host.jobs.count]).toEqual([door.open, true, 1]);
});

test("He shuts the door if the player disconnects as it opens", () => {
  const { h, ada, me, c, st, box } = woods({ off: 30, rules: { SirEEStorageReach: 0 } });
  const door = hut(h, me.team, box);
  ballast(h, ada, 70);
  h.say(ada, "ee wood");
  expect(until(h, () => kindAt(h, door.door) === door.open, 60)).toBe(true);
  expect(kindAt(h, door.door)).toBe(door.open);
  h.ends[0]!.close();
  expect(until(h, () => !h.host.led.has(c), 6)).toBe(true);
  expect([kindAt(h, door.door), h.host.jobs.count, h.host.care.count, st.job, c.open]).toEqual([door.shut, 0, 0, null, 0]);
});

test("He drinks a filled skin and goes to a nearby home if water runs out", () => {
  const { h, ada, me, c, box, st } = woods({ items: { hatchet: 1, waterskin: 1 } });
  const inv = h.host.items.inv(me), slot = inv.item.indexOf(id("waterskin"));
  h.host.items.setDur(me, slot, 100);
  setShare(h, ada, V_WATER, 0.25);
  h.say(ada, "ee wood");
  h.run(1500);
  expect([count(h, ada, "waterskin"), inv.dur[slot], share(h, ada, V_WATER) > 0.9]).toEqual([1, 0, true]);
  h.say(ada, "ee stop");
  put(h, ada, { x: box.x, z: box.z - 8 });
  setShare(h, ada, V_WATER, 0.08);
  h.say(ada, "ee wood");
  expect(until(h, () => !h.host.led.has(c), 20)).toBe(true);
  h.run(200);
  expect(st.why).toBe("no drinking water nearby");
  expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(2.5);
});

test("He detours to shallow water, drinks and refills a skin", () => {
  const { h, ada, me, at } = camp({ place: pond(), items: { waterskin: 1 } });
  const c = h.client(ada)!, inv = h.host.items.inv(me), slot = inv.item.indexOf(id("waterskin"));
  h.host.items.setDur(me, slot, 0);
  setShare(h, ada, V_WATER, 0.25);
  h.say(ada, `ee go ${at.x + 40} ${at.z}`);
  expect(until(h, () => h.host.care.busy(c), 3)).toBe(true);
  expect(until(h, () => inv.dur[slot] === 100, 20)).toBe(true);
  expect(until(h, () => !h.host.led.has(c), 45)).toBe(true);
  expect(share(h, ada, V_WATER)).toBeGreaterThan(0.6);
  expect(Math.hypot(pos(h, ada).x - at.x - 40, pos(h, ada).z - at.z)).toBeLessThan(2.5);
  expect(inv.dur[slot]).toBe(100);
});

test("The tally includes stacks already in the box when the player interrupts", () => {
  const { h, ada, c, box, st } = woods({ items: { hatchet: 1, thatch: 1200 }, rules: { SirEEStorageReach: 0 } });
  h.say(ada, "ee wood");
  expect(until(h, () => (h.host.jobs.of(c)?.moved ?? 0) > 0, 60)).toBe(true);
  expect(c.open).toBe(box.pid);
  h.say(ada, "ee stop");
  h.run(1500);
  const stored = boxOf(h, box);
  expect([c.open, st.trips, st.stored, h.host.items.audit()]).toEqual([0, 1, (stored.wood ?? 0) + (stored.thatch ?? 0), []]);
  expect(st.stored).toBeGreaterThan(0);
  expect(count(h, ada, "thatch")).toBeGreaterThan(0);
  expect(told(ada).job).toMatchObject({ trips: 1, stored: st.stored, runs: false });
});

test("A second player can open the door before him without him closing it", () => {
  const { h, ada, me, c, box } = woods();
  const door = hut(h, me.team, box);
  h.say(ada, "ee home");
  expect(until(h, () => !!h.host.led.passage(c), 30)).toBe(true);
  h.world.structs.swap(door.door, door.open);
  expect(until(h, () => !h.host.led.has(c), 20)).toBe(true);
  expect(kindAt(h, door.door)).toBe(door.open);
  expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(2.5);
});

test("A returning player hears the current job's tally once", () => {
  const { h, ada, c, st } = woods({ items: { hatchet: 5 } });
  h.say(ada, "ee wood");
  h.run(300);
  // A hidden page still receives snapshots but draws no frames or inputs.
  const update = ada.update;
  ada.update = () => {};
  h.run(63000);
  ada.update = update;
  h.run(2000);
  expect(h.host.led.has(c)).toBe(true);
  const welcomes = said(ada).filter((l) => l.startsWith("Welcome back."));
  expect(welcomes).toHaveLength(1);
  expect(ways(SAY_WELCOME).map((l) => `${l} ${tally(st.trips, st.stored)}`)).toContain(welcomes[0]!);
});

test("A returning player hears when and why an unattended job ended", () => {
  const { h, ada, st } = woods({ items: { hatchet: 4 } });
  h.say(ada, "ee wood");
  h.run(63000);
  h.host.pageSetting("SirEEJobs", "False");
  h.run(5000);
  expect([st.job, st.jobWhy]).toEqual([null, "he takes no jobs on this server"]);
  expect(said(ada).filter((l) => l.startsWith("Welcome back."))).toEqual([]);
  pilot(h, ada).moveX = -1;
  h.run(2000);
  const welcomes = said(ada).filter((l) => l.startsWith("Welcome back."));
  expect(welcomes).toHaveLength(1);
  expect(ways(SAY_WELCOME_OVER, "5 seconds ago: I take no jobs on this server").map((l) => `${l} ${tally(st.trips, st.stored)}`)).toContain(welcomes[0]!);
});

test("Sir. EE's walking and swinging do not prevent an idle kick", () => {
  const { h, ada, c } = woods({ rules: { KickIdlePlayersPeriod: 10 } });
  expect(h.host.pageSetting("-EnableIdlePlayerKick", "True").why).toBe("");
  h.say(ada, "ee wood");
  h.run(6000);
  expect(h.host.led.has(c)).toBe(true);
  pilot(h, ada).pitch = 0.7;
  h.run(7000);
  expect(ada.closeReason).toBe(0);
  h.run(5000);
  expect([ada.closeReason, h.host.led.has(c), h.host.jobs.count, h.host.care.count]).toEqual([REJECT_KICKED, false, 0, 0]);
});

test("A hungry traveller picks a meal off route before the last third", () => {
  const { h, ada, at } = camp({ place: { map: harvestRange(), at: h => h.world.spawn } });
  const c = h.client(ada)!;
  setShare(h, ada, V_FOOD, 0.46);
  h.say(ada, `ee go ${at.x} ${at.z - 55}`);
  expect(until(h, () => h.host.care.busy(c), 3)).toBe(true);
  expect(until(h, () => count(h, ada, "fiber") > 0, 20)).toBe(true);
  expect(until(h, () => share(h, ada, V_FOOD) > 0.46, 5)).toBe(true);
  expect(until(h, () => !h.host.led.has(c), 45)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z + 55)).toBeLessThan(2.5);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A loaded pilot drinks at a distant shore and brings the stone home", () => {
  const { h, ada, at, me } = suitedCamp({ place: pond(), rules: { SirEEStorageReach: 0 } });
  const { box } = homeBox(h, ada, { x: at.x + 6, z: 44 });
  put(h, ada, { x: at.x, z: 44 });
  ballast(h, ada, 206 - me.carryWeight![0]);
  const st = me.own(EE), c = h.client(ada)!;
  setShare(h, ada, V_WATER, 0.24);
  h.say(ada, "ee auto build off");
  h.say(ada, "ee auto");
  expect(until(h, () => st.doing.startsWith("To water"), 2)).toBe(true);
  expect(until(h, () => st.doing.startsWith("Drinking"), 55)).toBe(true);
  const p = pos(h, ada);
  expect(p.y).toBeLessThan(h.world.hf.waterTop(p.x, p.y, p.z));
  expect(until(h, () => !h.host.care.busy(c), 6)).toBe(true);
  expect(share(h, ada, V_WATER)).toBeGreaterThan(0.89);
  expect(until(h, () => !!boxOf(h, box).stone, 55)).toBe(true);
  expect(st.active && st.leading).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("He steps into ankle-deep water to drink and returns to his route", () => {
  const { h, ada, at } = camp({ place: pond() });
  const c = h.client(ada)!, hf = h.world.hf;
  for (let j = 0; j < hf.nz; j++) {
    if (j * hf.cell <= at.z + 8) continue;
    for (let i = 0; i < hf.nx; i++) hf.setSample(i, j, -0.18);
  }
  setShare(h, ada, V_WATER, 0.25);
  h.say(ada, `ee go ${at.x + 35} ${at.z}`);
  expect(until(h, () => share(h, ada, V_WATER) > 0.6, 30)).toBe(true);
  const drank = pos(h, ada);
  expect(drank.y).toBeLessThan(hf.waterTop(drank.x, drank.y, drank.z));
  expect(until(h, () => !h.host.led.has(c), 25)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x - 35, pos(h, ada).z - at.z)).toBeLessThan(2.5);
  h.host.shutdown();
});

test("Taking the controls stops a detour before Sir. EE reaches the water", () => {
  const { h, ada, at } = camp({ place: pond() });
  const c = h.client(ada)!;
  setShare(h, ada, V_WATER, 0.45);
  h.say(ada, `ee go ${at.x + 35} ${at.z}`);
  expect(until(h, () => h.host.care.busy(c), 1)).toBe(true);
  pilot(h, ada).moveX = 1;
  h.run(250);
  pilot(h, ada).moveX = 0;
  h.run(4000);
  expect([h.host.led.has(c), h.host.care.count]).toEqual([false, 0]);
  expect(pos(h, ada).z - at.z).toBeLessThan(5);
  expect(share(h, ada, V_WATER)).toBeLessThan(0.46);
  h.host.shutdown();
});

test("He runs around a wall and waits out of sight on the far side", () => {
  const { h, ada, me, at } = camp({ place: yard() });
  const c = h.client(ada)!;
  h.say(ada, `ee go ${at.x + 30} ${at.z}`);
  h.host.combat.onHarm.emit(me, 3, null, at.x, at.z - 5);
  let widest = 0;
  const sheltered = () => {
    widest = Math.max(widest, Math.abs(pos(h, ada).x - at.x));
    return h.host.ee.state(c)!.doing.startsWith("Sheltering");
  };
  expect(until(h, sheltered, 10)).toBe(true);
  const hid = pos(h, ada);
  expect(widest).toBeGreaterThan(3);
  expect(hid.z - at.z).toBeGreaterThan(7);
  expect(hid.z - at.z).toBeLessThan(24);
  expect(covered(h.world, { x: at.x, z: at.z - 5 }, hid, hid.y, -1)).toBe(true);
  h.run(28000);
  expect(h.host.care.busy(c)).toBe(true);
  expect(until(h, () => !h.host.led.has(c), 30)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x - 30, pos(h, ada).z - at.z)).toBeLessThan(2.5);
  h.host.shutdown();
});

test("He keeps moving while a visible pursuer follows into the open", () => {
  const { h, ada, at } = camp();
  const c = h.client(ada)!, ents = h.world.ents;
  h.say(ada, `ee go ${at.x + 28} ${at.z}`);
  const pursuer = creature(h, "raptor", { x: at.x, z: at.z - 8 });
  h.host.creatures.mind.stay(pursuer.e, h.world.tick + 3000);
  expect(until(h, () => h.host.care.busy(c), 2)).toBe(true);
  let paused = false;
  const chase = () => {
    const p = pos(h, ada);
    ents.setPosition(pursuer.e, p.x, p.y, p.z - 8);
    if (h.host.ee.state(c)!.doing.startsWith("Sheltering")) paused = true;
    return p.z >= at.z + 70;
  };
  expect(until(h, chase, 22)).toBe(true);
  expect(paused).toBe(false);
  h.host.discardCreature(pursuer.rec);
  expect(until(h, () => h.host.ee.state(c)!.doing.startsWith("Sheltering"), 15)).toBe(true);
  h.run(28000);
  expect(h.host.care.busy(c)).toBe(true);
  expect(until(h, () => !h.host.led.has(c), 60)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x - 28, pos(h, ada).z - at.z)).toBeLessThan(2.5);
  h.host.shutdown();
});

test("He climbs out of reach and returns to his route after a quiet spell", () => {
  const place = ground([
    { kind: "core:zruin_flight_concrete", x: 124, y: 2, z: 48, yaw: 0 },
    { kind: "core:zruin_landing_concrete", x: 125.5, y: 3.8, z: 51.5, yaw: 0 },
  ]);
  const { h, ada, me, at } = camp({ place });
  const c = h.client(ada)!;
  h.say(ada, `ee go ${at.x + 30} ${at.z}`);
  h.host.combat.onHarm.emit(me, 3, null, at.x, at.z - 6);
  expect(until(h, () => h.host.ee.state(c)!.doing.startsWith("Sheltering"), 10)).toBe(true);
  expect(pos(h, ada).y).toBeCloseTo(4, 1);
  h.run(28000);
  expect(pos(h, ada).y).toBeCloseTo(4, 1);
  expect(until(h, () => pos(h, ada).y < 0.2, 10)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - 124, pos(h, ada).z - 45)).toBeLessThan(1.5);
  expect(until(h, () => !h.host.led.has(c), 35)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x - 30, pos(h, ada).z - at.z)).toBeLessThan(2.5);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("He turns aside if a second predator blocks the straight escape", () => {
  const { h, ada, at } = camp();
  const c = h.client(ada)!;
  const near = creature(h, "raptor", { x: at.x, z: at.z - 6 });
  const ahead = creature(h, "raptor", { x: at.x, z: at.z + 32 });
  h.host.creatures.mind.stay(near.e, h.world.tick + 3000);
  h.host.creatures.mind.stay(ahead.e, h.world.tick + 3000);
  h.say(ada, `ee go ${at.x} ${at.z + 40}`);
  expect(until(h, () => h.host.care.busy(c), 2)).toBe(true);
  h.run(3000);
  expect(Math.abs(pos(h, ada).x - at.x)).toBeGreaterThan(8);
  expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z - 32)).toBeGreaterThan(18);
  h.host.shutdown();
});

test("When the whole street is blocked he runs along the wall", () => {
  const { h, ada, me, at } = camp({ place: ground(wall(128, 46, 144, 1)) });
  const c = h.client(ada)!;
  h.say(ada, `ee go ${at.x + 15} ${at.z}`);
  const from = pos(h, ada);
  h.host.combat.onHarm.emit(me, 3, null, from.x, from.z - 5);
  h.run(2500);
  expect(h.host.care.busy(c)).toBe(true);
  expect(Math.abs(pos(h, ada).x - from.x)).toBeGreaterThan(10);
  expect(pos(h, ada).z).toBeLessThan(46);
  h.host.shutdown();
});

test("An enabled wildlife errand collects supplies and releases care", () => {
  const { h, ada, me, at } = camp({ items: { hatchet: 1 } });
  const c = h.client(ada)!;
  creature(h, "dodo", { x: at.x + 5, z: at.z });
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto hunt off");
  h.say(ada, "ee auto");
  expect(h.host.care.supply(c, id("hide"))).toBe(false);
  h.say(ada, "ee auto hunt on");
  expect(h.host.care.supply(c, id("hide"))).toBe(true);
  expect(until(h, () => !h.host.care.busy(c), 40)).toBe(true);
  expect(count(h, ada, "hide")).toBeGreaterThan(0);
  expect([me.own(EE).active, h.host.care.busy(c)]).toEqual([true, false]);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A fed survivor brings hide home and cooks a reserve from wild game", () => {
  const { h, ada, me, at } = camp({ items: { hatchet: 1, wood: 10 } });
  try {
    const { box } = homeBox(h, ada, { x: at.x, z: at.z - 4 });
    put(h, ada, at);
    const kind = id("campfire");
    h.host.fixtures.ensure(h.world.structs.add(kind, at.x - 4, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000));
    creature(h, "dodo", { x: at.x + 5, z: at.z });
    for (const key of ["build", "tools", "mend"]) h.say(ada, "ee auto " + key + " off");
    h.say(ada, "ee auto");
    expect(until(h, () => !!boxOf(h, box).hide, 50)).toBe(true);
    expect(until(h, () => !!boxOf(h, box).meat_cooked, 120)).toBe(true);
    expect(h.host.items.audit()).toEqual([]);
    expect(me.own(EE).active).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("At critical hunger he can gather without a tool and cook at the fire", () => {
  const { h, ada, me, at } = camp({ items: { wood: 2 } });
  const c = h.client(ada)!, kind = id("campfire");
  const ref = h.world.structs.add(kind, at.x - 6, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000);
  const fire = h.host.fixtures.ensure(ref);
  creature(h, "dodo", { x: at.x + 5, z: at.z });
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto tools off");
  h.say(ada, "ee auto hunt on");
  setShare(h, ada, V_FOOD, 0.04);
  h.say(ada, "ee auto");
  expect(until(h, () => !!fire.fire, 30)).toBe(true);
  expect(h.host.corpses.count).toBe(0);
  expect(until(h, () => share(h, ada, V_FOOD) > 0.2, 30)).toBe(true);
  expect([h.host.care.busy(c), !!fire.fire, count(h, ada, "meat_cooked")]).toEqual([false, false, 0]);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("Care keeps serving meals past half until the recovery goal", () => {
  const { h, ada } = camp({ items: { meat_cooked: 5 } });
  h.say(ada, "ee auto gather off");
  setShare(h, ada, V_FOOD, 0.44);
  h.say(ada, "ee auto");
  h.run(11000);
  expect(count(h, ada, "meat_cooked")).toBe(3);
  expect(share(h, ada, V_FOOD)).toBeGreaterThan(0.8);
  h.host.shutdown();
});

test("A distant box only interrupts autopilot for a critical need", () => {
  const { h, ada, at, c, box } = woods({ off: 58 });
  h.host.items.mint(box, id("meat_cooked"), 5);
  h.say(ada, "ee auto berries off");
  h.say(ada, "ee auto gather off");
  setShare(h, ada, V_FOOD, 0.26);
  h.say(ada, "ee auto");
  h.run(1400);
  expect(h.host.care.busy(c)).toBe(false);
  setShare(h, ada, V_FOOD, 0.04);
  expect(until(h, () => h.host.care.busy(c), 3)).toBe(true);
  expect(until(h, () => share(h, ada, V_FOOD) > 0.2, 22)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z)).toBeGreaterThan(24);
  h.host.shutdown();
});

test("A pantry trip follows one fleeing parasaur for meat and hide at 50×", () => {
  const { h, ada, me, at } = camp({ items: { hatchet: 1 }, rules: { HarvestAmountMultiplier: 50, ItemStackSizeMultiplier: 10 } });
  const c = h.client(ada)!, st = me.own(EE);
  creature(h, "parasaur", { x: at.x + 5, z: at.z }, 5);
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto hunt on");
  h.say(ada, "ee auto");
  expect(h.host.care.supply(c, id("hide"))).toBe(true);
  expect(st.doing).toContain("Hunting a parasaur");
  expect(until(h, () => st.doing.includes("Gathering hide"), 30)).toBe(true);
  expect(until(h, () => !h.host.care.busy(c), 36)).toBe(true);
  expect(count(h, ada, "meat")).toBeGreaterThan(0);
  expect(count(h, ada, "hide")).toBeGreaterThan(0);
  expect([st.active, st.leading, h.host.items.audit()]).toEqual([true, true, []]);
  h.host.shutdown();
});

test("A refused wildlife action gives up and lets other work resume", () => {
  const safe = listener("animalzone", ["damage"]);
  safe.heard.each = e => e.refuse("Safe zone");
  const { h, ada, at } = camp({ items: { hatchet: 1 }, host: { modules: [safe.def] } });
  const c = h.client(ada)!;
  creature(h, "dodo", { x: at.x + 4, z: at.z });
  h.say(ada, "ee auto hunt on");
  h.say(ada, "ee auto");
  expect(h.host.care.supply(c, id("hide"))).toBe(true);
  expect(until(h, () => !h.host.care.busy(c), 8)).toBe(true);
  expect(safe.heard.lines.length).toBeGreaterThan(0);
  expect(h.host.care.canSupply(c, id("meat"))).toBe(false);
  expect(h.host.led.has(c)).toBe(true);
  h.host.shutdown();
});

test("The best pack tool gives way to the favoured tool for chitin", () => {
  const { h, ada, me, at } = camp({ rules: { HarvestHealthMultiplier: 4 } });
  try {
    const c = h.client(ada)!, { care, corpses, items } = h.host, inv = items.inv(me);
    items.mintAt(me, inv.hotbar, id("hatchet"), 1);
    items.mint(me, id("pick"), 1, 3);
    const target = creature(h, "trilobite", { x: at.x + 5, z: at.z });
    h.say(ada, "ee auto tools off");
    h.say(ada, "ee auto");
    expect(care.supply(c, id("chitin"))).toBe(true);
    expect([me.held, inv.item[inv.hotbar + 1], inv.quality[inv.hotbar + 1]]).toEqual([1, id("pick"), 3]);
    const mind = h.host.creatures.mind, sees = mind.sees, { ents } = h.world;
    let close = 0;
    mind.sees = function (e, other) {
      if (e === c.ent && other === target.e &&
          Math.hypot(ents.x[e]! - ents.x[other]!, ents.z[e]! - ents.z[other]!) < 4 && ++close === 2) return false;
      return sees.call(this, e, other);
    };
    expect(until(h, () => corpses.count > 0, 15)).toBe(true);
    mind.sees = sees;
    expect(close).toBeGreaterThan(2);
    const worn = inv.dur[inv.hotbar + 1];
    expect(worn).toBeLessThan(items.maxDur(id("pick"), 3));
    expect(until(h, () => !care.busy(c), 30)).toBe(true);
    expect([inv.dur[inv.hotbar + 1], me.held, corpses.count]).toEqual([worn, 0, 0]);
    expect(count(h, ada, "chitin")).toBeGreaterThan(0);
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A chitin errand uses the selected hatchet and finishes the trilobite", () => {
  const { h, ada, me, at } = camp();
  const c = h.client(ada)!;
  const { items } = h.host, inv = items.inv(me), pick = inv.hotbar + 1, axe = inv.hotbar + 2;
  items.mintAt(me, pick, id("pick"), 1);
  items.mintAt(me, axe, id("hatchet"), 1);
  items.wear(me, pick, inv.dur[pick]! - 16);
  items.wear(me, axe, inv.dur[axe]! - 32);
  me.held = axe - inv.hotbar;
  h.host.refreshBody(me);
  const bird = creature(h, "dodo", { x: at.x, z: at.z + 3 });
  const before = h.host.survival.value(bird.rec, V_HEALTH);
  creature(h, "trilobite", { x: at.x + 5, z: at.z });
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto hunt on");
  h.say(ada, "ee auto");
  expect(h.host.care.canSupply(c, id("silica_pearls"))).toBe(true);
  expect(h.host.care.supply(c, id("chitin"))).toBe(true);
  expect(until(h, () => h.host.corpses.count > 0, 15)).toBe(true);
  expect(inv.dur[axe]).toBeLessThan(32);
  const left = inv.dur[axe]!;
  expect(until(h, () => !h.host.care.busy(c), 40)).toBe(true);
  expect(inv.dur[axe]).toBeLessThan(left);
  expect([inv.dur[pick], me.held, h.host.corpses.count]).toEqual([16, 2, 0]);
  expect(count(h, ada, "chitin")).toBeGreaterThan(0);
  expect(h.host.survival.value(bird.rec, V_HEALTH)).toBe(before);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});
