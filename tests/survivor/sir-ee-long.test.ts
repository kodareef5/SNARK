// Sir. EE protects a led survivor, stores the load and tells the player what happened.
import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { EE } from "../../server/ee/ee.ts";
import { JOB_WORK } from "../../server/ee/jobs.ts";
import { LINES, SAY_JOB_YOURS, lineOf, tally } from "../../server/ee/lines.ts";
import { EE_END_STOPPED } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { V_FOOD, V_HEALTH, V_WATER } from "../../shared/sim/vitals.ts";
import { listener } from "../fixtures/module.ts";
import type { Harness } from "../fixtures/net.ts";
import { boxOf, homeBox, said, told, woods } from "../fixtures/wood-run.ts";
import { camp, count, creature, id, look, pilot, pos, press, put, record, survivor, until, yard } from "../kit/kit.ts";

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
