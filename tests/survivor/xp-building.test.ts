import { expect, test } from "bun:test";
import { join } from "node:path";
import { CORE_CONTENT } from "../../content/core.ts";
import { XP_HARVEST } from "../../server/progression.ts";
import { loadConfigFolder } from "../../server/settings/config.ts";
import { Rules } from "../../server/settings/rules.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { camp, id } from "../kit/kit.ts";

test("only the twelve basic shelter crafts use the early building rate", () => {
  const pieces = ["foundation", "wall", "ceiling", "door"];
  const awards: Record<string, number> = {};
  for (const [tier, xp] of Object.entries({ thatch: [6, 3.2, 4, 1.72], wood: [37.2, 7.6, 22, 6], stone: [54, 21.6, 32, 9.2] })) {
    for (const [i, name] of pieces.entries()) awards[`core:piece_${name}_${tier}`] = xp[i]!;
  }
  const actual: Record<string, number> = {};
  for (const d of CORE_CONTENT) if (d.type === "item" && d.craft?.earlyBuilding) actual[d.id] = d.craft.xp;
  expect(actual).toEqual(awards);
  expect(new Rules().num("EarlyBuildingXPMultiplier")).toBe(1);
  const preset = (name: string) => loadConfigFolder(join(import.meta.dir, "../../config", name)).rules.num("EarlyBuildingXPMultiplier");
  expect([preset("official"), preset("boosted-10x"), preset("boosted-50x")]).toEqual([1, 1, .25]);
});

test("basic shelter crafting stacks with global and crafting XP without changing other awards", () => {
  const { h, me } = camp({
    level: 11, items: { wood: 105, thatch: 40, fiber: 25 },
    rules: { XPMultiplier: 50, CraftXPMultiplier: 2, EarlyBuildingXPMultiplier: .25 },
  });
  const { progression: p } = h.host;
  const craft = (name: string) => {
    const item = id("piece_" + name);
    expect(p.learn(me, p.recipeEngrams[item]!)).toBe(RESULT_OK);
    const before = me.xp;
    expect(p.craft(me, item, 1)).toBe(RESULT_OK);
    h.run(5100);
    expect(h.host.items.inv(me).total(item)).toBe(1);
    return me.xp - before;
  };
  expect(craft("foundation_wood")).toBeCloseTo(37.2 * 50 * 2 * .25);
  expect(craft("storage_box")).toBeCloseTo(1 * 50 * 2);
  expect(p.addXp(me, 1, XP_HARVEST)).toBe(50);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});
