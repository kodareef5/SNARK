import { expect, test } from "bun:test";
import { concealed } from "../../server/basilisk.ts";
import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import { DIG_TICKS } from "../../shared/sim/burrow.ts";
import { stepCreature } from "../../shared/sim/creature-actions.ts";
import { Body, BTN_CROUCH, BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { V_FOOD, V_TORPOR } from "../../shared/sim/vitals.ts";
import { ACT_COOL, ACT_EQUIP, ACT_NONE } from "../../shared/sim/weapon.ts";
import { flatWorld } from "../fixtures/world.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";
import { camp, creature, id, look, pilot, press, ride, survivor, tame, until } from "../kit/kit.ts";

test("a flush stone foundation blocks burrowing and a tired Basilisk rises", () => {
  const w = flatWorld(), b = new Body(), foundation = w.kind("core:foundation_stone");
  const kind = w.kind("core:basilisk"), p = w.reg.tamedMove[kind]!, c = w.reg.combat[kind]!;
  b.x = b.z = 64;
  b.grounded = true;
  b.stamina = 50000;
  const tick = (button = 0) => stepCreature(w, b, 0, 0, 0, 0, button, button, p, c, TICK_DT);
  w.structs.add(foundation, b.x, -w.reg.halfY[foundation]!, b.z, 0, 1, 10000);
  tick(BTN_SECONDARY);
  expect(b.act).toBe(ACT_NONE);
  b.x += 10;
  tick(BTN_SECONDARY);
  expect(b.act).toBe(ACT_EQUIP);
  for (let t = 0; t < TICK_RATE; t++) tick();
  expect(b.creatureMode).toBe(1);
  b.stamina = 1;
  tick();
  expect(b.act).toBe(ACT_COOL);
  expect(b.creatureMode).toBe(0);
});

test("a second press reverses only the part of the dive already played", () => {
  const w = flatWorld(), b = new Body(), kind = w.kind("core:basilisk");
  const p = w.reg.tamedMove[kind]!, c = w.reg.combat[kind]!;
  b.x = b.z = 64;
  b.grounded = true;
  b.stamina = 50000;
  const tick = (button = 0) => stepCreature(w, b, 0, 0, 0, 0, button, button, p, c, TICK_DT);
  tick(BTN_SECONDARY);
  for (let i = 0; i < 11; i++) tick();
  tick(BTN_SECONDARY);
  expect(b.act).toBe(ACT_COOL);
  expect(b.creatureSide).toBe(1);
  expect(b.actTicks).toBe(DIG_TICKS - 11);
  for (let i = 0; i < 11; i++) tick();
  expect(b.act).toBe(ACT_NONE);
  expect(b.creatureSide).toBe(0);
});

test("a wild Basilisk takes a fertilized Rex egg after knockout", () => {
  const { h, at, me } = camp({ rules: { TamingSpeedMultiplier: 2 } });
  try {
    const { rec } = creature(h, "basilisk", { x: at.x, z: at.z + 4 }, 1);
    const { items, survival } = h.host;
    survival.add(rec, V_TORPOR, 10000);
    h.run(100);
    expect(rec.out).toBe(true);
    survival.add(rec, V_FOOD, -100);
    const egg = id("rex_egg_fertile");
    items.mint(rec, egg, 1);
    rec.tame!.by = me.pid;
    h.run(600);
    expect(rec.team).toBe(me.team);
    expect(rec.out).toBe(false);
    expect(items.inv(rec).total(egg)).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a burrowing Basilisk spends stamina and rider oxygen until a hit", () => {
  const { h, ada, me } = camp();
  try {
    const { e, rec } = tame(h, ada, "basilisk", { saddled: true });
    ride(h, ada, e);
    const { ents } = h.world, p = pilot(h, ada);
    p.yaw = p.pitch = 0;
    expect(until(h, () => ents.yaw[e] === 0, 4)).toBe(true);
    const before = ents.stamina[e]!, start = ents.z[e]!;
    press(h, ada, BTN_SECONDARY);
    expect(ents.act[e]).toBe(ACT_EQUIP);
    expect(concealed(h.world, e)).toBe(false);
    h.run(1100);
    expect(concealed(h.world, h.ent(ada))).toBe(true);
    expect(ada.own.creatureMode).toBe(1);
    expect(h.host.survival.isSubmerged(me)).toBe(true);
    p.moveZ = 1;
    press(h, ada, BTN_PRIMARY);
    h.run(700);
    expect(ents.act[e]).toBe(ACT_NONE);
    expect(ents.stamina[e]).toBeLessThan(before);
    expect(ents.z[e]!).toBeGreaterThan(start + 1);
    h.host.combat.onHarm.emit(rec, 1);
    expect(ents.hold[e]).toBe(0);
    expect(concealed(h.world, e)).toBe(false);
    expect(ents.act[e]).toBe(ACT_COOL);
    h.run(1200);
    expect(h.host.survival.isSubmerged(me)).toBe(false);
    press(h, ada, BTN_SECONDARY);
    expect(ents.act[e]).toBe(ACT_NONE);
    h.run(2000);
    press(h, ada, BTN_SECONDARY);
    expect(ents.act[e]).toBe(ACT_EQUIP);
    h.host.combat.onHarm.emit(me, 1);
    expect(ents.hold[e]).toBe(1);
    expect(ents.act[e]).toBe(ACT_COOL);
    h.run(500);
    expect(ents.act[e]).toBe(ACT_NONE);
  } finally { h.host.shutdown(); }
});

artTest("a rifle shot into the mound forces the buried rider back up", () => {
  const { h, ada, me, at } = camp({ tribe: "Reds" });
  try {
    const bob = survivor(h, "bob", { at: { x: at.x + 12, z: at.z }, tribe: "Blues" });
    const { e } = tame(h, bob, "basilisk", { saddled: true });
    ride(h, bob, e);
    press(h, bob, BTN_SECONDARY);
    h.run(1300);
    const { ents } = h.world;
    expect(ents.y[h.ent(bob)]!).toBeLessThan(ents.y[e]! - 2);
    look(h, ada, { x: ents.x[e]!, y: ents.y[e]! + .24, z: ents.z[e]! });
    h.host.projectiles.launch(h.client(ada)!, me, id("rifle"), 0, id("round_rifle"), 1);
    expect(h.host.projectiles.lastEnd.on).toBe(e);
    expect(ents.act[e]).toBe(ACT_COOL);
    h.run(1200);
    expect(ents.y[h.ent(bob)]!).toBeGreaterThan(ents.y[e]!);
  } finally { h.host.shutdown(); }
});

test("turrets lose the buried pair and reacquire them on surfacing", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds" });
  try {
    const bob = survivor(h, "bob", { at: { x: at.x + 14, z: at.z + 2 }, tribe: "Blues", god: true });
    const { e } = tame(h, bob, "basilisk", { saddled: true });
    ride(h, bob, e);
    press(h, bob, BTN_SECONDARY);
    h.run(1100);
    expect(concealed(h.world, e)).toBe(true);
    turret(h, ada, 0, 2);
    h.run(2000);
    expect(h.host.mounts.shots).toBe(0);
    press(h, bob, BTN_SECONDARY);
    expect(until(h, () => h.host.mounts.shots > 0, 6)).toBe(true);
  } finally { h.host.shutdown(); }
});

test("a rider can spend a loaded rocket only after the Basilisk surfaces", () => {
  const { h, ada, me } = camp({ items: { rocket_launcher: 1, rocket: 2 } });
  try {
    const { e } = tame(h, ada, "basilisk", { saddled: true });
    const { items, projectiles } = h.host;
    const slot = takeInHand(h, ada, id("rocket_launcher"));
    expect(items.load(me, slot, id("rocket"), 1)).toBe(1);
    ride(h, ada, e);
    pilot(h, ada).pitch = 0;
    press(h, ada, BTN_SECONDARY);
    h.run(1100);
    press(h, ada, BTN_CROUCH);
    expect(projectiles.fired).toBe(0);
    press(h, ada, BTN_SECONDARY);
    press(h, ada, BTN_CROUCH);
    expect(projectiles.fired).toBe(0);
    h.run(800);
    const inv = items.inv(me), durability = inv.dur[slot]!;
    press(h, ada, BTN_CROUCH);
    expect(projectiles.fired).toBe(1);
    expect(projectiles.flyingCount).toBe(1);
    expect(inv.loaded[slot]).toBe(0);
    expect(inv.dur[slot]).toBe(durability - 1);
  } finally { h.host.shutdown(); }
});

artTest("the Basilisk's bite poisons prey for ten seconds", () => {
  const { h, ada } = camp();
  try {
    const { e, rec } = tame(h, ada, "basilisk", { saddled: true });
    ride(h, ada, e);
    const { ents } = h.world, p = pilot(h, ada);
    p.yaw = p.pitch = 0;
    expect(until(h, () => ents.yaw[e] === 0, 3)).toBe(true);
    const target = creature(h, "trike", { x: ents.x[e]!, z: ents.z[e]! + 4.1 }, 40);
    const venom = id("basilisk_venom");
    press(h, ada, BTN_PRIMARY);
    expect(until(h, () => h.host.buffs.has(target.rec, venom), 1)).toBe(true);
    const effect = target.rec.buffs.find(b => b.buff === venom)!;
    expect(effect.by).toBe(rec.pid);
    expect(effect.until - h.world.tick).toBeCloseTo(10 * TICK_RATE, -1);
  } finally { h.host.shutdown(); }
});
