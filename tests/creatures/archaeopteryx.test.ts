import { expect, test } from "bun:test";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { MF_ROOTED } from "../../shared/sim/character.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { camp, creature, id, ride, tame, until } from "../kit/kit.ts";

test("a dive unseats an exposed rider once and leaves a recovery window", () => {
  const { h, ada, me, at } = camp();
  try {
    const { e } = tame(h, ada, "raptor", { saddled: true });
    ride(h, ada, e);
    h.run(500);
    const { rec } = creature(h, "archaeopteryx", { x: at.x + 8, z: at.z });
    const { ents } = h.world, body = h.ent(ada);
    const dive = h.reg.combat[rec.kind]!.primary!;
    const strike = (target: number) => h.host.combat.creatureContact(rec, target, dive, undefined,
      [ents.x[target]!, ents.y[target]! + 1, ents.z[target]!], ZONE_TORSO, 1);
    strike(e);
    expect(ents.seat[body]).toBe(0);
    expect(h.host.buffs.has(me, id("wing_stun"))).toBe(true);
    expect(ents.mflags[body]! & MF_ROOTED).toBeTruthy();
    h.run(2700);
    expect(h.host.buffs.has(me, id("wing_guard"))).toBe(true);
    strike(body);
    expect(h.host.buffs.has(me, id("wing_stun"))).toBe(false);
    expect(ents.mflags[body]! & MF_ROOTED).toBeFalsy();
  } finally { h.host.shutdown(); }
});

artTest("a lone wild bird spots a survivor, jumps and lands a talon hit", () => {
  const { h, ada, me, at } = camp();
  try {
    const { ents } = h.world;
    const bird = h.host.spawnCreature("core:archaeopteryx", at.x, at.z - 8, 1, "wild");
    expect(bird).toBeGreaterThanOrEqual(0);
    expect(until(h, () => ents.y[bird]! > at.y + .6, 7)).toBe(true);
    expect(until(h, () => h.host.buffs.has(me, id("wing_stun")), 1)).toBe(true);
    expect(ents.mflags[h.ent(ada)]! & MF_ROOTED).toBeTruthy();
  } finally { h.host.shutdown(); }
});
