// The griffin's attacks (planning/workstreams/griffin.md, "Flight and combat"): its beak at three heights by the look,
// its fore talons left and right in turn, its pounce, and its rake in the air. Each blow is the server's sweep of the
// rig's own socket through the clip the pose plays (server/creature-combat.ts). The stoop's blows are in
// griffin-combat.slow.test.ts.

import { expect } from "bun:test";
import { kit } from "../../content/creatures/griffin.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_JUMP, BTN_PRIMARY, BTN_SECONDARY, MODE_FLYER, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { BEAK_HIGH, BEAK_LOW, BEAK_MID, BTN_POUNCE } from "../../shared/sim/soar.ts";
import { soarBlow } from "../../shared/sim/soar-late.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { ACT_DRAW, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { COMBAT, GRIFFIN_DEF, SOAR, TICK_MS, held, mounted, tap } from "../fixtures/griffin-ridden.ts";
import { posed, socketAt } from "../fixtures/griffin.ts";
import { test } from "../fixtures/needs-art.ts";
import { creature, pos, until } from "../kit/kit.ts";

/** One griffin for the file's fights, made when the first is fought: every file pays for its own start. */
let shared: ReturnType<typeof mounted> | null = null;
const world = (): ReturnType<typeof mounted> => (shared ??= mounted());

test("its attacks are ARK's peck and claw, at the ticks its clips strike", () => {
  const beak = COMBAT.primary!, talons = COMBAT.secondary!, rake = SOAR.rake;
  // 27 a peck for 5 stamina, every 23 ticks: ARK's 0.75 s. In the air the claw is the same, and from a stoop 188 for 30.
  expect([beak.damage, beak.stamina, beak.ticks, beak.lands, GRIFFIN_DEF.fists, rake.damage, rake.stamina, SOAR.swoop.damage, SOAR.swoop.stamina, SOAR.slam.damage]).toEqual([27, 5, 23, 11, 27, 27, 5, 188, 30, 115]);
  // The talons are slower and wider than the beak, and the pounce costs most and waits longest.
  expect([talons.ticks > beak.ticks, talons.radius > beak.radius, talons.damage > beak.damage, COMBAT.pounce!.stamina > talons.stamina, COMBAT.pounce!.cooldown >= 3 * TICK_RATE]).toEqual([true, true, true, true, true]);
  // A swoop's damage grows with the speed it carried, from the rake's to ARK's diving swipe at the stoop's top.
  const at = (power: number): number => Math.round(soarBlow(COMBAT, ACT_SWING, true, 1, power)!.power * rake.damage);
  expect([at(1), at(128) > at(1) && at(128) < at(255), at(255), soarBlow(COMBAT, ACT_SWING, true, 0, 0)!.power]).toEqual([27, true, 188, 1]);
});

test("the beak strikes high, middle or low by the rider's look, at that height only", () => {
  const { h, ada, e, ents, p, ears } = world();
  // Three dodos, each where one clip brings the beak's tip as its blow lands. The blows are 0.63 m through and their
  // tips 0.85 m apart in height, so the middle dodo is a little past its tip and the high one a little short of its own.
  const beak = COMBAT.primary!, rate = beak.heights!.rate!;
  const tip = (clip: string, speed: number): [number, number, number] => (posed(clip, beak.lands * speed), socketAt(beak.socket));
  const low = tip(beak.heights!.low, rate), mid = tip(beak.clip, 1), high = tip(beak.heights!.high, rate);
  const bodies = [held(h, e, 0, 0, low[2]), held(h, e, 0, mid[1] - 0.12, mid[2] + 0.3), held(h, e, 0, high[1] - 0.27, high[2] - 0.19)];
  /** A strike with the look at `pitch`: its height, whether its blow landed on its ticks, whom it struck, and its stamina. */
  const strike = (pitch: number): (number | number[])[] => {
    const before = bodies.map((b) => b.lost());
    p.pitch = pitch;
    h.run(100);
    const spent = tap(h, ada, BTN_PRIMARY), height = ents.creatureMode[e]!;
    let landed = -1;
    h.run(beak.ticks * TICK_MS, () => {
      if (landed < 0 && bodies.some((b, k) => b.lost() > before[k]!)) landed = ents.actTicks[e]!;
    });
    return [height, landed >= beak.lands && landed <= beak.through + 1 ? 1 : 0, bodies.map((b, k) => (b.lost() > before[k]! ? 1 : 0)), spent];
  };
  // Looking up, level and down.
  expect([strike(0.3), strike(0), strike(-0.6)]).toEqual([[BEAK_HIGH, 1, [0, 0, 1], beak.stamina], [BEAK_MID, 1, [0, 1, 0], beak.stamina], [BEAK_LOW, 1, [1, 0, 0], beak.stamina]]);
  // The beak is heard as any creature's attack is: it asks for none of a flyer's own sounds.
  expect(ears.wild.heard).toEqual([]);
  p.pitch = 0;
  for (const b of bodies) b.gone();
});

