// The griffin in the air (planning/workstreams/griffin.md, "Flight and combat"): ARK's speeds and stamina, a take-off that
// leaves the ground inside its clip, a glide, a banked turn, a hover, a landing that plants on its touchdown tick, and
// the stoop, ridden and wild. The rules are shared/sim/soar-late.ts, on the server and in the rider's client alike.

import { expect } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { GRIFFIN_FLY, GRIFFIN_FLY_SPRINT } from "../../content/creatures/griffin.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import type { SpeciesDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { CMD_ORDER, ORDER_FOLLOW } from "../../shared/net/protocol.ts";
import { BTN_BRAKE, BTN_JUMP, BTN_SPRINT, MF_WINDED, MODE_FLYER, MODE_WALK, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { SOAR_FLAP, SOAR_GLIDE, SOAR_SINK } from "../../shared/sim/soar.ts";
import { ACT_COOL, ACT_EQUIP, ACT_HOLD, ACT_NONE } from "../../shared/sim/weapon.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import { test } from "../fixtures/needs-art.ts";
import type { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { BAD_LINK, camp, creature, id, pilot, pos, ride, tame, until, type CampOptions } from "../kit/kit.ts";

const reg = coreRegistry();
const kind = id("griffin");
const def = reg.defs[kind] as SpeciesDef;
const soar = def.fly!.soar!;
const TICK_MS = 1000 / TICK_RATE;

/** Ada on a tamed griffin of her tribe, rested, with what a flight test reads of it. */
function mounted(o: CampOptions = {}) {
  const { h, ada, me } = camp({ tribe: "Riders", ...o });
  const mine = tame(h, ada, "griffin");
  ride(h, ada, mine.e);
  h.run(2000);
  return { h, ada, me, ...flown(h, mine.e), p: pilot(h, ada) };
}

/** What a test reads of griffin `e`: its height over the ground, its speed, and a run that keeps every act and way of flying it shows. */
function flown(h: Harness, e: number) {
  const ents = h.world.ents, move = reg.tamedMove[kind]!;
  const up = (): number => ents.y[e]! - groundUnder(h.world.hf, ents.x[e]!, ents.z[e]!, move.radius);
  const speed = (): number => Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!);
  const acts = new Set<number>(), ways = new Set<number>();
  const run = (ms: number, each?: () => void): void =>
    h.run(ms, () => {
      acts.add(ents.act[e]!);
      if (ents.mode[e] === MODE_FLYER) ways.add(ents.creatureMode[e]!);
      each?.();
    });
  return { e, ents, up, speed, acts, ways, run };
}

/** Whether the rider's client has its mount where the server has it. */
function agrees(h: Harness, s: ClientSession, e: number): boolean {
  const ents = h.world.ents;
  return Math.hypot(s.own.x - ents.x[e]!, s.own.y - ents.y[e]!, s.own.z - ents.z[e]!) < 0.05 && s.own.mode === ents.mode[e] && s.own.act === ents.act[e];
}

test("it flies on ARK's numbers, with no barrel roll", () => {
  const m = reg.move[kind]!, tamed = reg.tamedMove[kind]!;
  // 750 units a second and a sprint of 1,500, 0.325 stamina a second and 6 sprinting, and 10 s before any comes back.
  expect([m.flies, m.flySpeed, m.flySpeed * m.flySprintMul, tamed.flySprintMul, m.staminaFly, m.staminaFlySprint, m.regenWaitTicks]).toEqual([true, GRIFFIN_FLY, GRIFFIN_FLY_SPRINT, 2, 11, 200, 300]);
  expect([m.rollTicks, m.rollBurst, m.staminaRoll, def.fly!.roll]).toEqual([0, 0, 0, undefined]);
  // Its moves are its combat's too, and its path turns slower than it faces, so it banks.
  expect([reg.groundActions[kind]!.soar === soar, soar.steer < def.fly!.turn, soar.stoop.top > GRIFFIN_FLY_SPRINT * 1.365]).toEqual([true, true, true]);
});

test("ridden, it leaves the ground inside its take-off, flies, sprints, glides, banks, hovers and plants on its landing's touchdown, and nothing is corrected", () => {
  const { h, ada, e, ents, p, up, speed, acts, ways, run } = mounted();
  const from = pos(h, e), settled = ada.stats.corrections, quick = ents.speedQ[e]! / 1000;
  // Space: its take-off begins at once, and its feet stay on the ground until the clip's tick for it.
  p.yaw = p.pitch = 0;
  p.buttons |= BTN_JUMP;
  let left = -1, high = 0;
  run(soar.takeOff.ticks * TICK_MS + 100, () => {
    if (ents.act[e] !== ACT_EQUIP) return;
    if (up() > 0.02 && left < 0) left = ents.actTicks[e]!;
    high = Math.max(high, up());
  });
  expect([acts.has(ACT_EQUIP), left > soar.takeOff.lifts - 3 && left < soar.takeOff.lifts + 8, ents.mode[e], ents.act[e]]).toEqual([true, true, MODE_FLYER, ACT_NONE]);
  // It has gone where the clip's root went: 6.74 m forward and 1.76 m up.
  expect([Math.abs(pos(h, e).z - from.z - 6.74) < 0.4, Math.abs(up() - 1.76) < 0.1]).toEqual([true, true]);
  // Forward along the look it flies at 750 units a second times its speed stat, and sprinting at 1,500.
  p.moveZ = 1;
  p.pitch = 0.3;
  run(2500);
  p.pitch = 0;
  run(1000);
  expect(speed()).toBeCloseTo(GRIFFIN_FLY * quick, 1);
  p.buttons |= BTN_SPRINT;
  run(1500);
  expect(speed()).toBeCloseTo(GRIFFIN_FLY_SPRINT * quick, 1);
  // The way let go, it coasts on spread wings: two seconds on it has lost 3 m/s and sunk, and still flies.
  p.buttons &= ~BTN_SPRINT;
  p.moveZ = 0;
  const fast = speed(), was = up();
  run(2000);
  expect([ents.creatureMode[e], Math.abs(fast - speed() - 2 * soar.glide.slow) < 0.3, was - up() > 1.5 && was - up() < 3.5]).toEqual([SOAR_GLIDE, true, true]);
  // A turn: its path lags its facing, which its pose shows as a bank to that side.
  p.moveZ = 1;
  p.yaw = Math.PI / 2;
  const st = new AnimState();
  let bank = 0;
  run(1200, () => {
    st.unpack(ents.anim[e]!);
    bank = Math.max(bank, st.bank);
  });
  expect(bank).toBeGreaterThan(2);
  // The brake stops it where it is, and it hovers.
  p.moveZ = 0;
  p.buttons |= BTN_BRAKE;
  run(1500);
  expect([speed(), ents.mode[e], ents.creatureMode[e]]).toEqual([0, MODE_FLYER, SOAR_FLAP]);
  p.buttons &= ~BTN_BRAKE;
  // Space again: it sinks, alights from where its clip begins, and plants on the touchdown's tick.
  p.buttons &= ~BTN_JUMP;
  let began = -1, touched = -1;
  run(9000, () => {
    if (ents.act[e] === ACT_COOL && ents.mode[e] === MODE_FLYER && began < 0) began = up();
    if (ents.mode[e] === MODE_WALK && touched < 0) touched = ents.actTicks[e]!;
  });
  expect([ways.has(SOAR_SINK), began > 1 && began <= soar.alight.travel.up[0]!, touched, ents.mode[e], ents.act[e], up() < 0.01]).toEqual([true, true, soar.alight.touch, MODE_WALK, ACT_NONE, true]);
  expect([agrees(h, ada, e), ada.stats.corrections - settled]).toEqual([true, 0]);
  h.host.shutdown();
});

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
  expect(until(h, () => ents.mode[e] === MODE_WALK && ents.act[e] === ACT_NONE, 20)).toBe(true);
  // Its jump still held, it stays down while it is winded.
  run(2000);
  expect([ents.mode[e], up() < 0.01]).toEqual([MODE_WALK, true]);
  h.host.shutdown();
});

