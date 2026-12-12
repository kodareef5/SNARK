// Sir. EE protects a led survivor, stores the load and tells the player what happened.

import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { JOB_WORK } from "../../server/ee/jobs.ts";
import { LINES, SAY_BROUGHT, SAY_DOOR, SAY_HURT, SAY_JOB_YOURS, SAY_NO_FOOD, SAY_SPENT, SAY_WELCOME, SAY_WELCOME_OVER, lineOf, tally } from "../../server/ee/lines.ts";
import { DOOR_THROUGH } from "../../server/led-doors.ts";
import { EE_END_STOPPED, REJECT_KICKED } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { V_FOOD, V_HEALTH, V_WATER } from "../../shared/sim/vitals.ts";
import type { Harness } from "../fixtures/net.ts";
import { ballast, boxOf, hut, kindAt, said, told, woods } from "../fixtures/wood-run.ts";
import { camp, count, creature, id, look, pilot, pos, press, put, record, survivor, tame, until } from "../kit/kit.ts";

const ways = (occasion: number, word = ""): string[] => LINES[occasion]!.map((_, at) => lineOf(occasion, at, word));
/** The share of a vital a survivor has, and that share set. */
const share = (h: Harness, s: ClientSession, vital: number): number => h.host.survival.value(record(h, s), vital) / (record(h, s).vitals!.max[vital]! / 1e6);
const setShare = (h: Harness, s: ClientSession, vital: number, to: number): void => h.host.survival.add(record(h, s), vital, (to - share(h, s, vital)) * (record(h, s).vitals!.max[vital]! / 1e6));

test("A raptor interrupts a wood run and he reports the tally back home", () => {
  const { h, ada, me, c, st, box } = woods({ off: 30 });
  h.say(ada, "ee wood");
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK, 30)).toBe(true);
  const at = pos(h, ada), raptor = creature(h, "raptor", { x: at.x + 3, z: at.z });
  h.host.creatures.mind.attack(raptor.e, c.ent);
  const health = h.host.survival.value(me, V_HEALTH);
  expect(until(h, () => h.host.survival.value(me, V_HEALTH) < health, 10)).toBe(true);
  // The job ends immediately but he still needs to get her home.
  expect([h.host.jobs.count, st.job, st.jobWhy, h.host.led.has(c), st.doing]).toEqual([0, null, "you were attacked", true, "Taking you home: you were attacked"]);
  h.host.discardCreature(raptor.rec);
  h.run(200);
  expect(ways(SAY_HURT, "home")).toContain(said(ada).at(-1)!);
  expect(told(ada)).toMatchObject({ bits: 3 | (EE_END_STOPPED << 2), doing: "Taking you home: you were attacked" });
  h.run(1200);
  expect(told(ada).bits).toBe(3);
  // Struck again on the way, he keeps going and says nothing more.
  const lines = said(ada).length;
  h.host.combat.onHarm.emit(me, 3, null, pos(h, ada).x, pos(h, ada).z - 2);
  h.run(300);
  expect([h.host.led.has(c), said(ada).length]).toEqual([true, lines]);
  expect(until(h, () => !h.host.led.has(c), 30)).toBe(true);
  h.run(300);
  const did = tally(st.trips, st.stored);
  expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(2.5);
  expect(ways(SAY_BROUGHT, "your home box, because you were attacked").map((l) => `${l} ${did}`)).toContain(said(ada).at(-1)!);
  expect(told(ada)).toMatchObject({ bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "you were attacked", job: { runs: false, why: "you were attacked" } });
  expect(h.say(ada, "ee")[0]).toMatch(new RegExp(`^Sir\\. EE stopped \\d+ seconds ago: you were attacked\\. ${did}`));
  // He does not take the job up again by himself.
  h.run(5000);
  expect([h.host.led.has(c), h.host.jobs.count, h.host.care.count]).toEqual([false, 0, 0]);
});