test("the talons swipe right and left in turn, each foot at what is on its side", () => {
  const { h, ada, e, ents, ears } = world();
  // A dodo before each fore foot: 1.06 m aside and 2.3 m ahead on the kit.
  const left = held(h, e, kit(1.06), 0, kit(2.3)), right = held(h, e, -kit(1.06), 0, kit(2.3)), before = ears.rider.count("swipe");
  const swipe = (): number[] => {
    const before = [left.lost(), right.lost()];
    tap(h, ada, BTN_SECONDARY);
    const act = ents.act[e]!, side = ents.creatureSide[e]!;
    h.run(COMBAT.secondary!.ticks * TICK_MS);
    return [act, side, left.lost() > before[0]! ? 1 : 0, right.lost() > before[1]! ? 1 : 0];
  };
  const first = ents.creatureSide[e]! ^ 1;
  // One foot, then the other, then the first again, where nothing is left standing.
  const swipes = [swipe(), swipe(), swipe().slice(0, 2)];
  expect(swipes).toEqual([[ACT_RELOAD, first, first ^ 1, first], [ACT_RELOAD, first ^ 1, first, first ^ 1], [ACT_RELOAD, first]]);
  expect(ents.act[e]).toBe(ACT_NONE);
  // Each sweep is heard as the foot goes across.
  const swept = COMBAT.secondary!.lands;
  expect([ears.wild.heard, ears.rider.count("swipe") - before]).toEqual([[["swipe", swept], ["swipe", swept], ["swipe", swept]], 3]);
  left.gone();
  right.gone();
});

test("the pounce leaps alike on server and client, strikes there, and then waits", () => {
  const { h, ada, e, ents, ears } = world();
  const q = COMBAT.pounce!, from = pos(h, e), settled = ada.stats.corrections, heard = ears.wild.heard.length;
  // What stands a leap and a foot's reach ahead.
  const prey = held(h, e, 0, 0, q.forward + q.attack.radius);
  const spent = tap(h, ada, BTN_POUNCE);
  expect([ents.act[e], ada.own.act, spent]).toEqual([ACT_DRAW, ACT_DRAW, q.stamina]);
  let top = 0, airborne = 0;
  h.run(q.ticks * TICK_MS + 200, () => {
    top = Math.max(top, ents.y[e]! - from.y);
    if (ents.act[e] === ACT_DRAW && (ents.flags[e]! & F_GROUNDED) === 0) airborne++;
  });
  // The arc: 6 m forward and 0.66 m up at its top, straight along its facing.
  const to = pos(h, e);
  expect([ents.act[e], Math.abs(to.z - from.z - q.forward) < 0.6, Math.abs(top - q.up) < 0.08, airborne > 20, Math.abs(to.x - from.x) < 0.05]).toEqual([ACT_NONE, true, true, true, true]);
  expect([Math.hypot(ada.own.x - ents.x[e]!, ada.own.z - ents.z[e]!) < 0.05, ada.stats.corrections - settled, prey.lost() > 0]).toEqual([true, 0, true]);
  // Its cry as it springs, a tick after its feet leave, and its fore feet striking as it touches down.
  expect([ears.wild.heard.slice(heard), ears.rider.count("pounce"), ears.rider.count("pounce/land")]).toEqual([[["pounce", q.leaves + 1], ["pounce/land", q.touch]], 1, 1]);
  // Pressed again at once it does nothing: 5 s must pass.
  tap(h, ada, BTN_POUNCE);
  expect([ents.act[e], ents.creatureCooldown[e]! > 0]).toEqual([ACT_NONE, true]);
  const ready = (): boolean => ents.creatureCooldown[e] === 0;
  expect(until(h, ready, 6)).toBe(true);
  prey.gone();
});

test("the pounce strikes a standing animal that stops the leap short of it", () => {
  const { h, ada, e, ents } = world();
  // A parasaur broadside to the leap, a little past it: its body stops the griffin before its feet come down.
  const at = pos(h, e), it = creature(h, "parasaur", { x: at.x, z: at.z + COMBAT.pounce!.forward + 1.1 });
  ents.yaw[it.e] = 49152;
  const full = h.host.survival.value(it.rec, V_HEALTH);
  ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
  h.run(300);
  tap(h, ada, BTN_POUNCE);
  h.run(COMBAT.pounce!.ticks * TICK_MS + 300);
  expect([pos(h, e).z - at.z < COMBAT.pounce!.forward - 0.4, it.rec.dead || h.host.survival.value(it.rec, V_HEALTH) < full]).toEqual([true, true]);
  if (!it.rec.dead) h.host.creatures.remove(it.e);
});

test("in the air its rake strikes what is below and ahead, not what is at its back", () => {
  const { h, ada, e, ents, p, up, ears } = world();
  const heard = ears.wild.heard.length;
  p.buttons |= BTN_JUMP;
  h.run(SOAR.takeOff.ticks * TICK_MS + 1200);
  expect([ents.mode[e], up() > 0.8 * SOAR.takeOff.travel.up.at(-1)!]).toEqual([MODE_FLYER, true]);
  // Its feet hang at its origin: a body under its chest to each side, and one beside its back. On the kit they are
  // 0.625 m aside, 0.25 m down and 1.625 m ahead, and 3 m up and 2.375 m ahead.
  const below = held(h, e, kit(0.625), -kit(0.25), kit(1.625)), other = held(h, e, -kit(0.625), -kit(0.25), kit(1.625)), level = held(h, e, 0, kit(3), kit(2.375));
  tap(h, ada, BTN_PRIMARY);
  expect([ents.act[e], ents.creatureSide[e]]).toEqual([ACT_SWING, 0]);
  h.run(SOAR.rake.ticks * TICK_MS);
  expect([below.lost() > 0, other.lost() > 0, level.lost(), ents.act[e], ents.mode[e]]).toEqual([true, true, 0, ACT_NONE, MODE_FLYER]);
  // The rake is heard as its feet come through.
  expect(ears.wild.heard.slice(heard)).toEqual([["take_off", 0], ["swipe", SOAR.rake.lands]]);
  h.host.shutdown();
  shared = null;
});
