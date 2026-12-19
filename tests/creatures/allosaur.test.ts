import { expect, test } from "bun:test";
import "../../client/core/render/beam-light.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_HEAL } from "../../client/core/render/packet.ts";
import { STANCE_PASSIVE } from "../../server/behavior.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { AnimState, CUE_ROAR } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { camp, creature, id, pilot, press, ride, screen, tame, until, type Camp } from "../kit/kit.ts";

function pack({ h, ada, me }: Camp) {
  const { e, rec } = tame(h, ada, "allosaur", { level: 30, saddled: true });
  ride(h, ada, e);
  const { ents } = h.world;
  const p = pilot(h, ada);
  p.yaw = p.pitch = 0;
  const add = (x: number) => {
    const made = creature(h, "allosaur", { x: ents.x[e]! + x, z: ents.z[e]! - 4 });
    h.host.taming.give(made.rec, me, 1);
    h.host.creatures.mind.order(made.e, STANCE_PASSIVE);
    return made;
  };
  const a = add(-8), b = add(8);
  h.run(750);
  return { e, rec, a, b, ents };
}

test("three adults give the highest level one leader bonus and a chorus", () => {
  const c = camp(), { h, ada } = c;
  try {
    const { e, rec, a, b, ents } = pack(c);
    const { combat, survival } = h.host;
    expect(h.reg.craftAt[rec.saddle]).toBe(id("smithy"));
    expect([ada.own.creatureMode, ents.creatureMode[e], ents.creatureMode[a.e], ents.creatureMode[b.e]]).toEqual([1, 1, 2, 2]);
    expect([combat.damageModifier!(rec), combat.resistanceModifier!(rec)]).toEqual([1.5, .75]);
    expect([combat.damageModifier!(a.rec), combat.resistanceModifier!(a.rec)]).toEqual([1, 1]);
    press(h, ada, BTN_CROUCH);
    const state = new AnimState();
    for (const body of [e, a.e, b.e]) {
      state.unpackCue(ents.cue[body]!);
      expect(state.cue).toBe(CUE_ROAR);
    }
    survival.add(b.rec, V_TORPOR, 1e5);
    h.run(700);
    expect([combat.damageModifier!(rec), combat.resistanceModifier!(rec), ada.own.creatureMode]).toEqual([1, 1, 0]);
    press(h, ada, BTN_SECONDARY);
    expect(ents.creatureCooldown[e]).toBe(0);
    press(h, ada, BTN_PRIMARY);
    expect(ents.act[e]).toBe(ACT_SWING);
  } finally { h.host.shutdown(); }
});

test("a wild trio shares prey, breaks ties by age and cannot recruit a tame", () => {
  const { h, ada, me, at } = camp();
  try {
    const { ents } = h.world, { creatures, taming } = h.host;
    const spawn = (x: number, level: number) => creature(h, "allosaur", { x: at.x + x, z: at.z + 18 }, level);
    const a = spawn(-5, 1), b = spawn(0, 12), c = spawn(5, 12);
    const pet = spawn(9, 50);
    taming.give(pet.rec, me, 1);
    creatures.mind.defend(a.e, h.ent(ada));
    h.run(580);
    expect([a, b, c, pet].map(v => ents.creatureMode[v.e])).toEqual([2, 1, 2, 0]);
    expect([a, b, c].map(v => creatures.mind.targetOf(v.e))).toEqual([h.ent(ada), h.ent(ada), h.ent(ada)]);
    expect(creatures.mind.leader[a.e]).toBe(b.e);
    taming.give(c.rec, me, 1);
    h.run(600);
    expect([a, b, c, pet].map(v => ents.creatureMode[v.e])).toEqual([0, 0, 0, 0]);
    expect(creatures.mind.leader[a.e]).toBe(-1);
  } finally { h.host.shutdown(); }
});