test("the stoop: sprinting with the look steep it folds and gains speed past its sprint; the look raised ends it, and it keeps the speed for some seconds", () => {
  const { h, ada, e, ents, p, up, speed, run } = mounted();
  const quick = ents.speedQ[e]! / 1000, sprint = GRIFFIN_FLY_SPRINT * quick, settled = ada.stats.corrections;
  p.buttons |= BTN_JUMP | BTN_SPRINT;
  p.moveZ = 1;
  p.pitch = 1.1;
  run(9000);
  expect(up()).toBeGreaterThan(60);
  // Not steep enough, it only flies down.
  p.pitch = -(soar.stoop.enter - 8) * (Math.PI / 180);
  run(1500);
  expect([ents.act[e], speed() <= sprint + 0.1]).toEqual([ACT_NONE, true]);
  // Steep, it stoops: faster every tick, to no more than the stoop's top.
  p.pitch = -1;
  run(600);
  const early = speed();
  expect([ents.act[e], early > sprint]).toEqual([ACT_HOLD, true]);
  run(1200);
  expect([ents.act[e], speed() > early + 5, speed() <= soar.stoop.top + 0.01]).toEqual([ACT_HOLD, true, true]);
  // The look raised: the pull-out, its path coming round at its own rate, and what it gained bleeding off slowly.
  const carried = speed(), low = up();
  p.pitch = 0;
  run(300);
  expect([ents.act[e], ents.creatureMode[e]]).toEqual([ACT_COOL, SOAR_GLIDE]);
  run(1700);
  expect([ents.act[e], Math.abs(ents.vy[e]!) < 0.5, speed() > sprint + 5, carried - speed() < 2 * soar.stoop.keep + 1.5, up() > 5 && up() < low]).toEqual([ACT_NONE, true, true, true, true]);
  // The sprint let go ends one too.
  p.buttons &= ~BTN_SPRINT;
  run(500);
  p.buttons |= BTN_SPRINT;
  p.pitch = 1.1;
  run(6000);
  p.pitch = -1;
  run(800);
  expect(ents.act[e]).toBe(ACT_HOLD);
  p.buttons &= ~BTN_SPRINT;
  run(200);
  expect(ents.act[e]).toBe(ACT_COOL);
  expect(ada.stats.corrections - settled).toBe(0);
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
  expect(until(h, () => ents.mode[e] === MODE_WALK && ents.act[e] === ACT_NONE, 30)).toBe(true);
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
  expect(until(h, () => {
    if (ents.mode[wild.e] === MODE_FLYER && had < 0) had = ents.stamina[wild.e]!;
    if (ents.mode[wild.e] === MODE_FLYER && ents.act[wild.e] === ACT_EQUIP && wild.up() < 0.02) ran = Math.max(ran, ents.actTicks[wild.e]!);
    return ents.mode[wild.e] === MODE_FLYER && ents.act[wild.e] === ACT_NONE;
  }, 25)).toBe(true);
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
  const done = until(h, () => (mine.acts.add(ents.act[mine.e]!), ents.mode[mine.e] === MODE_WALK && ents.act[mine.e] === ACT_NONE), 40);
  expect(done).toBe(true);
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
  expect(until(h, () => (wild.acts.add(ents.act[wild.e]!), ents.mode[wild.e] === MODE_WALK && ents.act[wild.e] !== ACT_COOL && wild.acts.has(ACT_COOL)), 40)).toBe(true);
  expect([Math.hypot(ents.x[wild.e]! - ents.x[prey.e]!, ents.z[wild.e]! - ents.z[prey.e]!) < 22, ents.mode[her]]).toEqual([true, MODE_WALK]);
  h.host.shutdown();
});
