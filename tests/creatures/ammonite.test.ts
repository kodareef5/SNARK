import { expect, test } from "bun:test";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

test("even a killing blow marks the attacker and draws nearby wild defenders", () => {
  const h = new Harness({}, 1, 60, { dev: true, map: writeMap(flatMap(4, { seaLevel: 12 })) });
  try {
    const ada = h.join("ada"); h.run(600);
    const { ents } = h.world, { combat, records, creatures } = h.host;
    const me = h.ent(ada), rider = records.byPid.get(ents.pid[me]!)!;
    ents.setPosition(me, 120, 10, 120);
    const shell = h.host.spawnCreature("core:ammonite", 120, 124, 1, "wild", 9);
    const guard = h.host.spawnCreature("core:carbonemys", 128, 122, 1, "wild");
    const far = h.host.spawnCreature("core:carbonemys", 165, 120, 1, "wild");
    const friend = h.host.spawnCreature("core:carbonemys", 128, 112, 1, "wild");
    expect(Math.min(shell, guard, far, friend)).toBeGreaterThanOrEqual(0);
    h.host.taming.give(records.byPid.get(ents.pid[friend]!)!, rider, 0, "forced");
    const mark = h.reg.index.get("core:pheromones")!;
    const bite = h.reg.combat[h.reg.index.get("core:baryonyx")!]!.primary!;
    combat.creatureContact(rider, shell, bite, undefined, [120, 9, 124], ZONE_TORSO, 1, false, 500);
    expect(combat.last.killed).toBe(true);
    expect(rider.buffs.find(b => b.buff === mark)?.until).toBe(h.world.tick + 60 * TICK_RATE);
    h.run(1200);
    expect(creatures.mind.targetOf(guard)).toBe(me);
    expect(creatures.mind.targetOf(far)).toBe(-1);
    expect(creatures.mind.targetOf(friend)).not.toBe(me);
    h.host.buffs.take(rider, mark);
    creatures.mind.stay(guard, h.world.tick + 90);
    h.run(1200);
    expect(creatures.mind.targetOf(guard)).toBe(-1);
  } finally { h.host.shutdown(); }
});

test("the wild shell drops bile and the rifle dart carries the same scent", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  try {
    const id = (s: string) => h.reg.index.get("core:" + s)!;
    const shell = h.reg.defs[id("ammonite")]!, dart = id("dart_pheromone");
    expect(shell.type === "species" && shell.wildOnly).toBe(true);
    expect(shell.type === "species" && shell.drops?.some(d => d.item === "core:ammonite_bile")).toBe(true);
    expect(h.reg.ammoBuff[dart]).toBe(id("pheromones"));
    const gun = h.reg.defs[id("rifle")]!;
    expect(gun.type === "item" && gun.weapon?.ammo).toContain("core:dart_pheromone");
  } finally { h.host.shutdown(); }
});