artTest("the leader's gash halves speed and bleeds five percent over ten seconds", () => {
  const c = camp({ rules: { DinoCharacterHealthRecoveryMultiplier: 0 } }), { h, ada } = c;
  try {
    const { e, rec, ents } = pack(c);
    const target = creature(h, "trike", { x: ents.x[e]!, z: ents.z[e]! + 3.65 }, 40);
    const { buffs, survival, combat } = h.host, wound = id("gashed");
    press(h, ada, BTN_SECONDARY);
    expect(ents.act[e]).toBe(ACT_RELOAD);
    expect(until(h, () => buffs.has(target.rec, wound), 1)).toBe(true);
    expect(buffs.speedOf(target.rec)).toBe(.5);
    const now = survival.value(target.rec, V_HEALTH), max = target.rec.vitals!.max[V_HEALTH]! / 1e6;
    const first = target.rec.buffs.find(b => b.buff === wound)!;
    expect(first.health).toBeCloseTo(-max * .005);
    expect(first.by).toBe(rec.pid);
    expect(first.until - h.world.tick).toBeCloseTo(10 * TICK_RATE, -1);
    h.run(600);
    const end = first.until, attack = h.reg.combat[rec.kind]!.secondary!;
    const before = survival.value(target.rec, V_HEALTH);
    combat.creatureContact(rec, target.e, attack, undefined, [ents.x[target.e]!, 1, ents.z[target.e]!], ZONE_TORSO, 1);
    const second = before - survival.value(target.rec, V_HEALTH);
    expect(second).toBeGreaterThan(0);
    expect(target.rec.buffs.filter(b => b.buff === wound)).toHaveLength(1);
    expect(first.until).toBe(end);
    h.host.creatures.mind.stay(target.e, h.world.tick + 12 * TICK_RATE);
    h.run(9500);
    expect(survival.value(target.rec, V_HEALTH)).toBeCloseTo(now - second - max * .05, 0);
    expect(buffs.speedOf(target.rec)).toBe(1);
    expect(buffs.has(target.rec, wound)).toBe(false);
  } finally { h.host.shutdown(); }
});

artTest("a wild leader opens with gash and its followers converge on the survivor", () => {
  const { h, ada, me, at } = camp();
  try {
    const { ents } = h.world, { creatures, buffs } = h.host;
    const left = creature(h, "allosaur", { x: at.x - 4, z: at.z + 6 });
    const right = creature(h, "allosaur", { x: at.x + 4, z: at.z + 6 });
    const { e } = creature(h, "allosaur", { x: at.x, z: at.z + 3.45 }, 8);
    h.run(700);
    ents.yaw[e] = 32768;
    creatures.mind.defend(e, h.ent(ada));
    expect(until(h, () => buffs.has(me, id("gashed")), 2)).toBe(true);
    expect(ents.act[e]).toBe(ACT_RELOAD);
    expect(ents.creatureCooldown[e]).toBeGreaterThan(10 * TICK_RATE);
    expect(creatures.mind.targetOf(left.e)).toBe(h.ent(ada));
    expect(creatures.mind.targetOf(right.e)).toBe(h.ent(ada));
  } finally { h.host.shutdown(); }
});

artTest("a distant observer sees the leader glow disappear on separation", () => {
  const { h, ada, at } = camp({ screen: true, fps: 20 });
  try {
    const view = screen(h, ada);
    function lights() {
      const p = view.packet!;
      let count = 0;
      for (let i = 0; i < p.detailCount; i++) {
        const flags = p.detailWords[i * DETAIL_FLOATS + DETAIL.misc]!;
        if ((flags >>> 8 & 255) === DETAIL_HEAL && flags >>> 24 === 7) count++;
      }
      return count;
    }
    const a = creature(h, "allosaur", { x: at.x - 4, z: at.z + 15 });
    creature(h, "allosaur", { x: at.x, z: at.z + 11 }, 12);
    creature(h, "allosaur", { x: at.x + 4, z: at.z + 15 });
    h.run(750);
    expect(lights()).toBe(1);
    h.world.ents.x[a.e] = at.x - 30;
    h.run(750);
    expect(lights()).toBe(0);
  } finally { h.host.shutdown(); }
});

test("splitting the trio changes the leader's incoming and outgoing blows", () => {
  const c = camp(), { h } = c;
  try {
    const { e, rec, a, ents } = pack(c);
    const foe = creature(h, "trike", { x: ents.x[e]!, z: ents.z[e]! + 4 }, 20);
    const { combat, survival, creatures } = h.host;
    const jaw = h.reg.combat[rec.kind]!.primary!;
    function trade() {
      const hp = survival.value(rec, V_HEALTH), other = survival.value(foe.rec, V_HEALTH);
      combat.creatureContact(rec, foe.e, jaw, undefined, [ents.x[foe.e]!, 1, ents.z[foe.e]!], ZONE_TORSO, 1);
      combat.creatureContact(foe.rec, e, jaw, undefined, [ents.x[e]!, 1, ents.z[e]!], ZONE_TORSO, 1);
      return { dealt: other - survival.value(foe.rec, V_HEALTH), taken: hp - survival.value(rec, V_HEALTH) };
    }
    const together = trade();
    creatures.mind.stay(foe.e, h.world.tick + 2 * TICK_RATE);
    survival.add(a.rec, V_TORPOR, 1e5);
    h.run(700);
    const alone = trade();
    expect(alone.dealt).toBeGreaterThan(0);
    expect(alone.taken).toBeGreaterThan(0);
    expect(together.dealt).toBeCloseTo(alone.dealt * 1.5);
    expect(together.taken).toBeCloseTo(alone.taken * .75);
  } finally { h.host.shutdown(); }
});
