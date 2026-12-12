// The griffin's longer flights (griffin-flight.test.ts has the short ones): spent in the air, a poor link, and the
// wild and the riderless tame, which fly by the wild flyer's mind (server/behavior.ts) with the griffin's own moves.

import { expect } from "bun:test";
import { RemoteSample } from "../../client/core/session.ts";
import { CreatureSounds } from "../../client/core/sound/creatures.ts";
import { SoundLibrary } from "../../client/core/sound/library.ts";
import { Resolver } from "../../client/core/sound/resolve.ts";
import { CMD_ORDER, ORDER_FOLLOW } from "../../shared/net/protocol.ts";
import { BTN_BRAKE, BTN_JUMP, BTN_PRIMARY, BTN_SECONDARY, BTN_SPRINT, MF_WINDED, MODE_FLYER, MODE_WALK, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { SOAR_SINK } from "../../shared/sim/soar.ts";
import { ACT_COOL, ACT_EQUIP, ACT_HOLD, ACT_NONE } from "../../shared/sim/weapon.ts";
import { SOAR, TICK_MS, agrees, flown, held, mounted, tap } from "../fixtures/griffin-ridden.ts";
import { test } from "../fixtures/needs-art.ts";
import { BAD_LINK, camp, creature, pilot, tame, until } from "../kit/kit.ts";

const soar = SOAR;

test("spent in the air it comes down, and does not go up until it has rested", () => {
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


test("over a poor link the client and the server agree through a whole flight", () => {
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


test("a wild griffin takes off by its own clip; a riderless tame follows and alights", () => {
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
  expect([ran >= soar.takeOff.lifts - 3, wild.up() > 0.8 * soar.takeOff.travel.up.at(-1)!, ents.stamina[wild.e]]).toEqual([true, true, had]);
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

test("ridden it does not growl, its wings are heard only as they beat, and only its beak as an attack", () => {
  const { h, ada, e, ents, p } = mounted();
  // What any creature is heard by (client/core/sound/creatures.ts), with the griffin's growl, wingbeat and strike.
  const names = ["growl", "flap", "attack"];
  const lib = new SoundLibrary({ sounds: names.map((name) => ({ id: `core:griffin/sound/${name}`, file: 1, at: 8, rate: 32000, range: 150, vary: 0, takes: [] })) }, null);
  /** Hears Ada's own view from beside the griffin: as it is, with her on its back, or `bare`, with nobody seated in it. */
  const listener = (bare: boolean) => {
    const voice = new CreatureSounds(h.reg, lib, new Resolver(lib.index), (kind) => h.world.anims[kind] ?? null), view = new RemoteSample(), heard: string[] = [];
    const hear = (): void => {
      ada.sampleRemote(view);
      if (bare) view.seat.fill(0, 0, view.count);
      voice.update(view, h.world.hf, ents.x[e]!, ents.y[e]! + 2, ents.z[e]! + 3, (sound) => void heard.push(names[sound]!), () => {});
    };
    return { hear, count: (name: string): number => heard.filter((n) => n === name).length };
  };
  const rider = listener(false), stranger = listener(true);
  const run = h.run.bind(h);
  h.run = (ms, each) => run(ms, (now) => {
    rider.hear();
    stranger.hear();
    each?.(now);
  });
  // Walked slowly for six seconds, a hunter with no rider growls at what is near it: at its full walk it calls as a runner.
  p.moveZ = 0.5;
  h.run(6000);
  p.moveZ = 0;
  expect([rider.count("growl"), stranger.count("growl") > 0]).toEqual([0, true]);
  // Its talons are not its beak's clack, and its beak is.
  tap(h, ada, BTN_SECONDARY);
  h.run(1500);
  expect(rider.count("attack")).toBe(0);
  tap(h, ada, BTN_PRIMARY);
  h.run(900);
  expect(rider.count("attack")).toBe(1);
  // Its take-off has its own sound: no wingbeat is heard through it. Flying on beating wings, each stroke is.
  p.buttons |= BTN_JUMP;
  h.run(soar.takeOff.ticks * TICK_MS);
  expect([ents.mode[e], rider.count("flap")]).toEqual([MODE_FLYER, 0]);
  p.moveZ = 1;
  h.run(3000);
  const beats = rider.count("flap");
  expect(beats).toBeGreaterThan(1);
  // Coasting on still wings it is heard by its glide's wind, and by no beat. Nor in the air is its rake its beak's clack.
  p.moveZ = 0;
  h.run(400);
  const still = rider.count("flap");
  h.run(1500);
  tap(h, ada, BTN_PRIMARY);
  h.run(600);
  expect([rider.count("flap") - still, rider.count("attack")]).toEqual([0, 1]);
  h.host.shutdown();
});

test("the mounted survivor can rake across the ground and climb out on both client and server", () => {
  const { h, ada, e, ents, p, up, speed, run } = mounted();
  const settled = ada.stats.corrections;
  p.buttons |= BTN_JUMP | BTN_SPRINT;
  p.moveZ = 1;
  p.pitch = .87;
  run(5500);
  p.pitch = -1.24;
  expect(until(h, () => ents.act[e] === ACT_HOLD && up() < 9 && ents.vy[e]! < -7, 4)).toBe(true);
  const attackSpeed = speed();
  const target = held(h, e, 0, -up(), 15, "stego");
  p.buttons |= BTN_PRIMARY;
  run(120);
  p.buttons &= ~(BTN_PRIMARY | BTN_SPRINT);
  let low = up(), power = 0;
  run(620, () => {
    low = Math.min(low, up());
    power = Math.max(power, ents.creaturePower[e]!);
    expect(ents.mode[e]).toBe(MODE_FLYER);
  });
  expect([power > 0, low > .15, low < 1.8, speed() > attackSpeed - 2]).toEqual([true, true, true, true]);
  expect(target.lost()).toBeGreaterThan(0);
  p.pitch = .63;
  p.moveZ = 0;
  run(1100);
  expect([up() > low + 4, speed() > 10, ada.driving, ada.own.mode, ada.own.vy > 0]).toEqual([true, true, e, MODE_FLYER, true]);
  // The client leads a moving mount by its predicted ticks. At rest their positions should coincide.
  p.pitch = 0;
  p.buttons |= BTN_BRAKE;
  run(2400);
  expect(agrees(h, ada, e)).toBe(true);
  expect(ada.stats.corrections - settled).toBe(0);
  h.host.shutdown();
});
