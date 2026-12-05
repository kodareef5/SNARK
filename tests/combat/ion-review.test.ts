// A second look at the ion cannon (server/ion.ts): ways round its wait, what a strike from the sky tells its victims of
// who fired and from where, and the edges of its money.

import { expect, test } from "bun:test";
import { OPERATOR } from "../../server/acts.ts";
import { STANCE_NEUTRAL } from "../../server/behavior.ts";
import { CMD_ION, CMD_STRUCT, EVENT_DEATH, RESULT_INVALID, RESULT_OK, RESULT_WAIT } from "../../shared/net/protocol.ts";
import { ionOf } from "../../client/core/ion.ts";
import { STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import { GONE_TAKEN } from "../../shared/world/structures.ts";
import { strangerShell } from "../fixtures/fields.ts";
import type { ClientSession } from "../../client/core/session.ts";
import type { Harness } from "../fixtures/net.ts";
import { deskAt, eyeCamp, litDish, stand, type EyeCamp } from "../fixtures/sky-eye.ts";
import { id, record, send, tame, until } from "../kit/kit.ts";

const FIELD = { x: 600, z: 600 };

function ionCamp(rules: Record<string, string | number | boolean> = {}): EyeCamp & { device: number } {
  const c = eyeCamp({ rules: { UplinkIonCannonEnabled: true, UplinkIonCannonWarning: 1, ...rules } });
  if (!c.h.host.permissions.group("Default")!.permissions.includes("Uplink.ion")) expect(c.h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Uplink.ion" })).toBe("");
  c.h.host.ion.operating = c.h.host.skyEye.operating;
  const device = c.h.host.fixtures.find(c.dish)!.pid;
  expect(c.h.host.items.mint(c.h.host.devices.byId.get(device)!.rec, id("ion_charge"), 1)).toBe(1);
  return { ...c, device };
}

const fire = (h: Harness, s: ClientSession, x: number, z: number): number => send(h, s, CMD_ION, (w) => (w.uint53(0), w.f32(x), w.f32(z)));

function landed(h: Harness): void {
  expect(until(h, () => h.host.ion.warning === 0, 30)).toBe(true);
  h.run(60);
}

test("a dish that waits after a strike is not picked up, to set down ready again", () => {
  const c = ionCamp({ AlwaysAllowStructurePickup: true });
  const { h, ada, device } = c;
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(h.host.ion.readyOf(device)).toBeGreaterThan(h.world.tick);
  // Emptied, as a pickup asks.
  h.host.items.burnAll(h.host.devices.byId.get(device)!.rec);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(c.dish), w.u8(STRUCT_PICKUP)))).toBe(RESULT_WAIT);
});

test("a tame struck from the sky does not set off after the caller at her desk", () => {
  const c = ionCamp({ UplinkIonCannonDamage: 40 });
  const { h, ada } = c;
  const { bob } = c;
  stand(h, h.ent(bob), FIELD.x - 20, FIELD.z);
  h.run(100);
  const beast = tame(h, bob, "raptor", { at: { x: FIELD.x + 2, z: FIELD.z }, level: 30 });
  expect(h.host.creatures.mind.stance[beast.e]).toBe(STANCE_NEUTRAL);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  expect(until(h, () => h.host.ion.warning === 0, 30)).toBe(true);
  expect(h.host.combat.last.victim).toBe(beast.rec.pid);
  expect(h.host.creatures.mind.targetOf(beast.e)).not.toBe(h.ent(ada));
});

test("one killed by a strike is not told the caller's name", () => {
  const c = ionCamp();
  const { h, ada, bob } = c;
  stand(h, h.ent(bob), FIELD.x + 1, FIELD.z);
  h.run(100);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  const death = bob.events.find((ev) => ev.kind === EVENT_DEATH);
  expect(death).toBeDefined();
  expect(death!.name).toBe("someone");
  expect(bob.log.find((line) => line.text.includes("is coming down"))?.text).toBe("An ion strike is coming down at 600, 600.");
});

test("a named strike gives initial and late warnings and credits the same tribe", () => {
  const c = ionCamp({ UplinkIonCannonWarning: 4, UplinkIonCannonWarnReach: 100 });
  const { h, ada, bob } = c;
  const tribe = "海".repeat(24);
  expect(h.host.tribes.rename(record(h, ada), tribe)).toBe("");
  c.setting("UplinkIonCannonNamesCaller", true);
  const e = h.ent(ada);
  const x = Math.round(h.world.ents.x[e]! + 60), z = Math.round(h.world.ents.z[e]!);
  expect(fire(h, ada, x, z)).toBe(RESULT_OK);
  c.setting("UplinkIonCannonNamesCaller", false);
  stand(h, h.ent(bob), x + 1, z);
  h.run(2200);
  const warning = `An ion strike from ${tribe} is coming down at ${x}, ${z}.`;
  for (const s of [ada, bob]) expect(s.log.filter((line) => line.text === warning).length).toBe(1);
  landed(h);
  expect(bob.events.find((ev) => ev.kind === EVENT_DEATH)?.name).toBe(tribe);
});

