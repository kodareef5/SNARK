// Sir. EE protects a led survivor, stores the load and tells the player what happened.
import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { COMP_CAST, castTag } from "../../server/cast/mark.ts";
import { EE } from "../../server/ee/ee.ts";
import { JOB_WORK } from "../../server/ee/jobs.ts";
import { LINES, SAY_JOB_YOURS, lineOf, tally } from "../../server/ee/lines.ts";
import { Lead } from "../../server/led.ts";
import { DOOR_THROUGH, LedDoors } from "../../server/led-doors.ts";
import { EE_END_STOPPED } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { V_FOOD, V_HEALTH, V_WATER } from "../../shared/sim/vitals.ts";
import { ground } from "../fixtures/led-suit.ts";
import { listener } from "../fixtures/module.ts";
import type { Harness } from "../fixtures/net.ts";
import { boxOf, homeBox, kindAt, said, told, woods } from "../fixtures/wood-run.ts";
import { camp, count, creature, id, look, pilot, pond, pos, press, put, record, survivor, tame, until, yard } from "../kit/kit.ts";

const ways = (occasion: number, word = ""): string[] => LINES[occasion]!.map((_, at) => lineOf(occasion, at, word));
/** The share of a vital a survivor has, and that share set. */
const share = (h: Harness, s: ClientSession, vital: number): number => h.host.survival.value(record(h, s), vital) / (record(h, s).vitals!.max[vital]! / 1e6);
const setShare = (h: Harness, s: ClientSession, vital: number, to: number): void => h.host.survival.add(record(h, s), vital, (to - share(h, s, vital)) * (record(h, s).vitals!.max[vital]! / 1e6));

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

test("He skips refused food and drink and uses the next safe servings", () => {
  const veto = listener("mealcheck", ["item.use"]);
  const asked: string[] = [];
  veto.heard.each = e => {
    if (e.name !== "item.use") return;
    asked.push(String(e.data.item));
    if (e.data.item === "core:meat_cooked" || e.data.item === "core:waterskin") e.refuse("Save those.");
  };
  const { h, ada, me, at } = camp({ host: { modules: [veto.def] }, items: { meat_cooked: 1, jerky: 2, waterskin: 1, water_jar: 1 } });
  const inv = h.host.items.inv(me), skin = inv.item.indexOf(id("waterskin")), jar = inv.item.indexOf(id("water_jar"));
  h.host.items.setDur(me, skin, 100);
  h.host.items.setDur(me, jar, 100);
  setShare(h, ada, V_FOOD, 0.09);
  setShare(h, ada, V_WATER, 0.09);
  h.say(ada, `ee go ${at.x} ${at.z + 48}`);
  h.run(1500);
  expect(asked).toEqual(["core:meat_cooked", "core:jerky", "core:waterskin", "core:water_jar"]);
  expect([count(h, ada, "meat_cooked"), count(h, ada, "jerky"), inv.dur[skin], inv.dur[jar]]).toEqual([1, 1, 100, 0]);
  expect(share(h, ada, V_FOOD)).toBeGreaterThan(0.2);
  expect(share(h, ada, V_WATER)).toBeGreaterThan(0.9);
  expect(h.host.led.has(h.client(ada)!)).toBe(true);
  h.host.shutdown();
});

test("Automatic care can reserve the pack and use just a serving from a box", () => {
  const { h, ada, me, at } = camp({ items: { jerky: 2 } });
  const { box } = homeBox(h, ada, { x: at.x + 8, z: at.z });
  h.host.items.mint(box, id("meat_cooked"), 3);
  h.say(ada, "ee auto inventory off");
  h.say(ada, "ee auto stores off");
  h.say(ada, "ee auto berries off");
  h.say(ada, "ee auto gather off");
  setShare(h, ada, V_FOOD, 0.4);
  h.say(ada, "ee auto");
  h.run(1400);
  expect([count(h, ada, "jerky"), boxOf(h, box).meat_cooked]).toEqual([2, 3]);
  h.say(ada, "ee auto stores on");
  setShare(h, ada, V_FOOD, 0.04);
  expect(until(h, () => share(h, ada, V_FOOD) > 0.2, 8)).toBe(true);
  expect([me.own(EE).active, count(h, ada, "jerky"), boxOf(h, box).meat_cooked]).toEqual([true, 2, 2]);
  h.host.shutdown();
});

test("Critical care waits until five percent and off leaves water alone", () => {
  const { h, ada, me } = camp({ items: { jerky: 5, water_jar: 1 } });
  const inv = h.host.items.inv(me), jar = inv.item.indexOf(id("water_jar"));
  h.host.items.setDur(me, jar, 100);
  h.say(ada, "ee auto food critical");
  h.say(ada, "ee auto water off");
  setShare(h, ada, V_WATER, 0.04);
  setShare(h, ada, V_FOOD, 0.08);
  h.say(ada, "ee auto");
  h.run(1500);
  expect(count(h, ada, "jerky")).toBe(5);
  setShare(h, ada, V_FOOD, 0.05);
  h.run(1500);
  expect([count(h, ada, "jerky"), inv.dur[jar]]).toEqual([4, 100]);
  h.host.shutdown();
});

