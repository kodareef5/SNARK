// A swim's own dangers: a body sent across water longer than its stamina would last. A creature swimming at the top
// keeps its head out (Creatures.under) and spends no stamina, sprint held or not, so a swim the priced search sends it
// on is one it can finish, however long.
import { expect, test } from "bun:test";
import { GOAL_RUN } from "../../server/behavior.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
import { V_HEALTH, V_OXYGEN } from "../../shared/sim/vitals.ts";
import { decideBy, pondMap } from "../fixtures/decide-scenes.ts";
import { lab } from "../../tools/decide/world.ts";

test("a raptor running across 150 m of deep water swims on unspent and arrives unhurt", () => {
  // The pond runs the whole width of the map: there is no dry way.
  const w = lab(pondMap(4, 0, 50, 256, 200, 3));
  try {
    decideBy(w, "nav.snag=rule,nav.ring=rule");
    const mind = w.host.creatures.mind, ents = w.world.ents, e = w.host.spawnCreature("core:raptor", 128, 40, 1);
    mind.stay(e, w.world.tick + 300 * TICK_RATE);
    mind.goTo(e, 128, 215, GOAL_RUN);
    const rec = () => w.host.records.byPid.get(ents.pid[e]!)!.vitals!;
    let swum = 0, spent = 0, arrived = -1, at = ents.stamina[e]!;
    for (let t = 0; t < 150 * TICK_RATE && arrived < 0; t++) {
      w.tick();
      if (ents.mode[e] === MODE_SWIM) swum++;
      if (ents.mode[e] === MODE_SWIM && ents.stamina[e]! < at) spent++;
      at = ents.stamina[e]!;
      if (mind.arrived(e, 1.5)) arrived = t;
    }
    expect(swum).toBeGreaterThan(60 * TICK_RATE);
    // The tick it goes in it may still be running on the bank.
    expect(spent).toBeLessThan(TICK_RATE);
    expect(arrived).toBeGreaterThan(0);
    const v = rec();
    expect(v.at(V_HEALTH, w.world.tick)).toBe(v.max[V_HEALTH]!);
    expect(v.at(V_OXYGEN, w.world.tick)).toBe(v.max[V_OXYGEN]!);
  } finally {
    w.host.shutdown();
  }
});
