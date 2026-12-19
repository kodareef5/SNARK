import { expect, test } from "bun:test";
import { STANCE_PASSIVE } from "../../server/behavior.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { CUE_RIVALRY } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { DMG_MELEE } from "../../shared/sim/damage.ts";
import { BTN_PRIMARY, BTN_SPRINT } from "../../shared/sim/character.ts";
import { MICRO } from "../../shared/sim/lazy.ts";
import { IMPALE_SLOT } from "../../shared/sim/seats.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { ACT_HOLD, ACT_RELOAD } from "../../shared/sim/weapon.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { camp, creature, id, pilot, press, ride, tame } from "../kit/kit.ts";

test("a Giga cools between blows but a burst throws its rider", () => {
  const { h, ada, me } = camp();
  try {
    const { e, rec } = tame(h, ada, "giga", { saddled: true });
    ride(h, ada, e);
    const { combat, buffs, creatures } = h.host;
    const { ents } = h.world;
    const hit = () => combat.onHarm.emit(rec, .225 * rec.vitals!.max[V_HEALTH]! / MICRO, null, rec.x, rec.z);
    hit();
    expect(ents.cue[e]! & CUE_RIVALRY).toBe(CUE_RIVALRY);
    expect(buffs.has(rec, id("giga_rage"))).toBe(false);
    h.run(2600);
    expect(ents.cue[e]! & CUE_RIVALRY).toBe(0);
    hit();
    expect(combat.harms(rec, me.team, DMG_MELEE)).toBe(false);
    expect(h.host.riding.riderOf(e)?.pid).toBe(me.pid);
    hit();
    expect(buffs.has(rec, id("giga_rage"))).toBe(true);
    expect(creatures.mind.berserk!(e)).toBe(true);
    expect(combat.harms(rec, me.team, DMG_MELEE)).toBe(true);
    expect(h.host.riding.riderOf(e)).toBeNull();
  } finally { h.host.shutdown(); }
});

artTest("a ridden Giga sweeps both sides of its jaws once and misses the flank", () => {
  const { h, ada } = camp();
  try {
    const { e, rec } = tame(h, ada, "giga", { saddled: true });
    ride(h, ada, e);
    const { ents } = h.world, p = pilot(h, ada);
    p.yaw = ents.yaw[e]! * (2 * Math.PI / 65536);
    const sn = Math.sin(p.yaw), cs = Math.cos(p.yaw);
    const prey = (side: number) => creature(h, "raptor", {
      x: ents.x[e]! + 7.5 * sn + side * cs,
      z: ents.z[e]! + 7.5 * cs - side * sn,
    }).rec;
    const left = prey(1.65), right = prey(-1.65), wide = prey(4.8);
    const untouched = h.host.survival.value(wide, V_HEALTH);
    const bite = h.reg.combat[rec.kind]!.primary;
    const before = h.host.combat.hits;
    press(h, ada, BTN_PRIMARY);
    expect(h.host.combat.hits).toBe(before);
    h.run(1000 * bite.ticks / TICK_RATE);
    expect(h.host.survival.value(left, V_HEALTH)).toBe(0);
    expect(h.host.survival.value(right, V_HEALTH)).toBe(0);
    expect(h.host.survival.value(wide, V_HEALTH)).toBe(untouched);
    expect(h.host.combat.hits - before).toBe(2);
    expect(h.host.riding.riderOf(e)?.pid).toBe(h.client(ada)!.pid);
  } finally { h.host.shutdown(); }
});

test("a saddled Giga lumbers at a walk and stays under a Rex sprint", () => {
  const { h, ada } = camp();
  try {
    const { e } = tame(h, ada, "giga", { saddled: true });
    ride(h, ada, e);
    const { ents } = h.world, p = pilot(h, ada);
    p.yaw = ents.yaw[e]! * (2 * Math.PI / 65536);
    p.moveZ = 1;
    h.run(1100);
    const speed = () => Math.hypot(ents.vx[e]!, ents.vz[e]!);
    const walk = speed(), rex = h.reg.tamedMove[id("rex")]!;
    expect(walk).toBeGreaterThan(1);
    expect(walk).toBeLessThan(rex.walkSpeed);
    p.buttons = BTN_SPRINT;
    h.run(1150);
    expect(speed()).toBeGreaterThan(walk * 2);
    expect(speed()).toBeLessThan(rex.walkSpeed * rex.sprintMul);
  } finally { h.host.shutdown(); }
});