test("Only automatic care plans a distant shore trip before water is critical", () => {
  const { h, ada, me, at } = camp({ place: pond() });
  const c = h.client(ada)!;
  put(h, ada, { x: at.x, z: 4 });
  setShare(h, ada, V_WATER, 0.25);
  h.say(ada, "ee auto water critical");
  h.say(ada, "ee auto");
  h.run(1200);
  expect(h.host.care.busy(c)).toBe(false);
  h.say(ada, "ee auto water auto");
  expect(until(h, () => h.host.care.busy(c), 2)).toBe(true);
  expect(me.own(EE).doing).toMatch(/^To water · 13\d m$/);
  h.say(ada, "ee auto water off");
  h.run(1500);
  expect(h.host.care.busy(c)).toBe(false);
  h.host.shutdown();
});

test("A failed critical search keeps the lead and tries food again", () => {
  const { h, ada, me } = camp();
  const c = h.client(ada)!;
  setShare(h, ada, V_FOOD, 0.04);
  h.say(ada, "ee auto");
  h.run(1200);
  expect([me.own(EE).active, h.host.led.has(c), h.host.care.busy(c)]).toEqual([true, true, false]);
  h.host.items.mint(me, id("jerky"), 1);
  h.run(1400);
  expect(share(h, ada, V_FOOD)).toBeGreaterThan(0.2);
  h.host.shutdown();
});

test("A hit on the occupied seat redirects travel before starting a meal", () => {
  const { h, ada, me, at } = camp({ items: { meat_cooked: 2 } });
  const c = h.client(ada)!, { ents } = h.world;
  const ride = tame(h, ada, "griffin");
  h.say(ada, `ee go ${at.x} ${at.z + 70}`);
  ents.seat[c.ent] = ride.e + 1;
  ents.seatGen[c.ent] = ents.gen[ride.e]!;
  setShare(h, ada, V_FOOD, 0.08);
  h.host.care.step(h.world.tick + 60);
  expect(h.host.care.busy(c)).toBe(false);
  h.host.combat.onHarm.emit(ride.rec, 2, null, at.x - 2, at.z);
  expect(h.host.care.busy(c)).toBe(true);
  expect(me.own(EE).doing).toContain("attacked");
  expect(count(h, ada, "meat_cooked")).toBe(2);
  expect(h.host.care.unsafeLeg(c, at.x - 40, at.z, at.x + 40, at.z, false)).toBe(true);
  expect(h.host.care.unsafeLeg(c, at.x, at.z, at.x + 40, at.z, true)).toBe(false);
  ents.seat[c.ent] = 0;
  h.host.shutdown();
});

test("Looking for supplies leaves the pilot in place and ignores a tame", () => {
  const { h, ada, at } = camp({ items: { hatchet: 1 } });
  const c = h.client(ada)!, { care } = h.host;
  tame(h, ada, "parasaur");
  h.say(ada, "ee auto hunt on");
  h.say(ada, "ee auto");
  expect(care.canSupply(c, id("hide"))).toBe(false);
  creature(h, "parasaur", { x: at.x + 37, z: at.z });
  const st = h.host.ee.state(c)!, before = st.doing;
  expect(care.canSupply(c, id("hide"))).toBe(true);
  expect(care.canSupply(c, id("chitin"))).toBe(false);
  expect([care.busy(c), st.doing]).toEqual([false, before]);
  h.say(ada, "ee auto hunt off");
  expect(care.canSupply(c, id("meat"))).toBe(false);
  expect(care.supply(c, id("hide"))).toBe(false);
  h.host.shutdown();
});

