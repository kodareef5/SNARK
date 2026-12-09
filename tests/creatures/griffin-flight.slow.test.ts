// The griffin's longer flights (griffin-flight.test.ts has the short ones): spent in the air, a poor link, and the
// wild and the riderless tame, which fly by the wild flyer's mind (server/behavior.ts) with the griffin's own moves.

import { expect } from "bun:test";
import { CMD_ORDER, ORDER_FOLLOW } from "../../shared/net/protocol.ts";
import { BTN_BRAKE, BTN_JUMP, BTN_SPRINT, MF_WINDED, MODE_FLYER, MODE_WALK, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { SOAR_SINK } from "../../shared/sim/soar.ts";
import { ACT_COOL, ACT_EQUIP, ACT_HOLD, ACT_NONE } from "../../shared/sim/weapon.ts";
import { SOAR, agrees, flown, mounted } from "../fixtures/griffin-ridden.ts";
import { test } from "../fixtures/needs-art.ts";
import { BAD_LINK, camp, creature, pilot, tame, until } from "../kit/kit.ts";

const soar = SOAR;

test("spent in the air it comes down and lands, and does not go up again until it has rested", () => {
  const { h, e, ents, p, up, run } = mounted();
  p.buttons |= BTN_JUMP;
  p.moveZ = 1;
  p.pitch = 0.4;
  run(6000);
  ents.stamina[e] = 2 * STAMINA_UNITS;
  p.pitch = 0;
  p.buttons |= BTN_SPRINT;
  run(1000);
  expect([(ents.mflags[e]! & MF_WINDED) !== 0, ents.mode[e], ents.creatureMode[e]]).toEqual([true, MODE_FLYER, SOAR_SINK]);
  const landed = (): boolean => ents.mode[e] === MODE_WALK && ents.act[e] === ACT_NONE;
  expect(until(h, landed, 20)).toBe(true);
  // Its jump still held, it stays down while it is winded.
  run(2000);
  expect([ents.mode[e], up() < 0.01]).toEqual([MODE_WALK, true]);
  h.host.shutdown();
});


test("over a poor link the rider's client and the server agree through a take-off, a stoop and a landing", () => {
  const { h, ada, e, ents, p, up, run, acts } = mounted({ link: BAD_LINK, tribe: undefined });
  const settled = [ada.stats.corrections, ada.stats.stateCorrections];
  p.buttons |= BTN_JUMP;
  run(3000);
  expect([ents.mode[e], agrees(h, ada, e) || ada.own.mode === MODE_FLYER]).toEqual([MODE_FLYER, true]);
  p.buttons |= BTN_SPRINT;
  p.moveZ = 1;
  p.pitch = 1.1;
  run(7000);
  p.pitch = -1;
  run(1500);
  expect([ents.act[e], ada.own.act]).toEqual([ACT_HOLD, ACT_HOLD]);
  p.pitch = 0;
  p.buttons &= ~BTN_SPRINT;
  run(2500);
  p.moveZ = 0;
  p.buttons |= BTN_BRAKE;
  run(2500);
  p.buttons &= ~(BTN_BRAKE | BTN_JUMP);
  const landed = (): boolean => ents.mode[e] === MODE_WALK && ents.act[e] === ACT_NONE;
  expect(until(h, landed, 30)).toBe(true);
  h.run(1000);
  // Come to rest, the client has its mount where the server has it, and was never corrected on the way.
  expect([acts.has(ACT_EQUIP), acts.has(ACT_HOLD), acts.has(ACT_COOL), up() < 0.01, agrees(h, ada, e)]).toEqual([true, true, true, true, true]);
  expect([ada.stats.corrections - settled[0]!, ada.stats.stateCorrections - settled[1]!]).toEqual([0, 0]);
  h.host.shutdown();
});


test("a wild griffin takes off by its own take-off; a riderless tame follows its owner through the air and alights when she walks", () => {
  const { h, ada, at } = camp({ tribe: "Riders" });
  const ents = h.world.ents;
  h.host.survival.gods.add(h.client(ada)!.pid);
  // A wild one out of sight of her rests a few seconds, then flies: its feet on the ground until its clip lifts them.
  const wild = flown(h, h.host.spawnCreature("core:griffin", at.x + 70, at.z + 70, 1));
  let ran = 0, had = -1;
  const flying = (): boolean => {
    if (ents.mode[wild.e] === MODE_FLYER && had < 0) had = ents.stamina[wild.e]!;
    if (ents.mode[wild.e] === MODE_FLYER && ents.act[wild.e] === ACT_EQUIP && wild.up() < 0.02) ran = Math.max(ran, ents.actTicks[wild.e]!);
    return ents.mode[wild.e] === MODE_FLYER && ents.act[wild.e] === ACT_NONE;
  };
  expect(until(h, flying, 25)).toBe(true);
  // Nobody rides it, so its flight costs it no stamina.
  expect([ran >= soar.takeOff.lifts - 3, wild.up() > 1.5, ents.stamina[wild.e]]).toEqual([true, true, had]);
  h.host.creatures.remove(wild.e);
  // Her tame, told to follow, takes wing after her as she flies off, and comes down to her when she walks.
  const mine = flown(h, tame(h, ada, "griffin").e), p = pilot(h, ada);
  ada.command(CMD_ORDER, (w) => (w.u32(mine.e), w.u8(ORDER_FOLLOW)));
  mine.run(500);
  h.say(ada, "fly");
  [p.yaw, p.pitch, p.moveZ] = [0, 0.6, 1];
  mine.run(3000);
  [p.pitch, p.moveZ, p.yaw] = [0, 0.4, Math.PI / 2];
  mine.run(9000);
  p.moveZ = 0;
  mine.run(3000);
  expect([ents.mode[mine.e], mine.acts.has(ACT_EQUIP), mine.up() > 8]).toEqual([MODE_FLYER, true, true]);
  h.say(ada, "walk");
  const down = (): boolean => (mine.acts.add(ents.act[mine.e]!), ents.mode[mine.e] === MODE_WALK && ents.act[mine.e] === ACT_NONE);
  expect(until(h, down, 40)).toBe(true);
  expect([mine.acts.has(ACT_COOL), mine.up() < 0.01]).toEqual([true, true]);
  h.host.shutdown();
});


test("a wild one that hunts comes down beside its prey and fights on the ground", () => {
  const { h, ada, at } = camp();
  const ents = h.world.ents, her = h.ent(ada);
  h.host.survival.gods.add(h.client(ada)!.pid);
  const prey = creature(h, "parasaur", { x: at.x + 40, z: at.z + 40 });
  const wild = flown(h, h.host.spawnCreature("core:griffin", at.x + 60, at.z + 60, 1));
  // Aloft over it, it is set on the parasaur.
  ents.mode[wild.e] = MODE_FLYER;
  ents.y[wild.e] = ents.y[wild.e]! + 15;
  h.host.creatures.mind.attack(wild.e, prey.e);
  const stands = (): boolean => (wild.acts.add(ents.act[wild.e]!), ents.mode[wild.e] === MODE_WALK && ents.act[wild.e] !== ACT_COOL && wild.acts.has(ACT_COOL));
  expect(until(h, stands, 40)).toBe(true);
  expect([Math.hypot(ents.x[wild.e]! - ents.x[prey.e]!, ents.z[wild.e]! - ents.z[prey.e]!) < 22, ents.mode[her]]).toEqual([true, MODE_WALK]);
  h.host.shutdown();
});