test("a Kentrosaurus reflects half a hostile melee hit up to 150", () => {
  const { h, ada, at } = camp();
  try {
    const { e, rec } = tame(h, ada, "kentrosaurus");
    const attacker = creature(h, "stego", { x: at.x + 8, z: at.z });
    const { combat, survival } = h.host;
    const strike = h.reg.combat[attacker.rec.kind]!.primary!;
    function reflect(type: "bullet" | "melee", damage: number) {
      const before = survival.value(attacker.rec, V_HEALTH);
      combat.creatureContact(attacker.rec, e, { ...strike, type, damage }, undefined, [rec.x, rec.y + 1, rec.z], ZONE_TORSO, 1);
      expect(combat.last.damage).toBeGreaterThan(0);
      return before - survival.value(attacker.rec, V_HEALTH);
    }
    expect(reflect("bullet", 35)).toBe(0);
    expect(reflect("melee", 72)).toBeCloseTo(combat.last.damage * .5, 4);
    expect(reflect("melee", 350)).toBeCloseTo(150, 4);
  } finally { h.host.shutdown(); }
});

test("Kentrosaurus herd mates gain damage together until one falls", () => {
  const { h, me, at } = camp();
  try {
    const { combat, survival, creatures, taming } = h.host;
    const add = (x: number) => {
      const member = creature(h, "kentrosaurus", { x: at.x + x, z: at.z + 9 });
      taming.give(member.rec, me, 1);
      creatures.mind.order(member.e, STANCE_PASSIVE);
      return member.rec;
    };
    const a = add(-4), b = add(4);
    creature(h, "kentrosaurus", { x: at.x, z: at.z + 16 });
    h.run(750);
    for (const rec of [a, b]) {
      expect(combat.damageModifier!(rec)).toBeCloseTo(1.05, 5);
      expect(combat.resistanceModifier!(rec)).toBe(1);
    }
    survival.add(b, V_TORPOR, 1e5);
    h.run(700);
    expect(combat.damageModifier!(a)).toBe(1);
    const herd = [a, ...[-10, -7, 0, 7, 10].map(add)];
    h.run(750);
    const damage = herd.map(rec => combat.damageModifier!(rec));
    expect(Math.max(...damage)).toBeCloseTo(1.2, 5);
  } finally { h.host.shutdown(); }
});

artTest("a rear strike pins a small victim on a rising spike and draws blood", () => {
  const { h, ada } = camp();
  try {
    const { e, rec } = tame(h, ada, "kentrosaurus");
    const { ents } = h.world, { combat, impale, buffs } = h.host;
    const prey = creature(h, "dilophosaur", { x: ents.x[e]!, z: ents.z[e]! - 3.68 });
    const strike = h.reg.combat[rec.kind]!.secondary!;
    ents.yaw[e] = 0;
    ents.act[e] = ACT_RELOAD;
    ents.actTicks[e] = strike.lands;
    ents.pose(e, h.world.tick);
    combat.creatureContact(rec, prey.e, strike, undefined, [prey.rec.x, prey.rec.y + .9, prey.rec.z], ZONE_TORSO, 1);
    expect(impale.holding(rec.pid)).toBe(prey.rec.pid);
    expect(ents.seatSlot[prey.e]).toBe(IMPALE_SLOT);
    expect(ents.act[e]).toBe(ACT_HOLD);
    expect(buffs.has(prey.rec, id("gashed"))).toBe(true);
    const y = ents.y[prey.e]!;
    h.run(580);
    expect(impale.held(prey.rec.pid)).toBe(true);
    expect(ents.y[prey.e]!).toBeGreaterThan(y + .3);
    expect(ents.y[prey.e]!).toBeCloseTo(prey.rec.y, 4);
    impale.release(rec.pid);
    expect(impale.held(prey.rec.pid)).toBe(false);
    expect(ents.seat[prey.e]).toBe(0);
  } finally { h.host.shutdown(); }
});