test("A supply trip needs working tools and never replaces a full hotbar", () => {
  const { h, ada, me, at } = camp();
  try {
    const c = h.client(ada)!, { care, items } = h.host, inv = items.inv(me);
    creature(h, "trilobite", { x: at.x + 5, z: at.z });
    h.say(ada, "ee auto");
    const ready = () => care.canSupply(c, id("chitin"));
    expect(ready()).toBe(false);
    items.mint(me, id("pick"), 1, 3, 0, -1, "", FLAG_BLUEPRINT);
    items.mint(me, id("sickle"), 1);
    expect(ready()).toBe(false);
    items.mintAt(me, inv.hotbar, id("hatchet"), 1);
    items.wear(me, inv.hotbar, inv.dur[inv.hotbar]!);
    for (let i = 1; i < HOTBAR_SLOTS; i++) items.mintAt(me, inv.hotbar + i, id("fiber"), 1);
    items.mint(me, id("pick"), 1);
    expect(ready()).toBe(false);
    items.mint(me, id("hatchet"), 1, 2);
    expect(ready()).toBe(true);
    expect(care.supply(c, id("chitin"))).toBe(true);
    expect(inv.quality[inv.hotbar]).toBe(2);
    expect(inv.total(id("fiber"))).toBe(HOTBAR_SLOTS - 1);
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("Worn tools qualify for short trips under boosted settings", () => {
  const { h, ada, me, at } = camp({ rules: { PlayerDamageMultiplier: 5, PlayerHarvestingDamageMultiplier: 5 } });
  try {
    const c = h.client(ada)!, { care, items } = h.host;
    creature(h, "trilobite", { x: at.x + 5, z: at.z });
    h.say(ada, "ee auto");
    items.mint(me, id("hatchet"), 1, 0, 2);
    expect(care.canSupply(c, id("chitin"))).toBe(false);
    items.mint(me, id("hatchet"), 1, 0, 4);
    expect(care.canSupply(c, id("chitin"))).toBe(true);
    h.say(ada, "ee auto inventory off");
    expect(care.canSupply(c, id("chitin"))).toBe(false);
    expect(care.supply(c, id("chitin"))).toBe(false);
  } finally {
    h.host.shutdown();
  }
});

test("An immediate danger rules out a wildlife errand", () => {
  const { h, ada, at } = camp({ items: { hatchet: 1 } });
  const c = h.client(ada)!;
  creature(h, "dodo", { x: at.x + 4, z: at.z });
  creature(h, "raptor", { x: at.x + 7, z: at.z + 5 });
  h.say(ada, "ee auto hunt on");
  h.say(ada, "ee auto");
  expect(h.host.care.canSupply(c, id("meat"))).toBe(false);
  expect(h.host.care.supply(c, id("hide"))).toBe(false);
  h.host.shutdown();
});

test("Turning off hunting cancels even a pending action", () => {
  const { h, ada, at } = camp({ items: { hatchet: 1 } });
  const c = h.client(ada)!, bird = creature(h, "dodo", { x: at.x + 3, z: at.z });
  const before = h.host.survival.value(bird.rec, V_HEALTH);
  h.say(ada, "ee auto hunt on");
  h.say(ada, "ee auto");
  expect(h.host.care.supply(c, id("meat"))).toBe(true);
  expect(until(h, () => c.gatherRef === -bird.rec.pid, 4)).toBe(true);
  h.say(ada, "ee auto hunt off");
  h.run(600);
  expect(h.host.care.busy(c)).toBe(false);
  expect(h.host.survival.value(bird.rec, V_HEALTH)).toBe(before);
  h.host.shutdown();
});

test("A newly owned animal cannot supply a pending wildlife action", () => {
  const { h, ada, me, at } = camp({ items: { hatchet: 1 } });
  const c = h.client(ada)!, { ents } = h.world;
  const dodo = creature(h, "dodo", { x: at.x + 3, z: at.z });
  const before = h.host.survival.value(dodo.rec, V_HEALTH);
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto hunt on");
  h.say(ada, "ee auto");
  expect(h.host.care.supply(c, id("hide"))).toBe(true);
  expect(until(h, () => c.gatherRef === -dodo.rec.pid, 4)).toBe(true);
  dodo.rec.team = ents.team[dodo.e] = me.team;
  h.run(1200);
  expect(h.host.survival.value(dodo.rec, V_HEALTH)).toBe(before);
  expect(h.host.care.busy(c)).toBe(false);
  h.host.shutdown();
});

test("Wildlife errands exclude Cast and animals someone is taming", () => {
  const { h, ada, at } = camp({ items: { hatchet: 1 } });
  const c = h.client(ada)!;
  const actor = creature(h, "dodo", { x: at.x + 4, z: at.z });
  actor.rec.extra.set(COMP_CAST, castTag("Pip", true));
  const other = creature(h, "dodo", { x: at.x + 6, z: at.z });
  other.rec.tame = { affinity: 0, sum: 0, by: c.pid, seen: 0, due: 0 };
  h.say(ada, "ee auto hunt on");
  h.say(ada, "ee auto");
  expect(h.host.care.supply(c, id("hide"))).toBe(false);
  expect(h.host.care.busy(c)).toBe(false);
  h.host.shutdown();
});

test("Disabling processing leaves the campfire and carried meat alone", () => {
  const { h, ada, me, at } = camp({ items: { wood: 2, meat: 1 } });
  const kind = id("campfire");
  const ref = h.world.structs.add(kind, at.x + 6, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000);
  const fire = h.host.fixtures.ensure(ref);
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto process off");
  setShare(h, ada, V_FOOD, 0.3);
  h.say(ada, "ee auto");
  h.run(1700);
  expect([h.host.care.busy(h.client(ada)!), !!fire.fire, count(h, ada, "meat")]).toEqual([false, false, 1]);
  h.host.shutdown();
});

test("A sealed fuel supply rules out a wildlife trip for dinner", () => {
  const { h, ada, me, at } = camp({ items: { hatchet: 1 } });
  const { box } = homeBox(h, ada, { x: at.x, z: at.z + 3 });
  h.host.items.mint(box, id("wood"), 2);
  const kind = id("campfire");
  const ref = h.world.structs.add(kind, at.x + 6, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000);
  h.host.fixtures.ensure(ref);
  creature(h, "dodo", { x: at.x + 4, z: at.z });
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto stores off");
  h.say(ada, "ee auto hunt on");
  setShare(h, ada, V_FOOD, 0.4);
  h.say(ada, "ee auto");
  h.run(1400);
  expect([h.host.care.busy(h.client(ada)!), boxOf(h, box).wood]).toEqual([false, 2]);
  h.host.shutdown();
});

function upperDoor(yaw = 0) {
  const { h, ada, at, me } = camp({ place: ground([]), host: { wild: false } });
  const { ents, structs } = h.world, c = h.client(ada)!, e = c.ent;
  const l = new Lead(c, e, ents.gen[e]!);
  const x = at.x, z = at.z, y = at.y + 3;
  const add = (name: string, distance: number, height: number, turn = yaw) => {
    const k = id(name);
    return structs.add(k, x + (yaw ? distance : 0), height, z + (yaw ? 0 : distance), turn, me.team, h.reg.maxHp[k]!);
  };
  const slab = (d: number) => add("ceiling_wood", d, y - h.reg.halfY[id("ceiling_wood")]!);
  slab(0);
  add("doorframe_wood", 1.5, y + 1.5);
  const shut = id("door_wood"), door = add("door_wood", 1.5, y + h.reg.halfY[shut]!);
  ents.setPosition(e, x, y, z);
  l.gx = x + (yaw ? 5 : 0);
  l.gy = y;
  l.gz = z + (yaw ? 0 : 5);
  let crossed = false;
  const doors = new LedDoors(h.world, h.host.build, {
    walk: lead => { crossed ||= lead.door?.step === DOOR_THROUGH; return ""; },
    look: () => {},
    use: (_, ref, kind, done) => { structs.swap(ref, h.reg.opens[kind]!); done(); },
    done: () => {},
    left: () => {},
  });
  return { h, l, door, shut, doors, slab, crossed: () => crossed,
    stairs: () => add("stairs_wood", 3, y - 1.5, yaw + 32768) };
}

test("A door three metres above empty ground needs a landing on both sides", () => {
  const { h, l, doors, door, shut, slab } = upperDoor(16384);
  try {
    expect(doors.enter(l, door)).toBe(false);
    expect(l.doorUses.size).toBe(0);
    expect(kindAt(h, door)).toBe(shut);
    slab(3);
    expect(doors.enter(l, door)).toBe(true);
    expect(l.door?.ref).toBe(door);
  } finally {
    h.host.shutdown();
  }
});

test("A descending flight of stairs supports an upstairs doorway", () => {
  const { h, l, doors, door, stairs, crossed } = upperDoor();
  try {
    stairs();
    expect(doors.enter(l, door)).toBe(true);
    doors.arrived(l);
    doors.turn(l, l.door!.wake);
    expect(crossed()).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("If a landing disappears during opening he shuts the door from inside", () => {
  const { h, l, doors, door, shut, slab, crossed } = upperDoor();
  try {
    const outside = slab(3);
    expect(doors.enter(l, door)).toBe(true);
    doors.arrived(l);
    expect(kindAt(h, door)).not.toBe(shut);
    h.world.structs.remove(outside);
    doors.turn(l, l.door!.wake);
    expect(crossed()).toBe(false);
    expect(kindAt(h, door)).toBe(shut);
  } finally {
    h.host.shutdown();
  }
});

test("A floor hit keeps the passage open but its removal stops the crossing", () => {
  const { h, l, doors, door, shut, slab } = upperDoor();
  try {
    const outside = slab(3);
    expect(doors.enter(l, door)).toBe(true);
    doors.arrived(l);
    const tick = l.door!.wake;
    doors.turn(l, tick);
    h.world.structs.damage(outside, 1);
    doors.turn(l, tick + 1);
    expect(l.door?.step).toBe(DOOR_THROUGH);
    h.world.structs.remove(outside);
    doors.turn(l, tick + 2);
    expect(l.door?.step).not.toBe(DOOR_THROUGH);
    expect(kindAt(h, door)).toBe(shut);
  } finally {
    h.host.shutdown();
  }
});
