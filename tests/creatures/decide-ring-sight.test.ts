// What the ring's mid pass sees (server/decide/nav-ring.ts): a slow body looks at least MID_SPANS spans along a heading.
import { expect, test } from "bun:test";
import type { Nav } from "../../server/decide/nav.ts";
import { scoreTable } from "../../shared/decide/forward.ts";
import type { Profile } from "../../shared/decide/profile.ts";
import { RING_MID } from "../../shared/decide/profiles.ts";
import { RULES } from "../../shared/decide/rules.ts";
import type { Table } from "../../shared/decide/table.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../../tools/decide/world.ts";

const ask = (p: Profile, t: Table): number => (scoreTable(RULES.find((m) => m.profile === p.name)!, p, t), 1);

test("a dodo's mid pass sees a wall three metres ahead that its pace alone misses", () => {
  const w = lab(flatMap(4));
  try {
    const reg = w.world.reg, wall = reg.index.get("core:wall_stone")!;
    // A wall across +Z, its face 3 m ahead of the dodo, which walks under 2 m in the mid pass's three seconds.
    for (const x of [124.5, 127.5, 130.5]) w.world.structs.add(wall, x, w.world.hf.heightAt(x, 131.1) + 1.5, 131.1, 0, 0, 10000);
    const e = w.host.spawnCreature("core:dodo", 127.5, 128, 1);
    w.world.ents.yaw[e] = 0;
    w.tick();
    const nav = w.host.creatures.mind.ladder as Nav, tick = w.world.tick;
    nav.enter(e, tick, 2);
    nav.ringPoint.answer(e, tick, 2, ask);
    const mid = nav.ringPoint.tables.find((t) => t.profile === RING_MID)!.table;
    const ahead = mid.rows[0 * mid.width + RING_MID.c.run]!, behind = mid.rows[6 * mid.width + RING_MID.c.run]!;
    expect(ahead).toBeLessThan(0.9);
    expect(behind).toBe(1);
  } finally {
    w.host.shutdown();
  }
});