test("the strike's blast names nobody to those who hear it", () => {
  const c = ionCamp();
  const { h, ada } = c;
  const heard: (string | null)[] = [];
  h.host.projectiles.heard.push((kind, _x, _z, by) => void (kind === "blast" && heard.push(by)));
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(heard).toEqual([null]);
});

test("a strike lands though its caller logged off during the warning", () => {
  const c = ionCamp({ UplinkIonCannonWarning: 5 });
  const { h, ada } = c;
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  ada.close();
  h.run(300);
  landed(h);
  expect([h.host.ion.stats.landed, h.host.ion.stats.off]).toEqual([1, 0]);
});

test("on a PvE server a strike leaves a stranger's shield whole", () => {
  const c = ionCamp();
  const { h, ada } = c;
  const shield = c.fields.m!.fields.raise(strangerShell(FIELD.x, 0, FIELD.z, 12, { owner: c.blues })) as number;
  h.run(100);
  expect(h.host.rules.assign("serverPVE", "True", "console")).toBe("");
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(c.fields.lines.filter((l) => l.startsWith(`struck ${shield} `))).toEqual([]);
});

test("a charge given back goes to the caller when the dish is full, else is lost", () => {
  const c = ionCamp({ UplinkIonCannonWarning: 30 });
  const { h, ada, device } = c;
  const dish = h.host.devices.byId.get(device)!.rec, me = record(h, ada);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  const fill = (rec: typeof me): void => void h.host.items.mint(rec, id("element"), 100000);
  fill(dish);
  h.world.structs.remove(c.desk, GONE_TAKEN, h.world.tick);
  h.run(100);
  expect([h.host.ion.warning, h.host.items.inv(me).total(id("ion_charge"))]).toEqual([0, 1]);
  // Again with both full: the charge is lost and the log says so; the wait is given back all the same.
  const desk = deskAt(h, h.world.ents.x[h.ent(ada)]! - 3, h.world.ents.z[h.ent(ada)]!, c.team);
  c.sit(c.me, desk);
  h.host.items.burnAll(dish);
  h.host.items.mint(dish, id("ion_charge"), 1);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  h.host.items.burnItem(me, id("ion_charge"), 1);
  fill(me);
  fill(dish);
  h.world.structs.remove(desk, GONE_TAKEN, h.world.tick);
  h.run(100);
  expect([h.host.ion.warning, h.host.ion.readyOf(device)]).toEqual([0, 0]);
  expect(h.host.tribes.logOf(c.team).some((l) => l.text.endsWith("its desk was broken. Its charge was lost."))).toBe(true);
});

test("strikes due in one tick land at most two a tick", () => {
  const c = ionCamp({ UplinkIonCannonWarning: 1 });
  const { h, ada } = c;
  h.host.items.mint(record(h, ada), id("piece_uplink"), 2);
  const dishes = [c.dish, litDish(h, ada, -4, 0), litDish(h, ada, 0, -4)].map((ref) => h.host.fixtures.find(ref)!.pid);
  for (const d of dishes.slice(1)) h.host.items.mint(h.host.devices.byId.get(d)!.rec, id("ion_charge"), 1);
  expect(dishes.map((d) => h.host.ion.fire(c.me, d, FIELD.x + dishes.indexOf(d) * 30, FIELD.z))).toEqual([RESULT_OK, RESULT_OK, RESULT_OK]);
  const landed: number[] = [];
  for (let k = 0; k < 40 && h.host.ion.warning > 0; k++) {
    const before = h.host.ion.stats.landed;
    h.server.tick();
    if (h.host.ion.stats.landed > before) landed.push(h.host.ion.stats.landed - before);
  }
  expect(landed).toEqual([2, 1]);
});

// Questions for the owner, not bugs: each is a rule to choose.
// The wait is the dish's: a dish demolished after a strike (half its materials back) and built again fires at once, and a
// survivor's own dishes that join a tribe pass UplinkMaxPerTribe. A wait kept by the tribe would end both.
test.todo("a tribe's dishes share one wait, so a new dish does not fire at once");
// 16,000 units of collapse work, meant as about 1 ms, take 5 to 25 ms in the fortress. Counting what `dependents` finds at
// its cost keeps what falls the same and spreads the fall over more ticks.
test.todo("a tick of a fall in the 20,000-piece fortress stays under 4 ms");
// Turning UplinkIonCannonEnabled off does not call off strikes in warning.
test.todo("a strike in warning is called off when the cannon is turned off");

test("a refused strike tells nothing of the wait on another tribe's dish", () => {
  const c = ionCamp();
  const { h, ada, bob, device } = c;
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(h.host.ion.readyOf(device)).toBeGreaterThan(h.world.tick);
  // Bob is no Red and sits at no desk: he names the Reds' dish and a place off the map.
  expect(send(h, bob, CMD_ION, (w) => (w.uint53(device), w.f32(Number.NaN), w.f32(0)))).toBe(RESULT_INVALID);
  h.run(100);
  expect(ionOf(bob).answer).toMatchObject({ dish: device, code: RESULT_INVALID, ready: 0 });
});
