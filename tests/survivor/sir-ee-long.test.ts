// Sir. EE protects a led survivor, stores the load and tells the player what happened.

import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { EE } from "../../server/ee/ee.ts";
import { JOB_WORK } from "../../server/ee/jobs.ts";
import { LINES, SAY_DOOR, SAY_HURT, SAY_JOB_YOURS, SAY_NO_FOOD, SAY_SPENT, SAY_WELCOME, SAY_WELCOME_OVER, lineOf, tally } from "../../server/ee/lines.ts";
import { DOOR_THROUGH } from "../../server/led-doors.ts";
import { EE_END_STOPPED, REJECT_KICKED } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { V_FOOD, V_HEALTH, V_WATER } from "../../shared/sim/vitals.ts";
import { harvestRange } from "../fixtures/gather.ts";
import type { Harness } from "../fixtures/net.ts";
import { ballast, boxOf, homeBox, hut, kindAt, said, told, woods } from "../fixtures/wood-run.ts";
import { camp, count, creature, id, look, pilot, pond, pos, press, put, record, survivor, tame, until, yard } from "../kit/kit.ts";

const ways = (occasion: number, word = ""): string[] => LINES[occasion]!.map((_, at) => lineOf(occasion, at, word));
/** The share of a vital a survivor has, and that share set. */
const share = (h: Harness, s: ClientSession, vital: number): number => h.host.survival.value(record(h, s), vital) / (record(h, s).vitals!.max[vital]! / 1e6);
const setShare = (h: Harness, s: ClientSession, vital: number, to: number): void => h.host.survival.add(record(h, s), vital, (to - share(h, s, vital)) * (record(h, s).vitals!.max[vital]! / 1e6));

test("He sees a hunter before a bite, waits in shelter and takes up the job", () => {
  const { h, ada, me, c, st, box } = woods({ off: 30 });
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
  expect(until(h, () => !h.host.led.has(c), 60)).toBe(true);
  expect(st.why).toBe("the work site is still unsafe");
  expect([h.host.jobs.count, h.host.care.count]).toEqual([0, 0]);
});

test("A hunter behind a wall does not interrupt a trip", () => {
  const { h, ada, at } = camp({ place: yard() });
  const c = h.client(ada)!;
  creature(h, "raptor", { x: at.x, z: at.z + 7 });
  h.say(ada, `ee go ${at.x + 45} ${at.z}`);
  h.run(1200);
  expect([h.host.led.has(c), h.host.care.busy(c)]).toEqual([true, false]);
});

