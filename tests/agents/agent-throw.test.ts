// The agent throws what it holds at a place, and crafts from a blueprint it carries.

import { expect, test } from "bun:test";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

test("throw lobs the hatchet in hand to a place ten metres off, where it lies as a bag", async () => {
  const p = play();
  const g = flatGround(p.h, 40, 60);
  await p.typed("enablecheats");
  await p.typed(`tp ${g.x + 20} ${g.z + 6}`);
  await p.typed("give hatchet");
  expect(await p.call("throw", {})).toEqual({ state: "refused", reason: "you hold nothing: use_item takes a thing in hand" });
  expect((await p.call("use_item", { item: "hatchet" })).state).toBe("done");
  const to = { x: g.x + 20, z: g.z + 16 };
  expect(await p.call("throw", to)).toMatchObject({ state: "done", thrown: "hatchet", at_m: 10 });
  p.run(4000);
  expect(p.h.host.items.inv(p.rec).total(p.id("hatchet"))).toBe(0);
  const bags = ((await p.call("observe", { radius: 32 })).box as unknown[][] | undefined) ?? [];
  const landed = bags.map((r) => Math.hypot((r[2] as number) - to.x, (r[3] as number) - to.z));
  expect(Math.min(...landed)).toBeLessThan(3.5);
});

test("craft with blueprint makes a spear from a blueprint carried, with no engram, and keeps the blueprint", async () => {
  const p = play();
  await p.typed("enablecheats");
  await p.typed("give spear 1 apprentice bp");
  expect(await p.call("craft", { recipe: "spear", blueprint: true })).toMatchObject({ state: "blocked", reason: "the ingredients are short: the blueprint's quality takes more than the recipe" });
  for (const [item, n] of [["flint", 10], ["wood", 30], ["fiber", 40]] as const) await p.typed(`give ${item} ${n}`);
  const made = await p.call("craft", { recipe: "spear", blueprint: true, wait_s: 20 });
  expect(made).toMatchObject({ state: "done", item: "spear", made: 1, from: "apprentice blueprint" });
  const inv = p.h.host.items.inv(p.rec);
  const spears = [...inv.item.keys()].filter((i) => inv.item[i] === p.id("spear"));
  expect(spears.map((i) => (inv.flags[i]! & FLAG_BLUEPRINT) !== 0).sort()).toEqual([false, true]);
  expect(await p.call("craft", { recipe: "bow", blueprint: true })).toEqual({ state: "refused", reason: "you carry no blueprint of bow" });
});
