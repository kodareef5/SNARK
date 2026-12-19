import { expect, test } from "bun:test";
import { breathLight } from "../../client/core/wyvern-fx.ts";
import { CONTACT, LAUNCH } from "../../shared/sim/wyvern.ts";
import { BOX_SELF, CMD_MOVE, EVENT_BREATH, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_SECONDARY, MODE_SWIM } from "../../shared/sim/character.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { V_HEALTH, V_OXYGEN, V_TORPOR } from "../../shared/sim/vitals.ts";
import { ACT_RELOAD } from "../../shared/sim/weapon.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { camp, creature, id, pilot, pond, press, record, ride, send, survivor, tame, until, use, type Camp } from "../kit/kit.ts";

function offerSpoiledMeat({ h, ada }: Camp) {
  const inv = ada.inventory!, meat = id("spoiled_meat"), from = inv.item.indexOf(meat);
  const to = inv.hotbar + HOTBAR_SLOTS - 1;
  expect(send(h, ada, CMD_MOVE, w => {
    w.bits(BOX_SELF, 1); w.varint(from); w.bits(BOX_SELF, 1); w.varint(to); w.u16(0); w.u16(meat);
  })).toBe(RESULT_OK);
}

test("only hand feeding counts and early offers leave the meat untouched", () => {
  const c = camp({ items: { spoiled_meat: 3 } }), { h, ada, at, me } = c;
  try {
    const { e, rec } = creature(h, "arthropluera", { x: at.x, z: at.z + 3 });
    use(h, ada, e);
    expect(rec.tame).toBeNull();
    offerSpoiledMeat(c);
    use(h, ada, e);
    expect(rec.tame?.by).toBe(me.pid);
    use(h, ada, e);
    expect(h.host.items.inv(me).total(id("spoiled_meat"))).toBe(2);
    h.run(9200);
    use(h, ada, e);
    expect(rec.team).toBe(me.team);
    expect(rec.out).toBe(false);
    expect(h.host.items.inv(me).total(id("spoiled_meat"))).toBe(1);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("crouching allows a land approach and a pursuing hunter refuses food", () => {
  const c = camp({ items: { spoiled_meat: 1 } }), { h, ada, me, at } = c;
  try {
    offerSpoiledMeat(c);
    const p = pilot(h, ada);
    p.buttons = BTN_CROUCH;
    h.run(400);
    const { e, rec } = creature(h, "arthropluera", { x: at.x, z: at.z + 3 });
    const mind = h.host.creatures.mind;
    mind.stay(e, 0);
    h.run(1200);
    expect(mind.targetOf(e)).toBe(-1);
    p.buttons = 0;
    expect(until(h, () => mind.targetOf(e) === h.ent(ada), 2)).toBe(true);
    use(h, ada, e);
    expect(rec.tame).toBeNull();
    expect(h.host.items.inv(me).total(id("spoiled_meat"))).toBe(1);
  } finally { h.host.shutdown(); }
});

test("a knockout cannot tame an Arthropluera", () => {
  const { h, at } = camp();
  try {
    const { rec } = creature(h, "arthropluera", { x: at.x, z: at.z + 3 });
    h.host.survival.add(rec, V_TORPOR, 2000);
    h.run(200);
    expect(rec.out).toBe(true);
    expect(rec.tame).toBeNull();
  } finally { h.host.shutdown(); }
});

test("swimming breaks a hunt and lets the survivor feed it in deep water", () => {
  const place = pond(), c = camp({ place, items: { spoiled_meat: 1 }, rules: { TamingSpeedMultiplier: 2 } });
  const { h, ada, me } = c;
  try {
    offerSpoiledMeat(c);
    const { x, z } = place.water;
    h.say(ada, `tp ${x} ${z}`);
    h.run(1400);
    const { e, rec } = creature(h, "arthropluera", { x, z: z + 2.65, y: -2 });
    const mind = h.host.creatures.mind;
    mind.defend(e, h.ent(ada));
    h.run(1700);
    expect(h.world.ents.mode[e]).toBe(MODE_SWIM);
    expect(mind.targetOf(e)).toBe(-1);
    expect(rec.vitals!.max[V_OXYGEN]).toBe(0);
    use(h, ada, e);
    expect(rec.team).toBe(me.team);
    expect(h.host.items.inv(me).total(id("spoiled_meat"))).toBe(0);
  } finally { h.host.shutdown(); }
});

function saddle({ h, ada }: Camp) {
  const { e, rec } = tame(h, ada, "arthropluera", { saddled: true });
  h.world.ents.yaw[e] = 0;
  ride(h, ada, e);
  const { ents } = h.world, p = pilot(h, ada);
  p.yaw = p.pitch = 0;
  expect(until(h, () => ents.yaw[e] === 0, 3)).toBe(true);
  expect(h.reg.craftAt[rec.saddle]).toBe(id("smithy"));
  return { e, x: ents.x[e]!, z: ents.z[e]! };
}

artTest("a rider must crawl through an arc to turn the Arthropluera", () => {
  const c = camp(), { h, ada } = c;
  try {
    const { e, x, z } = saddle(c), p = pilot(h, ada), { ents } = h.world;
    p.yaw = Math.PI / 2;
    h.run(800);
    expect(ents.yaw[e]).toBe(0);
    p.moveZ = 1;
    h.run(1200);
    const yaw = ents.yaw[e]! * 2 * Math.PI / 65536;
    expect(yaw).toBeGreaterThan(.35);
    expect(yaw).toBeLessThan(1);
    const radius = Math.hypot(ents.x[e]! - x, ents.z[e]! - z) / (2 * Math.sin(yaw / 2));
    expect(radius).toBeGreaterThan(2.5);
    expect(radius).toBeLessThan(3.2);
    expect(until(h, () => ents.yaw[e] === 16384, 3)).toBe(true);
  } finally { h.host.shutdown(); }
});

artTest("a wild crawler walks into line before spitting at a flanking hunter", () => {
  const { h, ada, at } = camp();
  try {
    const { e } = creature(h, "arthropluera", { x: at.x - 11, z: at.z });
    const { ents } = h.world, mind = h.host.creatures.mind;
    ents.yaw[e] = 0;
    const x = ents.x[e]!, z = ents.z[e]!;
    mind.stay(e, 0);
    mind.defend(e, h.ent(ada));
    expect(until(h, () => ents.act[e] === ACT_RELOAD, 8)).toBe(true);
    expect(Math.hypot(x - ents.x[e]!, z - ents.z[e]!)).toBeGreaterThan(1);
  } finally { h.host.shutdown(); }
});

artTest("chewing harms metal once per bite and spares the tribe's wall", () => {
  const c = camp(), { h, ada, me } = c;
  try {
    const { x, z } = saddle(c);
    const { structs } = h.world;
    const ref = structs.add(id("wall_metal"), x, 1.5, z + 3.33, 0, 99, 10000);
    const table = structs.chunks[ref >>> 16]!, slot = ref & 65535;
    press(h, ada, BTN_PRIMARY);
    h.run(850);
    const left = table.hp[slot]!;
    expect(left).toBeLessThan(10000);
    expect(left).toBeGreaterThan(9900);
    table.owner[slot] = me.team;
    press(h, ada, BTN_PRIMARY);
    h.run(850);
    expect(table.hp[slot]).toBe(left);
  } finally { h.host.shutdown(); }
});

artTest("acid flies from the mouth, corrodes armour and stops at cover", () => {
  const c = camp({ tribe: "Reds" }), { h, ada } = c;
  try {
    const { e, x, z } = saddle(c);
    const bob = survivor(h, "bob", { tribe: "Blues", at: { x, z: z + 12 } });
    const victim = record(h, bob), inv = h.host.items.inv(victim);
    expect(h.say(bob, "armor flak")).toEqual(["wearing flak"]);
    const uses = () => inv.dur.slice(inv.armor, inv.armor + 5).reduce((a, b) => a + b);
    const before = uses();
    press(h, ada, BTN_SECONDARY);
    expect(h.world.ents.act[e]).toBe(ACT_RELOAD);
    const phases = new Set<number>();
    h.run(900, () => {
      for (const ev of ada.events) if (ev.kind === EVENT_BREATH && ev.item === id("arthropluera")) phases.add(ev.id);
    });
    expect([...phases]).toEqual([LAUNCH, CONTACT]);
    expect(before - uses()).toBeGreaterThanOrEqual(55);
    const after = uses();
    h.world.structs.add(id("wall_metal"), x, 1.5, z + 6, 0, 99, 10000);
    h.run(3000);
    press(h, ada, BTN_SECONDARY);
    h.run(900);
    expect(uses()).toBe(after);
    expect(h.host.survival.value(victim, V_HEALTH)).toBeGreaterThan(0);
  } finally { h.host.shutdown(); }
});

artTest("a wild Arthropluera opens a hunt with a ranged acid shot", () => {
  const { h, ada, at, me } = camp();
  try {
    const before = h.host.survival.value(me, V_HEALTH);
    const e = h.host.spawnCreature("core:arthropluera", at.x, at.z - 12, 1, "wild");
    h.world.ents.yaw[e] = 0;
    let launched = false;
    h.run(2650, () => {
      if (ada.events.some(ev => ev.kind === EVENT_BREATH && ev.id === LAUNCH)) launched = true;
    });
    expect(launched).toBe(true);
    expect(h.host.survival.value(me, V_HEALTH)).toBeLessThan(before);
    const acid = h.reg.combat[id("arthropluera")]!.secondary!.spit!;
    const shapes: number[] = [];
    const flash = (age: number) => breathLight((_a, _b, _r, shape) => shapes.push(shape), acid, CONTACT, 7, [1, 0, 0], [0, 0, 0], age);
    expect(flash(.2)).toBe(true);
    expect(flash(.6)).toBe(false);
    expect(shapes).toEqual([9]);
  } finally { h.host.shutdown(); }
});
