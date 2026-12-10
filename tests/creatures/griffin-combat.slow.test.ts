// The stoop's blows (griffin-combat.test.ts has the griffin's other attacks): a swoop that strikes harder the faster
// it came, and a stoop that meets the ground, which slams all round it. Each needs a climb and a dive of many seconds.
// And the pounce on a standing animal from every side and each distance a wild griffin pounces from.

import { expect } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { BTN_BRAKE, BTN_JUMP, BTN_PRIMARY, BTN_SPRINT, MODE_WALK, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { ACT_COOL, ACT_HOLD } from "../../shared/sim/weapon.ts";
import { BTN_POUNCE } from "../../shared/sim/soar.ts";
import { POUNCE_LONG } from "../../server/creatures.ts";
import { COMBAT, SOAR, TICK_MS, held, mounted, tap } from "../fixtures/griffin-ridden.ts";
import { test } from "../fixtures/needs-art.ts";
import { creature, pos, until } from "../kit/kit.ts";

test("a stoop's swoop strikes harder the faster it came, and a rake at rest least", () => {
  const { h, ada, e, ents, p, up, speed } = mounted();
  // South and up, round to the north still climbing, then down in a stoop and level again.
  p.yaw = Math.PI;
  p.buttons |= BTN_JUMP | BTN_SPRINT;
  p.moveZ = 1;
  p.pitch = 1.2;
  h.run(13000);
  p.yaw = 0;
  h.run(3500);
  p.pitch = -1;
  h.run(2200);
  expect([ents.act[e], speed() > SOAR.stoop.top - 2]).toEqual([ACT_HOLD, true]);
  p.pitch = 0;
  h.run(1500);
  expect([Math.abs(ents.vy[e]!) < 1, up() > 4]).toEqual([true, true]);
  /** Puts a body where its feet will pass, strikes, and says whether it was a swoop, the speed it struck at and the health that body lost. */
  const strike = (way = 1): number[] => {
    // A stego, which outlasts the blow, so what it lost is the blow's damage.
    const v = speed(), prey = held(h, e, 0, -1.5, way * (2 + (v * (v > 1 ? 11 : 0)) / TICK_RATE), "stego");
    ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
    tap(h, ada, BTN_PRIMARY);
    const side = ents.creatureSide[e]!;
    h.run(1500);
    prey.gone();
    return [side, v, Math.round(prey.lost())];
  };
  const fast = strike();
  // Braked a moment it has less speed, still past its sprint: the same blow does less.
  p.buttons |= BTN_BRAKE;
  h.run(100);
  p.buttons &= ~BTN_BRAKE;
  const slower = strike();
  expect([fast[0], slower[0], fast[1]! > slower[1]! + 4, fast[2]! > slower[2]! && slower[2]! > 0]).toEqual([1, 1, true, true]);
  // Stopped and turned back south, it rakes: no swoop, and the least of the three.
  p.yaw = Math.PI;
  p.moveZ = 0;
  p.buttons &= ~BTN_SPRINT;
  p.buttons |= BTN_BRAKE;
  h.run(2500);
  p.buttons &= ~BTN_BRAKE;
  const still = strike(-1);
  expect([still[0], still[1], still[2]! > 0 && still[2]! < slower[2]!]).toEqual([0, 0, true]);
  h.host.shutdown();
});

test("a stoop that meets the ground steep and fast slams all round where it lands", () => {
  const { h, rec, e, ents, p, up } = mounted();
  p.buttons |= BTN_JUMP | BTN_SPRINT;
  p.moveZ = 1;
  p.pitch = 1.3;
  h.run(7000);
  // Straight down.
  p.pitch = -1.45;
  const health = h.host.survival.value(rec, V_HEALTH);
  let near: ReturnType<typeof held> | null = null;
  const down = (): boolean => {
    // A body is put beside where it will land, as it comes.
    if (!near && ents.act[e] === ACT_HOLD && up() < 25) near = held(h, e, 0.6 * SOAR.slam.radius, -up(), ents.vz[e]! * (up() / Math.max(1, -ents.vy[e]!)));
    return ents.mode[e] === MODE_WALK;
  };
  expect(until(h, down, 12)).toBe(true);
  expect([ents.act[e], ents.creaturePower[e]! > 0, up() < 0.01]).toEqual([ACT_COOL, true, true]);
  h.run(500);
  expect([near!.lost() > 0, h.host.survival.value(rec, V_HEALTH) >= health - 0.5]).toEqual([true, true]);
  h.host.shutdown();
});

test("a pounce strikes the standing animal that stops it, whichever way it faces", () => {
  const { h, ada, e, ents } = mounted();
  const from = pos(h, e), missed: string[] = [], q = COMBAT.pounce!, long = POUNCE_LONG * q.attack.radius;
  // A parasaur stands on two legs or four, and a stego's body is long: each from every side, at two moments of its idle.
  for (const [species, wait] of [["parasaur", 300], ["parasaur", 1900], ["stego", 300], ["stego", 1900]] as const) {
    for (const yaw of [0, 16384, 32768, 49152]) {
      // From its leap away to as far past that as a wild one tries it from.
      for (const ahead of [0, 0.25, 0.65, 1].map((share) => +(q.forward + share * long).toFixed(2))) {
        // Back where it began, rested, the last pounce forgotten.
        ents.setPosition(e, from.x, from.y, from.z);
        h.world.history.discontinuity(e);
        ents.creatureCooldown[e] = 0;
        ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
        h.run(400);
        const it = creature(h, species, { x: from.x, z: from.z + ahead });
        ents.yaw[it.e] = yaw;
        const full = h.host.survival.value(it.rec, V_HEALTH);
        h.run(wait);
        tap(h, ada, BTN_POUNCE);
        h.run(COMBAT.pounce!.ticks * TICK_MS + 300);
        if (!it.rec.dead && h.host.survival.value(it.rec, V_HEALTH) >= full) missed.push(`a ${species} ${ahead} m off, facing ${yaw}, after ${wait} ms`);
        if (!it.rec.dead) h.host.creatures.remove(it.e);
        h.run(200);
      }
    }
  }
  expect(missed).toEqual([]);
  h.host.shutdown();
});