test("He runs from a blow or heads to a nearby bed and ignores a fall", () => {
  const { h, ada, me, at } = camp();
  const c = h.client(ada)!, st = () => h.host.ee.state(c)!;
  h.say(ada, `ee go ${at.x} ${at.z + 80}`);
  h.run(2000);
  // A hard landing is no attack: the trip goes on.
  h.host.survival.crushed(me, 10);
  h.run(500);
  expect([h.host.led.has(c), st().doing]).toEqual([true, `To ${Math.round(at.x)}, ${Math.round(at.z + 80)}`]);
  // A blow from the north, with nowhere of her own to go: 60 m south of where she stood.
  const from = pos(h, ada);
  h.host.combat.onHarm.emit(me, 4, null, from.x, from.z - 3);
  h.run(200);
  expect(ways(SAY_HURT, "clear of it")).toContain(said(ada).at(-1)!);
  expect(st().doing).toBe("Taking you clear: you were attacked");
  expect(until(h, () => !h.host.led.has(c), 40)).toBe(true);
  h.run(300);
  expect(Math.abs(pos(h, ada).x - from.x)).toBeLessThan(2);
  expect(pos(h, ada).z - from.z).toBeGreaterThan(57);
  expect(pos(h, ada).z - from.z).toBeLessThan(61);
  expect(ways(SAY_BROUGHT, "open ground 60 m off, because you were attacked")).toContain(said(ada).at(-1)!);
  expect(ada.ee).toMatchObject({ bits: 1 | (EE_END_STOPPED << 2), why: "you were attacked" });
  // A sleeping bag of hers 40 m off is where he takes her next time.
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
  expect(until(h, () => !h.host.led.has(c), 40)).toBe(true);
  h.run(300);
  expect(Math.hypot(pos(h, ada).x - bed.x, pos(h, ada).z - bed.z)).toBeLessThan(2.5);
  expect(ways(SAY_BROUGHT, "your bed, because you were attacked")).toContain(said(ada).at(-1)!);
});

test("He feeds safe meals and goes home when food runs out", () => {
  const { h, ada, me, c, st, box } = woods({ off: 30, items: { hatchet: 2, spoiled_meat: 4, meat: 2, narcoberry: 3, meat_cooked: 3 } });
  h.say(ada, "ee wood");
  h.run(2000);
  const health = h.host.survival.value(me, V_HEALTH), carried = (): number[] => ["meat_cooked", "spoiled_meat", "meat", "narcoberry"].map((item) => count(h, ada, item));
  // At 31% he lets her be.
  setShare(h, ada, V_FOOD, 0.31);
  h.run(5000);
  expect(carried()).toEqual([3, 4, 2, 3]);
  // Two servings of cooked meat take her above 60%.
  setShare(h, ada, V_FOOD, 0.29);
  h.run(1500);
  expect(carried()).toEqual([2, 4, 2, 3]);
  h.run(3000);
  expect(carried()).toEqual([1, 4, 2, 3]);
  h.run(8000);
  expect([carried(), share(h, ada, V_FOOD) > 0.6, h.host.survival.value(me, V_HEALTH) >= health]).toEqual([[1, 4, 2, 3], true, true]);
  // The last one, and then nothing she may safely eat: he says so once, and works on.
  setShare(h, ada, V_FOOD, 0.2);
  h.run(8000);
  expect(carried()).toEqual([0, 4, 2, 3]);
  expect(ways(SAY_NO_FOOD, "eat")).toContain(said(ada).at(-1)!);
  const lines = said(ada).length;
  h.run(8000);
  expect([said(ada).filter((l) => ways(SAY_NO_FOOD, "eat").includes(l)).length, said(ada).length >= lines, h.host.jobs.count, h.host.led.has(c)]).toEqual([1, true, 1, true]);
  // Nearly starved, he takes her home and says why.
  setShare(h, ada, V_FOOD, 0.1);
  expect(until(h, () => h.host.jobs.count === 0, 5)).toBe(true);
  h.run(100);
  expect([st.doing, st.jobWhy, h.host.led.has(c)]).toEqual(["Taking you home: you are starving", "you were starving", true]);
  expect(ways(SAY_SPENT, "starving")).toContain(said(ada).at(-1)!);
  expect(until(h, () => !h.host.led.has(c), 40)).toBe(true);
  h.run(300);
  expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(2.5);
  expect(ways(SAY_BROUGHT, "your home box, because you were starving").map((l) => `${l} ${tally(st.trips, st.stored)}`)).toContain(said(ada).at(-1)!);
  expect([carried(), told(ada).why]).toEqual([[0, 4, 2, 3], "you were starving"]);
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
  expect(st.why).toBe("you were parched");
  expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(2.5);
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
