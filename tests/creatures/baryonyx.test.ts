import { expect, test } from "bun:test";
import { AnimState } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_JUMP, BTN_PRIMARY, BTN_SECONDARY, BTN_SPRINT, MF_ROOTED, MODE_SWIM } from "../../shared/sim/character.ts";
import { V_FOOD, V_HEALTH, V_OXYGEN, V_TORPOR } from "../../shared/sim/vitals.ts";
import { ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { type Camp, camp, creature, id, pilot, pond, press, ride, send, tame, until, use } from "../kit/kit.ts";

const rates = { DinoCharacterFoodDrainMultiplier: 0, DinoCharacterHealthRecoveryMultiplier: 0 };

test("the Baryonyx eats only fish, healing for each raw and cooked meal", () => {
  const { h, ada } = camp({ rules: rates });
  try {
    const { rec } = tame(h, ada, "baryonyx");
    const sv = h.host.survival, eat = (name: string) => {
      h.host.items.mint(rec, id(name), 1);
      h.host.taming.meal(rec);
      h.run(150);
    };
    sv.add(rec, V_HEALTH, -100);
    sv.add(rec, V_FOOD, -60);
    const hp = sv.value(rec, V_HEALTH), food = sv.value(rec, V_FOOD);
    eat("meat");
    expect(rec.inv!.total(id("meat"))).toBe(1);
    eat("meat_fish");
    expect(sv.value(rec, V_HEALTH)).toBeCloseTo(hp + 7.5);
    expect(sv.value(rec, V_FOOD)).toBeCloseTo(food + 25);
    eat("meat_fish_cooked");
    expect(sv.value(rec, V_HEALTH)).toBeCloseTo(hp + 11.25);
    expect(sv.value(rec, V_FOOD)).toBeCloseTo(food + 37.5);
    expect(h.host.setSetting("BaryonyxFishHealingMultiplier", "0")).toBe("");
    eat("meat_fish_cooked");
    expect(sv.value(rec, V_HEALTH)).toBeCloseTo(hp + 11.25);
    expect(sv.value(rec, V_FOOD)).toBeCloseTo(food + 50);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("the rider bites on shore but only spins in water, with a live cooldown", () => {
  const { h, ada } = camp({ place: pond(), rules: rates });
  try {
    const { e, rec } = tame(h, ada, "baryonyx", { saddled: true });
    expect(h.reg.craftAt[rec.saddle]).toBe(id("smithy"));
    ride(h, ada, e);
    const p = pilot(h, ada), ents = h.world.ents;
    p.yaw = p.pitch = 0;
    press(h, ada, BTN_SECONDARY);
    expect(ents.creatureCooldown[e]).toBe(0);
    press(h, ada, BTN_PRIMARY);
    expect(ents.act[e]).toBe(ACT_SWING);
    expect(h.host.setSetting("BaryonyxSpinCooldown", "3")).toBe("");
    p.moveZ = 1;
    expect(until(h, () => ents.mode[e] === MODE_SWIM, 7)).toBe(true);
    h.run(1200);
    expect(ada.registry.combat[rec.kind]!.secondary!.cooldown).toBe(3 * TICK_RATE);
    expect(ents.vz[e]).toBeCloseTo(8.5, 1);
    p.buttons = BTN_SPRINT;
    h.run(800);
    expect(ents.vz[e]).toBeCloseTo(12.75, 1);
    p.buttons = 0;
    p.pitch = -.65;
    h.run(1200);
    expect(ents.y[e]!).toBeLessThan(-3);
    expect(rec.vitals!.max[V_OXYGEN]).toBe(0);
    const motion = new AnimState();
    motion.unpack(ents.anim[e]!, ents.cue[e]!);
    expect(motion.pitch).toBeLessThan(0);
    p.pitch = .65;
    h.run(350);
    motion.unpack(ents.anim[e]!, ents.cue[e]!);
    expect(motion.pitch).toBeGreaterThan(0);
    expect(ents.vy[e]!).toBeGreaterThan(0);
    p.moveZ = p.pitch = 0;
    press(h, ada, BTN_JUMP, 25);
    expect(ents.y[e]).toBeCloseTo(-2.1, 1);
    press(h, ada, BTN_SECONDARY);
    expect(ents.act[e]).toBe(ACT_RELOAD);
    expect(ents.creatureCooldown[e]! + ents.actTicks[e]!).toBe(3 * TICK_RATE);
    h.run(900);
    press(h, ada, BTN_SECONDARY);
    expect(ents.act[e]).not.toBe(ACT_RELOAD);
    expect(ents.creatureCooldown[e]!).toBeGreaterThan(0);
    h.run(1700);
    press(h, ada, BTN_SECONDARY);
    expect(ents.act[e]).toBe(ACT_RELOAD);
    expect(ada.driving).toBe(e);
  } finally { h.host.shutdown(); }
});

test("a knocked-out Baryonyx tames on raw fish and breeds from eggs", () => {
  const { h, ada, at, me } = camp({ items: { meat_fish: 1 }, rules: { TamingSpeedMultiplier: 50 } });
  try {
    const { e, rec } = creature(h, "baryonyx", { x: at.x, z: at.z + 2.5 });
    h.host.survival.add(rec, V_TORPOR, 401);
    h.run(100);
    expect(rec.out).toBe(true);
    h.host.survival.add(rec, V_FOOD, -26);
    use(h, ada, e);
    const fish = id("meat_fish"), slot = ada.inventory!.item.indexOf(fish);
    expect(send(h, ada, CMD_MOVE, w => {
      w.bits(BOX_SELF, 1); w.varint(slot); w.bits(BOX_OPEN, 1); w.varint(0); w.u16(1); w.u16(fish);
    })).toBe(RESULT_OK);
    expect(until(h, () => rec.team === me.team, 2)).toBe(true);
    expect([rec.out, rec.inv!.total(fish)]).toEqual([false, 0]);
    expect(h.reg.breedEgg[rec.kind]).toBe(id("egg_baryonyx"));
  } finally { h.host.shutdown(); }
});

function swim(h: Camp["h"], ada: Camp["ada"]) {
  const { e, rec } = tame(h, ada, "baryonyx", { saddled: true });
  ride(h, ada, e);
  const p = pilot(h, ada), ents = h.world.ents, sv = h.host.survival;
  p.yaw = p.pitch = 0;
  p.moveZ = 1;
  expect(until(h, () => ents.mode[e] === MODE_SWIM, 7)).toBe(true);
  h.run(1100);
  p.moveZ = 0;
  h.run(1100);
  return { e, rec, p, ents, sv };
}

artTest("one spin stuns a fish, heals for a kill and spares allies", () => {
  const { h, ada, me } = camp({ place: pond(), rules: { ...rates, BaryonyxStunSeconds: 2 } });
  try {
    const { e, rec, ents, sv } = swim(h, ada);
    const x = ents.x[e]!, z = ents.z[e]!, y = -1.4;
    const left = creature(h, "anglerfish", { x: x - 2.7, y, z });
    const right = creature(h, "anglerfish", { x: x + 2.7, y, z });
    const ally = creature(h, "anglerfish", { x, y, z: z - 2.7 });
    h.host.taming.give(ally.rec, me, 1);
    const heavy = creature(h, "yutyrannus", { x, y: -3.7, z: z + 3.7 });
    expect(ents.mode[heavy.e]).toBe(MODE_SWIM);
    const heavyHealth = sv.value(heavy.rec, V_HEALTH);
    sv.add(right.rec, V_HEALTH, 1 - sv.value(right.rec, V_HEALTH));
    sv.add(rec, V_HEALTH, -100);
    const before = sv.value(rec, V_HEALTH), fish = sv.value(left.rec, V_HEALTH), own = sv.value(ally.rec, V_HEALTH);
    press(h, ada, BTN_SECONDARY);
    h.run(800);
    expect(fish - sv.value(left.rec, V_HEALTH)).toBeCloseTo(30, 0);
    expect(ents.mflags[left.e]! & MF_ROOTED).toBe(MF_ROOTED);
    expect(sv.value(right.rec, V_HEALTH)).toBe(0);
    expect(sv.value(rec, V_HEALTH)).toBeCloseTo(before + 25);
    expect(sv.value(ally.rec, V_HEALTH)).toBeCloseTo(own);
    expect(ents.mflags[ally.e]! & MF_ROOTED).toBe(0);
    expect(sv.value(heavy.rec, V_HEALTH)).toBeLessThan(heavyHealth);
    expect(ents.mflags[heavy.e]! & MF_ROOTED).toBe(0);
    h.run(1800);
    expect(ents.mflags[left.e]! & MF_ROOTED).toBe(0);
  } finally { h.host.shutdown(); }
});

artTest("a swimming Baryonyx bites a fish and gathers meat from its corpse", () => {
  const { h, ada } = camp({ place: pond(), rules: rates });
  try {
    const { e, rec, p, ents, sv } = swim(h, ada);
    const fish = creature(h, "anglerfish", { x: ents.x[e]!, y: -1.3, z: ents.z[e]! + 3.5 }).rec;
    sv.add(fish, V_HEALTH, 40 - sv.value(fish, V_HEALTH));
    p.buttons = BTN_PRIMARY;
    h.run(600);
    expect(sv.value(fish, V_HEALTH)).toBe(0);
    p.buttons = 0;
    p.pitch = -1.3;
    p.moveZ = 1;
    h.run(600);
    p.moveZ = 0;
    h.run(1800);
    const corpses = h.host.corpses, body = [...corpses.bodies.values()][0]!;
    const at = corpses.middle(body), dx = at.x - ents.x[e]!, dz = at.z - ents.z[e]!;
    p.pitch = Math.atan2(at.y - ents.y[e]! - h.reg.move[rec.kind]!.eyeHeight, Math.hypot(dx, dz));
    p.yaw = Math.atan2(dx, dz);
    h.run(500);
    p.buttons = BTN_PRIMARY;
    h.run(1300);
    expect(rec.inv!.total(id("meat_fish"))).toBeGreaterThan(0);
  } finally { h.host.shutdown(); }
});

artTest("disabling stun and fish healing keeps the tailspin's damage", () => {
  const { h, ada } = camp({ place: pond(), rules: rates });
  try {
    const { e, rec, ents, sv } = swim(h, ada);
    expect(h.host.setSetting("BaryonyxStunSeconds", "0")).toBe("");
    expect(h.host.setSetting("BaryonyxFishHealingMultiplier", "0")).toBe("");
    const x = ents.x[e]!, z = ents.z[e]!, y = -1.4;
    const left = creature(h, "anglerfish", { x: x - 2.7, y, z });
    const right = creature(h, "anglerfish", { x: x + 2.7, y, z });
    sv.add(right.rec, V_HEALTH, 1 - sv.value(right.rec, V_HEALTH));
    sv.add(rec, V_HEALTH, -100);
    const before = sv.value(rec, V_HEALTH), fish = sv.value(left.rec, V_HEALTH);
    press(h, ada, BTN_SECONDARY);
    h.run(800);
    expect(sv.value(left.rec, V_HEALTH)).toBeLessThan(fish);
    expect(ents.mflags[left.e]! & MF_ROOTED).toBe(0);
    expect(sv.value(right.rec, V_HEALTH)).toBe(0);
    expect(sv.value(rec, V_HEALTH)).toBe(before);
  } finally { h.host.shutdown(); }
});

test("fish still tame on regular and prime meat and now drop fish meat", () => {
  const { h } = camp();
  try {
    for (const name of ["anglerfish", "great_white_shark"]) {
      const d = h.reg.defs[id(name)];
      if (d?.type !== "species") throw new Error(name);
      expect(d.eats).toContainEqual({ item: "core:meat_prime", food: 50, affinity: 150 });
      expect(d.eats).toContainEqual({ item: "core:meat", food: 50, affinity: 50 });
      expect(d.drops!.some(drop => drop.item === "core:meat_fish")).toBe(true);
    }
  } finally { h.host.shutdown(); }
});
