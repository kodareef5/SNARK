import { expect, test } from "bun:test";
import { RemoteSample } from "../../client/core/session.ts";
import { CreatureSounds } from "../../client/core/sound/creatures.ts";
import { SoundLibrary } from "../../client/core/sound/library.ts";
import { Resolver } from "../../client/core/sound/resolve.ts";
import { MIND_FLEE } from "../../server/behavior.ts";
import { AnimState, CUE_ROAR } from "../../shared/anim/pose.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_SECONDARY, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { V_FOOD, V_TORPOR } from "../../shared/sim/vitals.ts";
import { camp, creature, id, press, record, ride, send, survivor, tame, until, use } from "../kit/kit.ts";

test("courage rallies allied tames, refreshes without stacking and costs stamina", () => {
  const { h, ada, me, at } = camp({ rules: { YutyrannusRoarCooldown: 1.5, YutyrannusCourageSeconds: 3 } });
  try {
    const { e, rec } = tame(h, ada, "yutyrannus", { saddled: true });
    const { ents, trust } = h.world, { buffs, taming } = h.host;
    const bo = survivor(h, "bo", { at: { x: at.x + 10, z: at.z } });
    const other = record(h, bo), own = creature(h, "trike", { x: at.x - 10, z: at.z });
    const ally = creature(h, "raptor", { x: at.x + 11, z: at.z + 4 });
    const wild = creature(h, "dodo", { x: at.x + 7, z: at.z });
    taming.give(own.rec, me, 1);
    taming.give(ally.rec, other, 1);
    trust.alliances.add(1, me.team);
    trust.alliances.add(1, other.team);
    ride(h, ada, e);
    const library = new SoundLibrary({ sounds: [{ id: "core:yutyrannus/sound/roar", file: 1, at: 8, rate: 32000, range: 150, vary: 0, takes: [] }] }, null);
    const view = new RemoteSample(), voice = new CreatureSounds(h.reg, library, new Resolver(library.index), () => null);
    const heard: number[] = [];
    const listen = () => {
      bo.sampleRemote(view);
      voice.update(view, h.world.hf, at.x, at.y, at.z, (_sound, _kind, _weight, body) => heard.push(body), () => {});
    };
    listen();
    const stamina = ents.stamina[e]!;
    press(h, ada, BTN_CROUCH);
    listen();
    expect((stamina - ents.stamina[e]!) / STAMINA_UNITS).toBeGreaterThan(35);
    const st = new AnimState();
    st.unpackCue(ents.cue[e]!);
    expect(st.cue).toBe(CUE_ROAR);
    expect(ada.roars).toHaveLength(1);
    expect(ada.roars[0]!.seconds).toBe(3);
    expect(ada.roars[0]!.targets.sort()).toEqual([ents.handleOf(own.e), ents.handleOf(ally.e)].sort());
    for (const r of [me, other, rec, wild.rec]) expect(buffs.has(r, id("courage"))).toBe(false);
    press(h, ada, BTN_SECONDARY);
    listen();
    expect(heard).toEqual([e]);
    expect(ada.roars).toHaveLength(1);
    h.run(1200);
    press(h, ada, BTN_CROUCH);
    h.run(1350);
    expect(ada.roars).toHaveLength(2);
    for (const r of [own.rec, ally.rec]) expect([buffs.dealtOf(r), buffs.takenOf(r)]).toEqual([1.25, .8]);
    h.run(1500);
    expect([buffs.dealtOf(own.rec), buffs.takenOf(ally.rec)]).toEqual([1, 1]);
    press(h, ada, BTN_PRIMARY);
    expect(ents.act[e]).toBe(ACT_SWING);
  } finally { h.host.shutdown(); }
});

