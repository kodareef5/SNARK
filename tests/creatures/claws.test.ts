import { expect, test } from "bun:test";
import { ACT_RELOAD } from "../../shared/sim/weapon.ts";
import { ZONE_HAND_L, ZONE_TORSO } from "../../shared/anim/human.ts";
import { DMG_EXPLOSIVE, DMG_PIERCE } from "../../shared/sim/damage.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { MODE_SWIM, BTN_JUMP, BTN_PRIMARY, BTN_SECONDARY, BTN_SPRINT } from "../../shared/sim/character.ts";
import { CLAW_LEFT, CLAW_RIGHT, IMPALE_SLOT } from "../../shared/sim/seats.ts";
import { camp, creature, pilot, pond, pos, press, put, ride, tame, until } from "../kit/kit.ts";

test("a rider can hold two creatures, throw one and release the other", () => {
  const { h, ada, me } = camp(), { ents } = h.world;
  const crab = tame(h, ada, "karkinos", { saddled: true });
  ride(h, ada, crab.e);
  const p = pilot(h, ada), { x, z } = pos(h, crab.e);
  p.yaw = p.pitch = 0;
  h.run(1750);
  const left = creature(h, "dodo", { x: x + .85, z: z + 5.93 });
  const right = creature(h, "dodo", { x: x - .85, z: z + 5.93 });
  for (const bird of [left, right]) h.host.taming.give(bird.rec, me, 0, "forced");
  press(h, ada, BTN_SPRINT | BTN_PRIMARY);
  h.run(750);
  expect(ents.seatSlot[left.e]).toBe(CLAW_LEFT);
  press(h, ada, BTN_SPRINT | BTN_SECONDARY);
  h.run(750);
  expect([ents.seatSlot[left.e], ents.seatSlot[right.e], ents.hold[crab.e]]).toEqual([CLAW_LEFT, CLAW_RIGHT, 3]);
  press(h, ada, BTN_PRIMARY);
  expect(until(h, () => !ents.seat[left.e], 1)).toBe(true);
  expect(ents.vz[left.e]).toBeGreaterThan(10);
  expect(ents.seatSlot[right.e]).toBe(CLAW_RIGHT);
  h.host.impale.release(crab.rec.pid);
  expect([ents.seat[right.e], ents.hold[crab.e]]).toEqual([0, 0]);
});

test("Karkinos charges on the ground and springs on release", () => {
  const { h, ada } = camp(), { ents } = h.world;
  const { e } = tame(h, ada, "karkinos", { saddled: true });
  ride(h, ada, e);
  const y = ents.y[e]!, p = pilot(h, ada);
  p.buttons = BTN_JUMP;
  h.run(1100);
  expect(ents.y[e]).toBeCloseTo(y, 1);
  p.buttons = 0;
  h.run(320);
  expect(ents.y[e]).toBeGreaterThan(y + 3);
});

test("the leaping bite carries small prey and drains stamina until released", () => {
  const { h, ada } = camp(), { ents } = h.world;
  const { e } = tame(h, ada, "kaprosuchus", { saddled: true });
  ride(h, ada, e);
  const { x, z } = pos(h, e);
  const yaw = pilot(h, ada).yaw = ents.yaw[e]! * (2 * Math.PI / 65536);
  const prey = creature(h, "hyaenodon", { x: x + 5.1 * Math.sin(yaw), z: z + 5.1 * Math.cos(yaw) }, 10);
  press(h, ada, BTN_SECONDARY);
  expect(until(h, () => ents.seatSlot[prey.e] === IMPALE_SLOT, 1)).toBe(true);
  const stamina = ents.stamina[prey.e]!;
  pilot(h, ada).moveZ = 1;
  h.run(520);
  expect(ents.seatSlot[prey.e]).toBe(IMPALE_SLOT);
  expect(ents.stamina[prey.e]).toBeLessThan(stamina);
  press(h, ada, BTN_SECONDARY);
  expect(ents.seat[prey.e]).toBe(0);
});