test("Only his tribe gets one call for help during an attack", () => {
  const { h, ada, me, at } = camp({ tribe: "Watch" });
  const bob = survivor(h, "bob", { tribe: "Watch" }), cal = survivor(h, "cal");
  h.say(ada, `ee go ${at.x + 55} ${at.z}`);
  h.host.combat.onHarm.emit(me, 2, null, at.x - 5, at.z);
  h.run(500);
  h.host.combat.onHarm.emit(me, 2, null, at.x - 5, at.z);
  h.run(500);
  const calls = (s: ClientSession) => s.log.filter(l => l.text.includes("Sir. EE needs help"));
  expect(calls(bob)).toHaveLength(1);
  expect(calls(cal)).toHaveLength(0);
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
  expect(until(h, () => !h.host.led.has(c), 8)).toBe(true);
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

test("A stale home marker cannot draw food from another tribe", () => {
  const { h, ada, me, at } = camp();
  const bob = survivor(h, "bob"), { box } = homeBox(h, bob, { x: at.x + 10, z: at.z });
  h.host.items.mint(box, id("meat_cooked"), 2);
  const st = me.own(EE);
  st.home = box.pid;
  setShare(h, ada, V_FOOD, 0.08);
  h.say(ada, `ee go ${at.x} ${at.z + 48}`);
  h.run(2200);
  expect([st.why, boxOf(h, box).meat_cooked, h.client(ada)!.open]).toEqual(["no safe food nearby", 2, 0]);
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

/** Metres from a survivor to a hut's door, 1.5 m along its wall from the middle. */
const toDoor = (h: Harness, s: ClientSession, box: { x: number; z: number }, far = false): number => Math.hypot(pos(h, s).x - (box.x - 1.5), pos(h, s).z - (box.z + (far ? 3 : -3)));

test("He opens and shuts the hut on the way in and out of storage", () => {
  const { h, ada, me, c, st, box } = woods({ off: 30 });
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
    return st.trips === 1 && st.doing.startsWith("Chopping");
  };
  expect(until(h, watch, 90)).toBe(true);
  expect([swings, kindAt(h, door.door), stored, furthest < 3.5, open < 90, h.host.led.has(c)]).toEqual([4, door.shut, "shut, inside", true, true, true]);
  expect(boxOf(h, box).wood! + boxOf(h, box).thatch!).toBe(st.stored);
  expect(said(ada).some((l) => l.includes("door"))).toBe(false);
});

test("He leaves a locked door alone and explains why the trip stopped", () => {
  const { h, ada, c, st, box } = woods({ off: 30 });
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
  const { h, ada, me, c, st, box } = woods({ off: 30 });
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
  const { h, ada, me, c, st, box } = woods({ off: 30 });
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

test("Taking back control interrupts a retreat and clears the next trip's alarm", () => {
  const { h, ada, me, c, st } = woods();
  h.say(ada, "ee wood");
  h.run(500);
  h.host.combat.onHarm.emit(me, 2);
  h.run(100);
  expect(told(ada).bits).toBe(3 | (EE_END_STOPPED << 2));
  pilot(h, ada).moveZ = 1;
  h.run(200);
  expect([h.host.led.has(c), h.host.care.count, h.host.jobs.count]).toEqual([false, 0, 0]);
  expect(ways(SAY_JOB_YOURS).map((l) => `${l} ${tally(st.trips, st.stored)}`)).toContain(said(ada).at(-1)!);
  pilot(h, ada).moveZ = 0;
  h.say(ada, "ee home");
  h.run(1200);
  expect([told(ada).bits, st.doing]).toEqual([3, "To your home box"]);
});

test("The tally includes stacks already in the box when the player interrupts", () => {
  const { h, ada, c, box, st } = woods({ items: { hatchet: 1, thatch: 1200 } });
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

test("He cannot accidentally use another object in front of the box", () => {
  const { h, ada, c, box, ref } = woods();
  put(h, ada, { x: box.x, z: box.z - 3 });
  h.run(300);
  const led = h.host.led;
  expect(led.take(c)).toBe("");
  led.face(c, box.x, box.y, box.z);
  led.use(c, ref + 1, box.kind);
  h.run(200);
  expect(c.open).toBe(0);
  led.use(c, ref, id("wall_wood"));
  h.run(200);
  expect(c.open).toBe(0);
  led.use(c, ref, box.kind);
  h.run(200);
  expect(c.open).toBe(box.pid);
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

test("He waits for a player who steps between him and the tree", () => {
  const { h, ada, c } = woods();
  const bob = survivor(h, "bob");
  const health = () => h.host.survival.value(record(h, bob), V_HEALTH);
  const before = health();
  h.say(ada, "ee wood");
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK)).toBe(true);
  const at = pos(h, ada), job = h.host.jobs.of(c)!;
  const ents = h.world.ents, e = h.ent(bob);
  ents.x[e] = (at.x + job.ax) / 2;
  ents.z[e] = (at.z + job.az) / 2;
  h.run(1300);
  expect(health()).toBe(before);
  expect(count(h, ada, "wood")).toBe(0);
  put(h, bob, { x: at.x + 6, z: at.z });
  expect(until(h, () => count(h, ada, "wood") > 0, 5)).toBe(true);
});

test("Taking over cancels a pending chop and leaves the next one to the player", () => {
  const { h, ada, c } = woods();
  h.say(ada, "ee wood");
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK)).toBe(true);
  const job = h.host.jobs.of(c)!, ents = h.world.ents;
  look(h, ada, { x: job.ax - .1 * job.ux, y: job.ay, z: job.az - .1 * job.uz });
  expect(until(h, () => ents.act[c.ent] === ACT_SWING && ents.actTicks[c.ent] === 0, 2)).toBe(true);
  const before = count(h, ada, "wood");
  h.host.led.release(c, "you took the controls");
  h.run(1000);
  expect(count(h, ada, "wood")).toBe(before);
  press(h, ada, BTN_PRIMARY, 20);
  expect(count(h, ada, "wood")).toBeGreaterThan(before);
});