test("fear sends smaller enemies fleeing, sparing allies, cover and apex bodies", () => {
  const { h, ada, me, at } = camp();
  try {
    const { e } = tame(h, ada, "yutyrannus", { saddled: true });
    ride(h, ada, e);
    const { ents } = h.world, { buffs, taming, creatures } = h.host;
    const here = (x: number, z: number) => ({ x: ents.x[e]! + x, z: ents.z[e]! + z });
    const enemy = creature(h, "raptor", here(11, 0)), own = creature(h, "trike", here(-8, 0));
    const hidden = creature(h, "dodo", here(0, 10)), apex = creature(h, "rex", here(-10, -10));
    const asleep = creature(h, "dodo", here(7, 5)), far = creature(h, "dodo", here(-30, 0));
    const bo = survivor(h, "bo", { at: { x: at.x + 8, z: at.z - 9 } });
    const rival = creature(h, "parasaur", here(9, -12));
    taming.give(own.rec, me, 1);
    taming.give(rival.rec, record(h, bo), 1);
    h.host.survival.add(asleep.rec, V_TORPOR, 1e4);
    h.world.structs.add(id("wall"), ents.x[e]!, 1.5, ents.z[e]! + 5, 0, 0, 1);
    h.run(150);
    press(h, ada, BTN_SECONDARY);
    expect(ada.roars[0]!.seconds).toBe(-6);
    for (const { rec } of [own, hidden, apex, asleep, far]) expect(buffs.has(rec, id("fear"))).toBe(false);
    for (const { e: victim, rec } of [enemy, rival]) {
      expect([buffs.dealtOf(rec), buffs.takenOf(rec)]).toEqual([.7, 1.5]);
      creatures.provoke(victim, ents.x[e]!, ents.z[e]!, e);
      expect(creatures.mind.mind[victim]).toBe(MIND_FLEE);
    }
    h.run(1450);
    expect(ents.x[enemy.e]!).toBeGreaterThan(ents.x[e]! + 12);
  } finally { h.host.shutdown(); }
});

test("live settings bound the call and a recovered creature resists a second fear", () => {
  const { h, ada, at } = camp({ rules: { YutyrannusFearSeconds: 1, YutyrannusRoarCooldown: 1.5, YutyrannusRoarRadius: 4 } });
  try {
    const { e } = tame(h, ada, "yutyrannus", { saddled: true });
    const target = creature(h, "dodo", { x: at.x + 10, z: at.z });
    ride(h, ada, e);
    const afraid = () => h.host.buffs.has(target.rec, id("fear"));
    press(h, ada, BTN_SECONDARY);
    expect(afraid()).toBe(false);
    expect(h.host.setSetting("YutyrannusRoarRadius", "101")).not.toBe("");
    expect(h.host.setSetting("YutyrannusRoarRadius", "30")).toBe("");
    h.run(1400);
    press(h, ada, BTN_SECONDARY);
    expect(afraid()).toBe(true);
    h.run(1400);
    expect(afraid()).toBe(false);
    press(h, ada, BTN_SECONDARY);
    expect(afraid()).toBe(false);
    expect(ada.roars.map(a => a.targets.length)).toEqual([0, 1, 0]);
    expect(h.host.setSetting("YutyrannusRoarStamina", "1000")).toBe("");
    h.run(1400);
    press(h, ada, BTN_SECONDARY);
    expect(ada.roars).toHaveLength(3);
  } finally { h.host.shutdown(); }
});

test("a wild hunter frightens tames and courage clears the panic", () => {
  const { h, ada, me, at } = camp();
  try {
    const mount = tame(h, ada, "yutyrannus", { saddled: true });
    ride(h, ada, mount.e);
    const ally = creature(h, "trike", { x: at.x + 8, z: at.z });
    h.host.taming.give(ally.rec, me, 1);
    const wild = creature(h, "yutyrannus", { x: at.x + 22, z: at.z });
    const { buffs, creatures } = h.host;
    creatures.provoke(wild.e, at.x, at.z, ally.e);
    expect(until(h, () => buffs.has(ally.rec, id("fear")), 1)).toBe(true);
    press(h, ada, BTN_CROUCH);
    expect(buffs.has(ally.rec, id("fear"))).toBe(false);
    expect(buffs.has(ally.rec, id("courage"))).toBe(true);
    expect(creatures.mind.mind[ally.e]).not.toBe(MIND_FLEE);
  } finally { h.host.shutdown(); }
});

