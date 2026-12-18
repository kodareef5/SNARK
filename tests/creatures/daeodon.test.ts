import { expect, test } from "bun:test";
import { canFeedStimberry } from "../../client/core/ui/inventory-pages.ts";
import { BOX_OPEN, BOX_SELF, CMD_CLOSE, CMD_FEED, CMD_MOVE, CMD_OPEN, RESULT_BUSY, RESULT_DENIED, RESULT_OK, RESULT_STALE } from "../../shared/net/protocol.ts";
import { BTN_SECONDARY, BTN_USE } from "../../shared/sim/character.ts";
import { V_FOOD, V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { camp, creature, id, pilot, press, put, record, ride, send, survivor, tame, until, use } from "../kit/kit.ts";

const rates = { DinoCharacterFoodDrainMultiplier: 0, DinoCharacterHealthRecoveryMultiplier: 0, PlayerCharacterHealthRecoveryMultiplier: 0 };

test("secondary heals allies, rider and healer each second, charging only actual HP", () => {
  const { h, ada, me, at } = camp({ rules: rates });
  try {
    const { e, rec } = tame(h, ada, "daeodon", { saddled: true });
    const ally = creature(h, "trike", { x: at.x + 10, z: at.z });
    const far = creature(h, "trike", { x: at.x - 31, z: at.z });
    const wild = creature(h, "dodo", { x: at.x - 8, z: at.z });
    h.host.taming.give(ally.rec, me, 1);
    h.host.taming.give(far.rec, me, 1);
    ride(h, ada, e);
    const sv = h.host.survival;
    const hp = () => [rec, me, ally.rec, far.rec, wild.rec].map(r => sv.value(r, V_HEALTH));
    for (const target of [rec, ally.rec, far.rec]) sv.add(target, V_HEALTH, 1000);
    const before = hp(), food = sv.value(rec, V_FOOD);
    [rec, me, ally.rec, far.rec, wild.rec].forEach(r => sv.add(r, V_HEALTH, -25));
    const p = pilot(h, ada);
    p.buttons = BTN_SECONDARY;
    h.run(350);
    expect(hp()).toEqual(before.map((v, i) => v - [5, 15, 5, 25, 25][i]!));
    expect(food - sv.value(rec, V_FOOD)).toBeCloseTo(190);
    const handle = (e: number) => h.world.ents.handleOf(e);
    expect(ada.heals).toHaveLength(1);
    expect(ada.heals[0]!.healer).toBe(handle(e));
    expect(ada.heals[0]!.radius).toBe(25);
    expect(ada.heals[0]!.targets.sort()).toEqual([e, h.ent(ada), ally.e].map(handle).sort());
    h.run(2100);
    p.buttons = 0;
    expect(ada.heals).toHaveLength(3);
    expect(hp()).toEqual(before.map((v, i) => i < 3 ? v : v - 25));
    expect(food - sv.value(rec, V_FOOD)).toBeCloseTo(295);
    sv.add(rec, V_HEALTH, -40);
    h.run(1100);
    expect(sv.value(rec, V_HEALTH)).toBe(before[0]! - 40);
  } finally { h.host.shutdown(); }
});

test("an owned Daeodon eats meat to refill food but leaves Stimberries alone", () => {
  const { h, ada } = camp({ rules: rates });
  try {
    const { rec } = tame(h, ada, "daeodon");
    const { items, survival, taming } = h.host;
    const food = () => survival.value(rec, V_FOOD), start = food();
    survival.add(rec, V_FOOD, -400);
    items.mint(rec, id("meat"), 1);
    items.mint(rec, id("meat_cooked"), 1);
    items.mint(rec, id("stimberry"), 4);
    taming.meal(rec);
    h.run(400);
    expect(food()).toBeCloseTo(start - 250);
    expect(rec.inv!.total(id("stimberry"))).toBe(4);
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("feeding one Stimberry spends food and leaves collectible medium feces", () => {
  const { h, ada, me } = camp({ rules: { ...rates, DaeodonStimberryFoodCost: 36, DaeodonStimberryCooldown: 2 } });
  try {
    const { e, rec } = tame(h, ada, "daeodon");
    const { survival, items, feces, records } = h.host, berry = id("stimberry");
    const food = () => survival.value(rec, V_FOOD), before = food();
    items.mint(rec, berry, 3);
    expect(send(h, ada, CMD_OPEN, w => w.u32(e))).toBe(RESULT_OK);
    h.run(250);
    expect(canFeedStimberry(ada, h.reg, berry)).toBe(true);
    const feed = (item = berry) => send(h, ada, CMD_FEED, w => { w.varint(0); w.u16(item); });
    expect(feed(id("meat"))).toBe(RESULT_STALE);
    expect(feed()).toBe(RESULT_OK);
    expect(feed()).toBe(RESULT_BUSY);
    expect([rec.inv!.total(berry), before - food(), feces.dropped]).toEqual([2, 36, 1]);
    h.run(2100);
    survival.add(rec, V_FOOD, 35 - food());
    expect(feed()).toBe(RESULT_DENIED);
    expect(rec.inv!.total(berry)).toBe(2);
    send(h, ada, CMD_CLOSE);
    const heap = [...records.byPid.values()].find(r => r.kind === id("feces"))!;
    const dung = id("feces_medium");
    expect(heap.inv!.total(dung)).toBe(1);
    h.world.ents.setPosition(e, heap.x - 6, heap.y, heap.z);
    put(h, ada, { x: heap.x + 1, z: heap.z });
    use(h, ada, records.entOf.get(heap.pid)!);
    expect(ada.open?.inventory.total(dung)).toBe(1);
    expect(send(h, ada, CMD_MOVE, w => {
      w.bits(BOX_OPEN, 1); w.varint(0); w.bits(BOX_SELF, 1); w.varint(0); w.u16(1); w.u16(dung);
    })).toBe(RESULT_OK);
    expect(me.inv!.total(dung)).toBe(1);
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("healing continues after dismount and stops at knockout or a second press", () => {
  const { h, ada } = camp({ rules: rates });
  try {
    const { e, rec } = tame(h, ada, "daeodon", { saddled: true });
    ride(h, ada, e);
    const sv = h.host.survival;
    sv.add(rec, V_HEALTH, -250);
    const hp = () => sv.value(rec, V_HEALTH), start = hp();
    press(h, ada, BTN_SECONDARY);
    press(h, ada, BTN_SECONDARY);
    h.run(1000);
    expect(hp()).toBeCloseTo(start + 20);
    press(h, ada, BTN_SECONDARY);
    press(h, ada, BTN_USE);
    h.run(1000);
    expect(ada.driving).toBe(-1);
    expect(hp()).toBeCloseTo(start + 60);
    sv.add(rec, V_TORPOR, 2000);
    h.run(1400);
    expect(rec.out).toBe(true);
    expect(hp()).toBeCloseTo(start + 60);
  } finally { h.host.shutdown(); }
});

test("two allied healers cannot stack on the same target or charge twice", () => {
  const { h, ada, me, at } = camp({ rules: rates });
  try {
    const bo = survivor(h, "bo", { at: { x: at.x + 8, z: at.z } });
    const one = tame(h, ada, "daeodon", { saddled: true });
    const two = tame(h, bo, "daeodon", { saddled: true });
    const other = record(h, bo);
    ride(h, ada, one.e);
    ride(h, bo, two.e);
    const sv = h.host.survival, food = () => sv.value(two.rec, V_FOOD);
    sv.add(one.rec, V_HEALTH, 1000);
    sv.add(two.rec, V_HEALTH, 1000);
    sv.add(other, V_HEALTH, -40);
    const before = food();
    press(h, ada, BTN_SECONDARY);
    expect(sv.value(other, V_HEALTH)).toBeCloseTo(60);
    expect(bo.heals).toHaveLength(0);
    h.world.trust.alliances.add(1, me.team);
    h.world.trust.alliances.add(1, other.team);
    press(h, ada, BTN_SECONDARY);
    press(h, bo, BTN_SECONDARY);
    expect(sv.value(other, V_HEALTH)).toBeCloseTo(70);
    expect(food()).toBe(before);
    expect(bo.heals).toHaveLength(1);
    h.run(1000);
    expect(sv.value(other, V_HEALTH)).toBeCloseTo(80);
    expect(bo.heals).toHaveLength(2);
  } finally { h.host.shutdown(); }
});

test("live radius and food settings bound a pulse before the Daeodon starves", () => {
  const { h, ada, me, at } = camp({ rules: { ...rates, DaeodonHealingRadius: 3,
    DaeodonHealingMin: 0, DaeodonHealingPercent: 10, DaeodonHealingCap: 30,
    DaeodonHealingStartFood: 30, DaeodonHealingFoodPerSecond: 10, DaeodonHealingFoodPerHP: 2 } });
  try {
    const { e, rec } = tame(h, ada, "daeodon", { saddled: true });
    const target = creature(h, "trike", { x: at.x + 7, z: at.z });
    h.host.taming.give(target.rec, me, 1);
    ride(h, ada, e);
    const sv = h.host.survival;
    sv.add(rec, V_HEALTH, 1000);
    sv.add(rec, V_FOOD, 130 - sv.value(rec, V_FOOD));
    sv.add(target.rec, V_HEALTH, -120);
    const hp = () => sv.value(target.rec, V_HEALTH), start = hp();
    press(h, ada, BTN_SECONDARY);
    expect(hp()).toBe(start);
    expect(sv.value(rec, V_FOOD)).toBe(130);
    expect(h.host.setSetting("DaeodonHealingRadius", "101")).not.toBe("");
    expect(h.host.setSetting("DaeodonHealingRadius", "10")).toBe("");
    press(h, ada, BTN_SECONDARY);
    expect(hp()).toBe(start + 30);
    expect(sv.value(rec, V_FOOD)).toBe(30);
    h.run(900);
    expect(hp()).toBe(start + 40);
    expect(sv.value(rec, V_FOOD)).toBe(0);
    sv.add(rec, V_FOOD, 900);
    h.run(1200);
    expect(hp()).toBe(start + 40);
  } finally { h.host.shutdown(); }
});

test("a wild Daeodon eats meat after knockout and bears live young", () => {
  const { h, ada, at, me } = camp({ items: { meat: 1 }, rules: { TamingSpeedMultiplier: 50 } });
  try {
    const { e, rec } = creature(h, "daeodon", { x: at.x, z: at.z + 2.5 });
    h.host.survival.add(rec, V_TORPOR, 801);
    h.run(100);
    expect(rec.out).toBe(true);
    const saddle = id("saddle_daeodon");
    expect(h.reg.craftAt[saddle]).toBe(id("smithy"));
    expect(h.reg.recipeOf[saddle]).toEqual(Uint16Array.of(id("hide"), 290, id("fiber"), 155, id("ingot"), 20));
    h.host.survival.add(rec, V_FOOD, -11);
    use(h, ada, e);
    const meat = id("meat"), slot = ada.inventory!.item.indexOf(meat);
    expect(send(h, ada, CMD_MOVE, w => {
      w.bits(BOX_SELF, 1); w.varint(slot); w.bits(BOX_OPEN, 1); w.varint(0); w.u16(1); w.u16(meat);
    })).toBe(RESULT_OK);
    expect(until(h, () => rec.team === me.team, 2)).toBe(true);
    expect([rec.out, rec.inv!.total(meat)]).toEqual([false, 0]);
    expect(h.reg.breedEgg[rec.kind]).toBe(0);
    expect(h.reg.incubateTicks[rec.kind]).toBeGreaterThan(0);
    expect(h.reg.matureTicks[rec.kind]!).toBeGreaterThan(h.reg.incubateTicks[rec.kind]!);
  } finally { h.host.shutdown(); }
});
