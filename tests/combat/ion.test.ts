// The uplink's ion cannon (server/ion.ts): who may call a strike and from where, the charge and the dish's wait kept over a
// restart, who is warned, where the beam meets the world (a roof, a stranger's shield), whom it spares, and a strike called
// off by a restart, a broken dish or desk, or its caller leaving, with its charge and wait given back.

import { expect, test } from "bun:test";
import { ionOf } from "../../client/core/ion.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { OPERATOR } from "../../server/acts.ts";
import { ION_DAMAGE, ION_WAIT } from "../../server/ion.ts";
import { CMD_ION, RESULT_BUSY, RESULT_COOLDOWN, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK, RESULT_SHORT } from "../../shared/net/protocol.ts";
import { FORM_WHOLE } from "../../shared/content/breaks.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { GONE_TAKEN } from "../../shared/world/structures.ts";
import { city } from "../fixtures/city.ts";
import { strangerShell } from "../fixtures/fields.ts";
import { house } from "../fixtures/house.ts";
import type { Harness } from "../fixtures/net.ts";
import { HOME, deskAt, eyeCamp, lookAt, stand, type EyeCamp } from "../fixtures/sky-eye.ts";
import { id, record, restart, send, survivor, until } from "../kit/kit.ts";

/** A place far from home and from bob's corner, open ground. */
const FIELD = { x: 600, z: 600 };

/** The Reds' camp with the cannon on, ada allowed it and seated, and one charge in the dish. */
function ionCamp(o: { save?: boolean; rules?: Record<string, string | number | boolean> } = {}): EyeCamp & { device: number } {
  const c = eyeCamp({ ...(o.save ? { save: true } : {}), rules: { UplinkIonCannonEnabled: true, UplinkIonCannonWarning: 2, ...o.rules } });
  arm(c.h, c.h.host.skyEye.operating);
  const device = c.h.host.fixtures.find(c.dish)!.pid;
  charge(c.h, device, 1);
  return { ...c, device };
}

/** Lets the Default group fire and seats the cannon's callers as `seat` does. */
function arm(h: Harness, seat: Harness["host"]["ion"]["operating"]): void {
  if (!h.host.permissions.group("Default")!.permissions.includes("Uplink.ion")) expect(h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Uplink.ion" })).toBe("");
  h.host.ion.operating = seat;
}

function charge(h: Harness, device: number, n: number): void {
  expect(h.host.items.mint(h.host.devices.byId.get(device)!.rec, id("ion_charge"), n)).toBe(n);
}

function charges(h: Harness, device: number): number {
  return h.host.items.inv(h.host.devices.byId.get(device)!.rec).total(id("ion_charge"));
}

function fire(h: Harness, s: ClientSession, x: number, z: number, dish = 0): number {
  return send(h, s, CMD_ION, (w) => (w.uint53(dish), w.f32(x), w.f32(z)));
}

const health = (h: Harness, s: ClientSession): number => h.host.survival.value(record(h, s), V_HEALTH);
const hp = (h: Harness, ref: number): number => h.world.structs.chunks[Math.floor(ref / 65536)]!.hp[ref & 0xffff]!;
const logOf = (h: Harness, team: number): string[] => h.host.tribes.logOf(team).map((l) => l.text);

/** Runs until no strike is in warning. */
function landed(h: Harness): void {
  expect(until(h, () => h.host.ion.warning === 0, 30)).toBe(true);
  h.run(200);
}

/** Bob, of the Blues, standing in the open at (x, z), unhurt. */
function bobAt(c: EyeCamp, x: number, z: number, y?: number): void {
  stand(c.h, c.h.ent(c.bob), x, z, y);
  c.h.run(200);
}

test("a strike is refused off, without leave, below the rank, unseated, without signal or charge, and waiting", () => {
  const c = eyeCamp({ rules: { UplinkIonCannonWarning: 1 } });
  const { h, ada, me } = c;
  const device = h.host.fixtures.find(c.dish)!.pid;
  h.host.ion.operating = h.host.skyEye.operating;
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_DENIED);
  c.setting("UplinkIonCannonEnabled", true);
  // The permission is off by default.
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_DENIED);
  arm(h, h.host.skyEye.operating);
  // The dish lets only its tribe's owners fire.
  record(h, ada).rank = 0;
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_DENIED);
  record(h, ada).rank = 2;
  c.sit(me, -1);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_DENIED);
  c.sit(me, deskAt(h, 600, 120, c.team));
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_FAR);
  c.sit(me, c.desk);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_SHORT);
  // A place off the map, a dish that is not hers, and a short command are results too.
  for (const [x, z] of [[-1, 10], [10, 1e6], [Number.NaN, 10]] as const) expect(fire(h, ada, x, z)).toBe(RESULT_INVALID);
  expect(send(h, ada, CMD_ION, (w) => w.f32(1))).toBe(RESULT_INVALID);
  expect(fire(h, ada, FIELD.x, FIELD.z, 12345)).toBe(RESULT_DENIED);
  charge(h, device, 2);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  expect(ionOf(ada).answer).toMatchObject({ dish: device, code: RESULT_OK });
  // One strike in warning a dish; once it fell, the dish waits.
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_BUSY);
  landed(h);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_COOLDOWN);
  expect(ionOf(ada).answer!.ready).toBe(h.host.ion.readyOf(device));
  expect(charges(h, device)).toBe(1);
});