test("PvE protects a rival mount and a fear roar never targets its rider", () => {
  const { h, ada, at } = camp({ rules: { serverPVE: true, YutyrannusRoarCooldown: 1.5 } });
  try {
    const { e } = tame(h, ada, "yutyrannus", { saddled: true });
    const bo = survivor(h, "bo", { at: { x: at.x + 10, z: at.z } });
    const rival = tame(h, bo, "raptor", { saddled: true });
    ride(h, bo, rival.e);
    ride(h, ada, e);
    press(h, ada, BTN_SECONDARY);
    expect(ada.roars[0]!.targets).toBeEmpty();
    expect(h.host.setSetting("serverPVE", "False")).toBe("");
    h.run(1500);
    press(h, ada, BTN_SECONDARY);
    expect(bo.driving).toBe(rival.e);
    expect(bo.roars[1]!.targets).toEqual([h.world.ents.handleOf(rival.e)]);
    expect(h.host.buffs.has(rival.rec, id("fear"))).toBe(true);
    expect(h.host.buffs.has(record(h, bo), id("fear"))).toBe(false);
  } finally { h.host.shutdown(); }
});

test("Yutyrannus tames on prime meat, lays eggs and takes a smithy saddle", () => {
  const { h, ada, at, me } = camp({ items: { meat_prime: 1 }, rules: { TamingSpeedMultiplier: 50 } });
  try {
    const { e, rec } = creature(h, "yutyrannus", { x: at.x, z: at.z + 3 });
    h.host.survival.add(rec, V_TORPOR, 1600);
    h.run(100);
    expect(rec.out).toBe(true);
    h.host.survival.add(rec, V_FOOD, -51);
    use(h, ada, e);
    const meat = id("meat_prime"), slot = ada.inventory!.item.indexOf(meat);
    expect(send(h, ada, CMD_MOVE, w => {
      w.bits(BOX_SELF, 1); w.varint(slot); w.bits(BOX_OPEN, 1); w.varint(0); w.u16(1); w.u16(meat);
    })).toBe(RESULT_OK);
    expect(until(h, () => rec.team === me.team, 2)).toBe(true);
    expect([rec.out, rec.inv!.total(meat)]).toEqual([false, 0]);
    expect(h.reg.breedEgg[rec.kind]).toBe(id("egg_yutyrannus"));
    const saddle = id("saddle_yutyrannus");
    expect(h.reg.craftAt[saddle]).toBe(id("smithy"));
    expect(h.reg.recipeOf[saddle]).toEqual(Uint16Array.of(id("hide"), 425, id("fiber"), 350, id("ingot"), 135, id("silica_pearls"), 125));
  } finally { h.host.shutdown(); }
});

test("fear respects the drag limit and returns when immunity ends", () => {
  const { h, ada, at } = camp({ rules: { YutyrannusFearSeconds: 1, YutyrannusRoarCooldown: 1.5,
    YutyrannusFearMaxDrag: 249, YutyrannusFearImmunity: 1.5, YutyrannusRoarRadius: 50 } });
  try {
    const { e } = tame(h, ada, "yutyrannus", { saddled: true });
    const target = creature(h, "carbonemys", { x: at.x + 9, z: at.z });
    ride(h, ada, e);
    const roar = () => {
      press(h, ada, BTN_SECONDARY);
      return h.host.buffs.has(target.rec, id("fear"));
    };
    expect(roar()).toBe(false);
    expect(h.host.setSetting("YutyrannusFearMaxDrag", "250")).toBe("");
    h.run(1500);
    expect(roar()).toBe(true);
    h.run(1500);
    expect(roar()).toBe(false);
    h.run(1500);
    expect(roar()).toBe(true);
  } finally { h.host.shutdown(); }
});
