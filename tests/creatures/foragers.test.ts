import { expect, test } from "bun:test";
import { inventoryEffectiveWeight } from "../../server/creature-traits.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { CMD_OPEN, CMD_ORDER, ORDER_SEED, ORDER_UNSADDLE, RESULT_BUSY, RESULT_DENIED, RESULT_INVALID, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, BTN_SPRINT } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { ACT_NONE, ACT_RELOAD } from "../../shared/sim/weapon.ts";
import { camp, creature, id, pilot, press, ride, send, tame, use } from "../kit/kit.ts";

test("a crouching survivor tames a lone Hyaenodon by petting it without food", () => {
  const { h, ada, me, at } = camp({ rules: { TamingSpeedMultiplier: 20 } });
  try {
    const { e, rec } = creature(h, "hyaenodon", { x: at.x, z: at.z + 2.7 });
    expect(use(h, ada, e)).toBe(RESULT_BUSY);
    expect(rec.team).toBe(0);
    pilot(h, ada).buttons = BTN_CROUCH;
    h.run(200);
    use(h, ada, e);
    expect(rec.team).toBe(me.team);
    use(h, ada, e);
    expect(h.host.buffs.dealtOf(rec)).toBeCloseTo(2);
    expect(h.host.buffs.takenOf(rec)).toBeCloseTo(.5);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("petting takes thirty seconds to repeat and a wild pack protects its leader", () => {
  const { h, ada, at } = camp();
  try {
    pilot(h, ada).buttons = BTN_CROUCH;
    const { rec, e } = creature(h, "hyaenodon", { x: at.x, z: at.z + 2.7 });
    use(h, ada, e);
    const affinity = rec.tame!.affinity;
    expect(rec.tame!.due - h.world.tick).toBeGreaterThan(29 * TICK_RATE);
    expect(use(h, ada, e)).toBe(RESULT_BUSY);
    expect(rec.tame!.affinity).toBe(affinity);
    const alpha = creature(h, "hyaenodon", { x: at.x + 2.7, z: at.z }, 22);
    h.run(800);
    const { combat, survival } = h.host;
    expect(h.world.ents.creatureMode[alpha.e]).toBe(1);
    expect(combat.damageModifier!(alpha.rec)).toBeCloseTo(1.25 * 1.1);
    expect(combat.resistanceModifier!(rec)).toBeCloseTo(.945);
    expect(use(h, ada, alpha.e)).toBe(RESULT_BUSY);
    survival.add(alpha.rec, V_TORPOR, 1e5);
    h.run(800);
    expect(combat.damageModifier!(rec)).toBe(1);
  } finally { h.host.shutdown(); }
});

test("a Hyaenodon heals on a kill and again when it finishes a carcass", () => {
  const { h, ada, at } = camp();
  try {
    const { rec } = tame(h, ada, "hyaenodon");
    const prey = creature(h, "dodo", { x: at.x + 2, z: at.z + 3 });
    const { survival, corpses } = h.host;
    const health = () => survival.value(rec, V_HEALTH);
    survival.add(rec, V_HEALTH, -90);
    const before = health();
    survival.hurt(prey.rec, 1e6, rec.pid);
    expect(health()).toBeCloseTo(before + 25);
    const [body] = corpses.bodies.values();
    corpses.take(rec, body!, 1, 0);
    expect(health()).toBeCloseTo(before + 25);
    corpses.take(rec, body!, body!.left, 0);
    expect(health()).toBeCloseTo(before + 75);
    expect(corpses.count).toBe(0);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("a meat pack lightens only meat and extends its remaining shelf life", () => {
  const { h, ada } = camp();
  try {
    const { rec, e } = tame(h, ada, "hyaenodon", { saddled: true });
    const { items } = h.host;
    expect(rec.saddle).toBe(id("meat_pack"));
    expect(h.reg.saddleSeats[rec.saddle]).toBeNull();
    items.mint(rec, id("meat"), 6);
    items.mint(rec, id("meat_fish_prime"), 1);
    items.mint(rec, id("stone"), 2);
    const inv = items.inv(rec), fish = inv.item.indexOf(id("meat_fish_prime"));
    expect(inv.keep).toBe(8);
    expect(inventoryEffectiveWeight(h.reg, rec)).toBeCloseTo(inv.weight(h.reg) - .42);
    const left = inv.spoilAt[fish]! - h.world.tick;
    expect(send(h, ada, CMD_OPEN, w => w.u32(e))).toBe(RESULT_OK);
    expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_UNSADDLE); })).toBe(RESULT_OK);
    expect(items.inv(rec).keep).toBe(4);
    expect(inventoryEffectiveWeight(h.reg, rec)).toBeCloseTo(inv.weight(h.reg));
    expect(Math.abs(inv.spoilAt[fish]! - h.world.tick - left / 2)).toBeLessThan(TICK_RATE);
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("seed extraction converts all three berries once in an open Iguanodon", () => {
  const { h, ada } = camp();
  try {
    const { e, rec } = tame(h, ada, "iguanodon");
    const { items } = h.host;
    const seed = () => send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_SEED); });
    const berries = ["berry", "stimberry", "narcoberry"];
    for (const [i, name] of berries.entries()) items.mint(rec, id(name), 4 + i);
    items.mint(rec, id("stone"), 1);
    expect(seed()).toBe(RESULT_DENIED);
    expect(send(h, ada, CMD_OPEN, w => w.u32(e))).toBe(RESULT_OK);
    expect(seed()).toBe(RESULT_OK);
    for (const [i, name] of berries.entries()) {
      expect(rec.inv!.total(id(name))).toBe(0);
      expect(rec.inv!.total(id(name + "_seed"))).toBe(4 + i);
    }
    expect(rec.inv!.total(id("stone"))).toBe(1);
    expect(seed()).toBe(RESULT_INVALID);
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("Iguanodon sprints on all fours without tiring and rises to jab", () => {
  const { h, ada } = camp();
  try {
    const { e } = tame(h, ada, "iguanodon", { saddled: true });
    ride(h, ada, e);
    const p = pilot(h, ada), ents = h.world.ents;
    press(h, ada, BTN_RELOAD);
    h.run(700);
    expect(ents.creatureMode[e]).toBe(1);
    p.yaw = p.pitch = 0;
    p.moveZ = 127;
    p.buttons = BTN_SPRINT;
    h.run(1000);
    const stamina = ents.stamina[e]!, z = ents.z[e]!;
    h.run(1100);
    expect(ents.z[e]! - z).toBeGreaterThan(7);
    expect(ents.stamina[e]).toBe(stamina);
    p.moveZ = p.buttons = 0;
    press(h, ada, BTN_JUMP | BTN_PRIMARY | BTN_SECONDARY);
    expect(ents.flags[e]! & F_GROUNDED).toBeTruthy();
    expect(ents.act[e]).toBe(ACT_NONE);
    press(h, ada, BTN_RELOAD);
    h.run(700);
    expect(ents.creatureMode[e]).toBe(0);
    press(h, ada, BTN_SECONDARY);
    expect(ents.act[e]).toBe(ACT_RELOAD);
    expect(ents.stamina[e]).toBeLessThan(stamina);
  } finally { h.host.shutdown(); }
});