test("a shell blast knocks out Karkinos after darts and claw blasts fail", () => {
  const { h, at } = camp(), { combat, survival } = h.host;
  const { e, rec } = creature(h, "karkinos", { x: at.x, z: at.z + 8 });
  const { x, y, z } = pos(h, e);
  const hit = (type: number, zone: number, base: number) => combat.land({
    by: null, x: at.x, z: at.z, item: 0, base, type, quality: 1, draw: 1, attack: 1,
    torporInstant: type === DMG_PIERCE ? 6 : 0, torporOver: type === DMG_PIERCE ? 8 : 0, torporSeconds: 2, buff: 0,
  }, e, zone, x, y + 3.8, z, 8);
  hit(DMG_PIERCE, ZONE_TORSO, 100);
  hit(DMG_EXPLOSIVE, ZONE_HAND_L, 300);
  h.run(550);
  expect(survival.value(rec, V_TORPOR)).toBe(0);
  expect(rec.out).toBe(false);
  hit(DMG_EXPLOSIVE, ZONE_TORSO, 300);
  expect(rec.out).toBe(true);
  expect(rec.dead).toBe(false);
});

test("a mounted Karkinos can hit small prey with either claw without grabbing", () => {
  const { h, ada } = camp(), { survival } = h.host;
  const crab = tame(h, ada, "karkinos", { saddled: true });
  ride(h, ada, crab.e);
  const p = pilot(h, ada), { x, z } = pos(h, crab.e);
  p.yaw = p.pitch = 0;
  h.run(1750);
  const left = creature(h, "dodo", { x: x + 1.13, z: z + 6.17 });
  const right = creature(h, "dodo", { x: x - 1.13, z: z + 6.17 });
  const hp = (bird: typeof left) => survival.value(bird.rec, V_HEALTH);
  const start = hp(left);
  press(h, ada, BTN_PRIMARY);
  h.run(750);
  expect(hp(left)).toBeLessThan(start);
  expect(hp(right)).toBe(start);
  press(h, ada, BTN_SECONDARY);
  h.run(750);
  expect(hp(right)).toBeLessThan(start);
  expect(h.world.ents.hold[crab.e]).toBe(0);
});

test("a leaping Kapro can pull a rider from a Raptor but not a Stego", () => {
  for (const species of ["raptor", "stego"]) {
    const { h, ada, me } = camp(), { ents } = h.world;
    const { e } = tame(h, ada, species, { saddled: true });
    ride(h, ada, e);
    const { x, z } = pos(h, e), kapro = creature(h, "kaprosuchus", { x, z: z - 3 });
    const attack = h.reg.combat[kapro.rec.kind]!.secondary!;
    ents.yaw[kapro.e] = 0;
    ents.act[kapro.e] = ACT_RELOAD;
    ents.actTicks[kapro.e] = attack.lands;
    ents.pose(kapro.e, h.world.tick);
    h.host.combat.creatureContact(kapro.rec, e, attack, undefined, [x, 1, z], ZONE_TORSO, 1);
    expect(h.host.impale.held(me.pid)).toBe(species === "raptor");
    h.run(500);
    expect(ents.seat[h.ent(ada)]).toBe(1 + (species === "raptor" ? kapro.e : e));
    h.host.shutdown();
  }
});

test("a wild Kapro closes on a swimmer and holds them at the surface", () => {
  const place = pond(), { h, ada } = camp({ place }), { ents } = h.world;
  try {
    const { x, z } = place.water;
    put(h, ada, { x, z });
    const player = h.ent(ada);
    pilot(h, ada).buttons = BTN_JUMP;
    expect(until(h, () => ents.y[player]! > -1.6, 4)).toBe(true);
    pilot(h, ada).buttons = 0;
    const { e } = creature(h, "kaprosuchus", { x, y: -.93, z: z - 3.4 });
    ents.yaw[e] = 0;
    h.host.creatures.mind.attack(e, player);
    expect(until(h, () => ents.seatSlot[player] === IMPALE_SLOT, 3)).toBe(true);
    expect(ents.mode[e]).toBe(MODE_SWIM);
    h.run(500);
    expect(ents.seat[player]).toBe(e + 1);
  } finally { h.host.shutdown(); }
});
