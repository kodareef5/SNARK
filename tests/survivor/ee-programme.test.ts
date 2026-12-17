import { test, expect } from "bun:test";
import { camp, id } from "../kit/kit.ts";
import { PROJECTS } from "../../shared/autopilot/projects.ts";
import { nextBuilding, ordered } from "../../server/ee/programme.ts";
import { goals, observeGoals } from "../../server/ee/goals.ts";

test("A working foundry brings a landing deck forward and extra stops need traffic", () => {
  const spare = PROJECTS.filter(p => p.spare);
  expect(nextBuilding(spare, true, 0, true)?.key).toBe("keep");
  expect(nextBuilding(spare, false, 0, false)?.key).toBe("waystation-1");
  const third = spare.filter(p => p.key === "waystation-3");
  expect(nextBuilding(third, true, 0, false)).toBeUndefined();
  expect(nextBuilding(third, true, 3, false)?.key).toBe("waystation-3");
});

test("A missing site is not a completion and a confirmed workshop survives the next stock review", () => {
  const { h, me } = camp();
  try {
    const base = { key: "house", item: id("piece_foundation_metal"), away: 0 };
    const forge = { key: "upgrade", item: id("piece_forge_industrial"), away: 20, lacks: new Map([[id("chitin"), 100]]) };
    const field = { key: "camp", item: id("piece_bed"), away: 0 };
    const refresh = (wants: typeof base[], done?: Set<string>) => {
      h.world.tick += 900;
      observeGoals(h.world, h.host.records, me, wants, done);
    };
    refresh([forge, base, field]);
    expect(ordered(undefined, goals.list(me))[0]?.key).toBe("house");
    refresh([base, forge]);
    expect(goals.list(me).some(g => g.key === "camp" && g.completed)).toBeFalse();
    refresh([base], new Set(["upgrade"]));
    refresh([base]);
    expect(goals.list(me).find(g => g.key === "upgrade")?.verified).toBeTrue();
  } finally { h.host.shutdown(); }
});