test("the charge is burned and the dish's wait kept over a restart; an admin does not wait", () => {
  const c = ionCamp({ save: true, rules: { UplinkIonCannonWarning: 0 } });
  const { h, ada, device } = c;
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(charges(h, device)).toBe(0);
  const ready = h.host.ion.readyOf(device);
  expect(ready).toBeGreaterThan(h.world.tick + 3500 * 30);
  expect(logOf(h, c.team).some((l) => l.includes(`called an ion strike`) && l.includes("600, 600"))).toBe(true);
  h.run(500);
  const next = restart(h);
  const back = survivor(next, "ada");
  next.run(300);
  const desk = c.desk;
  arm(next, () => desk);
  expect(next.host.ion.readyOf(device)).toBe(ready);
  charge(next, device, 1);
  expect(fire(next, back, FIELD.x, FIELD.z)).toBe(RESULT_COOLDOWN);
  expect(next.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Uplink.admin" })).toBe("");
  expect(fire(next, back, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  expect(next.host.ion.readyOf(device)).toBe(ready);
  next.host.shutdown();
});

test("the warning reaches bodies near and a sky eye over the place, not a body far off", () => {
  const c = ionCamp({ rules: { UplinkIonCannonWarning: 4 } });
  const { h, ada, bob } = c;
  const place = { x: 1000, z: 1000 };
  // Bob is 140 m off; cid, a Red, is 1,190 m off, as is ada, who looks at the place from the sky.
  const cid = survivor(h, "cid", { at: { x: 40, z: 300 } });
  lookAt(c, place.x, place.z);
  expect(fire(h, ada, place.x, place.z)).toBe(RESULT_OK);
  h.run(300);
  for (const [s, told] of [[ada, true], [bob, true], [cid, false]] as const) expect([s === ada ? "ada" : s === bob ? "bob" : "cid", ionOf(s).strikes.length > 0]).toEqual([s === ada ? "ada" : s === bob ? "bob" : "cid", told]);
  const k = ionOf(bob).strikes[0]!;
  expect([k.x, k.z, k.radius, k.warning, k.struck]).toEqual([place.x, place.z, 10, 4 * 30, -1]);
  // One come near during the warning is told within a second.
  stand(h, h.ent(cid), 980, 900);
  h.run(1100);
  expect(ionOf(cid).strikes.length).toBe(1);
  landed(h);
  for (const s of [ada, bob, cid]) expect(ionOf(s).strikes[0]!.struck).toBeGreaterThan(0);
});

test("the firing dish measures target range along the ground before spending", () => {
  const c = ionCamp();
  const { h, ada, device } = c;
  const dish = h.host.devices.byId.get(device)!;
  const x = dish.x + 60, z = dish.z;
  c.setting("UplinkIonCannonRange", 59.9);
  expect(fire(h, ada, x, z)).toBe(RESULT_FAR);
  expect([charges(h, device), h.host.ion.readyOf(device), h.host.ion.warning]).toEqual([1, 0, 0]);
  c.setting("UplinkIonCannonRange", 60);
  expect(fire(h, ada, x, z)).toBe(RESULT_OK);
});

test("warning reach includes its ground edge and stays fixed for each strike", () => {
  const c = ionCamp({ rules: { UplinkIonCannonCooldown: 0, UplinkIonCannonWarning: 4 } });
  const { h, ada, bob, device } = c;
  charge(h, device, 1);
  lookAt(c, FIELD.x, FIELD.z);
  bobAt(c, FIELD.x + 31, FIELD.z);
  c.setting("UplinkIonCannonWarnReach", 30);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  expect(ionOf(ada).strikes.length).toBe(1);
  c.setting("UplinkIonCannonWarnReach", 50);
  h.run(1100);
  expect(ionOf(bob).strikes.length).toBe(0);
  stand(h, h.ent(bob), FIELD.x + 30, FIELD.z, 10);
  h.run(1100);
  expect(ionOf(bob).strikes.length).toBe(1);
  landed(h);
  bobAt(c, FIELD.x + 49, FIELD.z);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  h.run(100);
  expect(ionOf(bob).strikes.at(-1)?.struck).toBe(-1);
});

test("a restart refunds the exact cost across the dish and its caller", () => {
  const c = ionCamp({ save: true, rules: { UplinkIonCannonWarning: 60 } });
  const { h, ada, device } = c;
  c.setting("UplinkIonCannonChargesPerStrike", 6);
  charge(h, device, 4);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_SHORT);
  expect([charges(h, device), h.host.ion.warning, h.host.ion.readyOf(device)]).toEqual([5, 0, 0]);
  charge(h, device, 1);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  expect(charges(h, device)).toBe(0);
  c.setting("UplinkIonCannonChargesPerStrike", 2);
  charge(h, device, 3);
  h.host.items.mint(h.host.devices.byId.get(device)!.rec, id("element"), 10000);
  h.run(500);
  const next = restart(h);
  const back = survivor(next, "ada");
  next.run(300);
  expect(charges(next, device)).toBe(5);
  expect(next.host.items.inv(record(next, back)).total(id("ion_charge"))).toBe(4);
  expect(next.host.ion.readyOf(device)).toBe(0);
  next.host.shutdown();
});

test("the structure multiplier scales a built hit and leaves body damage alone", () => {
  const c = ionCamp({ rules: { UplinkIonCannonCooldown: 0, UplinkIonCannonDamage: 40 } });
  const { h, ada, bob, device } = c;
  charge(h, device, 1);
  const kind = h.reg.index.get("core:foundation_stone")!;
  const ref = h.world.structs.add(kind, FIELD.x + 4, h.reg.halfY[kind]!, FIELD.z, 0, c.blues, 10000);
  const hit = (): number => {
    bobAt(c, FIELD.x - 1, FIELD.z);
    const before = hp(h, ref);
    expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
    landed(h);
    expect(h.host.combat.last.victim).toBe(record(h, bob).pid);
    return before - hp(h, ref);
  };
  const base = hit(), body = h.host.combat.last.damage;
  expect(base).toBeGreaterThan(0);
  expect(body).toBeGreaterThan(0);
  c.setting("UplinkIonCannonStructureDamageMultiplier", 0.5);
  expect(hit()).toBeCloseTo(base / 2, 2);
  expect(h.host.combat.last.damage).toBeCloseTo(body, 2);
});

test("the shield multiplier scales both a direct beam and the blast beside it", () => {
  const c = ionCamp({ rules: { UplinkIonCannonCooldown: 0, UplinkIonCannonDamage: 100 } });
  const { h, ada, device } = c;
  charge(h, device, 2);
  const shield = c.fields.m!.fields.raise(strangerShell(FIELD.x, 0, FIELD.z, 12, { owner: c.blues }));
  h.run(100);
  const hit = (offset: number): number => {
    c.fields.lines.length = 0;
    expect(fire(h, ada, FIELD.x + offset, FIELD.z)).toBe(RESULT_OK);
    landed(h);
    const hits = c.fields.lines.filter((line) => line.startsWith(`struck ${shield} `));
    expect(hits.length).toBe(1);
    return Number(hits[0]!.split(" ")[2]);
  };
  const edge = hit(15);
  expect(edge).toBeGreaterThan(0);
  expect(edge).toBeLessThan(100);
  c.setting("UplinkIonCannonShieldDamageMultiplier", 0.25);
  expect(Math.abs(hit(15) - edge / 4)).toBeLessThan(1);
  expect(hit(0)).toBe(25);
});

test("ion settings refuse invalid values and keep their defaults", () => {
  const { h } = ionCamp();
  const rules = h.host.rules;
  for (const [setting, value, bad] of [
    ["UplinkIonCannonWarnReach", 1000, [-1, 100001]],
    ["UplinkIonCannonRange", 0, [-1, 100001]],
    ["UplinkIonCannonChargesPerStrike", 1, [0, 1.5, 101]],
    ["UplinkIonCannonStructureDamageMultiplier", 1, [-1, 101]],
    ["UplinkIonCannonShieldDamageMultiplier", 1, [-1, 101]],
  ] as const) {
    for (const n of bad) expect(rules.assign(setting, String(n), "console")).toContain("wants");
    expect(rules.num(setting)).toBe(value);
  }
  expect(rules.assign("UplinkIonCannonNamesCaller", "maybe", "console")).toContain("wants True or False");
  expect(rules.on("UplinkIonCannonNamesCaller")).toBe(false);
});

test("a roof takes the strike and the stranger under it lives; in the open he does not", () => {
  const c = ionCamp({ rules: { UplinkIonCannonCooldown: 0 } });
  const { h, ada, bob, device } = c;
  const b = house(h.world.structs, 0, FIELD.x, FIELD.z, c.blues);
  b.room(0, 0, 2);
  const roof = b.at("ceiling_stone", 1, 1, 4, 0), floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
  bobAt(c, FIELD.x + 3, FIELD.z + 3, floor);
  const [life, full] = [health(h, bob), hp(h, roof)];
  expect(fire(h, ada, FIELD.x + 2, FIELD.z + 2)).toBe(RESULT_OK);
  landed(h);
  expect(hp(h, roof)).toBeLessThan(full);
  expect(health(h, bob)).toBe(life);
  expect(logOf(h, c.blues).some((l) => l.startsWith("An enemy ion strike hit"))).toBe(true);
  // The told height is the roof's top, not the ground's.
  expect(ionOf(ada).strikes[0]?.y ?? ionOf(bob).strikes[0]!.y).toBeGreaterThan(3);
  bobAt(c, FIELD.x + 40, FIELD.z);
  charge(h, device, 1);
  expect(fire(h, ada, FIELD.x + 40, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(health(h, bob)).toBeLessThan(life);
});

test("a stranger's shield over the place takes it whole and nothing under is harmed", () => {
  const c = ionCamp();
  const { h, ada, bob } = c;
  const wall = h.world.structs.add(h.reg.index.get("core:wall_stone")!, FIELD.x + 2, 1.5, FIELD.z, 0, c.blues, 10000);
  bobAt(c, FIELD.x, FIELD.z);
  const shield = c.fields.m!.fields.raise(strangerShell(FIELD.x, 0, FIELD.z, 12, { owner: c.blues })) as number;
  h.run(200);
  const life = health(h, bob);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(c.fields.lines.filter((l) => l.startsWith(`struck ${shield} `))).toEqual([`struck ${shield} ${ION_DAMAGE}`]);
  expect([health(h, bob), hp(h, wall)]).toEqual([life, 10000]);
  expect(h.host.ion.stats.shielded).toBe(1);
  expect(ionOf(bob).strikes[0]!.shield).toBe(true);
});

test("on a PvE server the strike spares other tribes, and it always spares the caller's own", () => {
  const c = ionCamp({ rules: { UplinkIonCannonCooldown: 0 } });
  const { h, ada, bob, device } = c;
  charge(h, device, 2);
  // Dee of the Reds stands with bob in the open, beside a foundation of each tribe.
  const dee = survivor(h, "dee", { tribe: "Reds", at: { x: HOME.x + 1, z: HOME.z } });
  expect(record(h, dee).team).toBe(c.team);
  const k = h.reg.index.get("core:foundation_stone")!;
  const [ours, theirs] = [c.team, c.blues].map((t, i) => h.world.structs.add(k, FIELD.x - 3 + i * 6, h.reg.halfY[k]!, FIELD.z + 3, 0, t, 10000)) as [number, number];
  stand(h, h.ent(dee), FIELD.x - 1, FIELD.z);
  bobAt(c, FIELD.x + 1, FIELD.z);
  const [lifeBob, lifeDee] = [health(h, bob), health(h, dee)];
  expect(h.host.rules.assign("serverPVE", "True", "console")).toBe("");
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect([health(h, bob), health(h, dee), hp(h, ours), hp(h, theirs)]).toEqual([lifeBob, lifeDee, 10000, 10000]);
  expect(h.host.rules.assign("serverPVE", "False", "console")).toBe("");
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(health(h, bob)).toBeLessThan(lifeBob);
  expect(hp(h, theirs)).toBeLessThan(10000);
  expect([health(h, dee), hp(h, ours)]).toEqual([lifeDee, 10000]);
});

test("the strike is its caller's against the city: its breaks cap and a tribe's protect radius on PvE", () => {
  const walls = [0, 1, 2, 3].map((k) => ({ shape: "wall8" as const, finish: "limestucco" as const, x: 100 + k * 3, z: 100 + (k % 2) * 3 }));
  const c = city(walls);
  const { h } = c;
  const ada = record(h, survivor(h, "ada"));
  expect(h.host.rules.assign("CityBreaksPerMinute", "2", "console")).toBe("");
  h.host.ion.landAt(ada, 104.5, 101.5, 12, 1e6);
  expect(c.refs.filter((r) => c.form(r) !== FORM_WHOLE).length).toBe(2);
  // A wall within 12 m of what dot's tribe built is spared as theirs: from carl's strike on PvE, from dot's own always.
  const d = city([{ shape: "wall8", finish: "limestucco", x: 100, z: 100 }]);
  const [carl, dot] = [record(d.h, survivor(d.h, "carl")), record(d.h, survivor(d.h, "dot"))];
  d.h.world.structs.add(d.h.reg.index.get("core:wall")!, 110, 1.5, 100, 0, dot.team, 100);
  expect(d.h.host.rules.assign("serverPVE", "True", "console")).toBe("");
  d.h.host.ion.landAt(carl, 100, 100.5, 6, 1e6);
  expect(d.h.host.rules.assign("serverPVE", "False", "console")).toBe("");
  d.h.host.ion.landAt(dot, 100, 100.5, 6, 1e6);
  expect(d.form(d.refs[0]!)).toBe(FORM_WHOLE);
  d.h.host.ion.landAt(carl, 100, 100.5, 6, 1e6);
  expect(d.form(d.refs[0]!)).not.toBe(FORM_WHOLE);
});

test("a restart during the warning calls it off and gives back the charge and the wait", () => {
  const c = ionCamp({ save: true, rules: { UplinkIonCannonWarning: 60 } });
  const { h, ada, device } = c;
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  expect(charges(h, device)).toBe(0);
  h.run(500);
  const next = restart(h);
  survivor(next, "ada");
  next.run(300);
  expect([charges(next, device), next.host.ion.readyOf(device), next.host.ion.warning]).toEqual([1, 0, 0]);
  expect(next.host.devices.byId.get(device)!.rec.part(ION_WAIT)!.until).toBe(0);
  expect(logOf(next, c.team).some((l) => l.endsWith("called off: the server restarted. Its charge is back in the uplink."))).toBe(true);
  next.host.shutdown();
});

test("a broken dish or desk calls the strike off; the charge goes back to the dish, or to the caller", () => {
  const c = ionCamp({ rules: { UplinkIonCannonWarning: 30 } });
  const { h, ada, me, bob, device } = c;
  bobAt(c, FIELD.x, FIELD.z);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  h.run(300);
  h.world.structs.remove(c.desk, GONE_TAKEN, h.world.tick);
  h.run(100);
  expect([h.host.ion.warning, charges(h, device), h.host.ion.readyOf(device)]).toEqual([0, 1, 0]);
  expect(ionOf(bob).strikes[0]!.off).toBe(true);
  // Again from a new desk, and the dish taken away: the charge goes to ada.
  const desk = deskAt(h, h.world.ents.x[h.ent(ada)]! - 3, h.world.ents.z[h.ent(ada)]!, c.team);
  c.sit(me, desk);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  h.run(300);
  h.world.structs.remove(c.dish, GONE_TAKEN, h.world.tick);
  h.run(100);
  expect([h.host.ion.warning, h.host.ion.stats.landed, h.host.items.inv(record(h, ada)).total(id("ion_charge"))]).toEqual([0, 0, 1]);
  expect(logOf(h, c.team).some((l) => l.endsWith("its uplink was broken. Its charge went back to its caller."))).toBe(true);
});

test("a caller who leaves the tribe during the warning calls the strike off", () => {
  const c = ionCamp({ rules: { UplinkIonCannonWarning: 30 } });
  const { h, device } = c;
  const dee = survivor(h, "dee", { tribe: "Reds", at: { x: HOME.x + 1, z: HOME.z } });
  h.client(dee)!.admin = false;
  h.host.devices.at(c.dish)!.bag.fire = 0;
  c.sit(h.client(dee)!, c.desk);
  expect(fire(h, dee, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  h.run(300);
  expect(h.say(dee, "tribe leave").join(" ")).toContain("You left");
  h.run(100);
  expect([h.host.ion.warning, h.host.ion.stats.landed, charges(h, device), h.host.ion.readyOf(device)]).toEqual([0, 0, 1, 0]);
  expect(logOf(h, c.team).some((l) => l.includes("called off: its caller left the tribe. Its charge is back in the uplink."))).toBe(true);
});
