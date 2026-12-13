import { expect, test } from "bun:test";
import { V_FOOD } from "../../shared/sim/vitals.ts";
import { survivor } from "./grunt-survivor.ts";

test("A hungry grunt cooks the raw meat on hand before returning to work", async () => {
  const t = await survivor(["give meat 4", "give wood 4", "give hatchet 1", "give pick 1"], true);
  const kind = t.id("campfire");
  const ref = t.h.world.structs.add(kind, t.s.own.x + 2, t.s.own.y + t.h.reg.halfY[kind]!, t.s.own.z, 0, t.s.tribe.team, 1000);
  t.h.host.fixtures.ensure(ref);
  t.h.host.survival.add(t.rec, V_FOOD, -65);
  t.run(600);
  const done = await t.until(() => t.rt.tasks.some(job => job.skill === "eat" && job.status === "done"), 120_000);
  expect(done).toBe(true);
  expect(t.rt.belief.vital("food")).toBeGreaterThan(0.79);
  expect(t.steps()).toEqual(expect.arrayContaining(["stash", "light", "loot"]));
});

test("A hungry worker finds a wild dodo when there is no food or bush", async () => {
  const t = await survivor(["setting HarvestAmountMultiplier 10", "give wood 5", "give hatchet 1", "give pick 1", "give bow 1", "give arrow_stone 20"], true);
  const kind = t.id("campfire"), { x, y, z } = t.s.own;
  const ref = t.h.world.structs.add(kind, x + 2, y + t.h.reg.halfY[kind]!, z, 0, t.s.tribe.team, 1000);
  t.h.host.fixtures.ensure(ref);
  const dodo = t.h.host.spawnCreature("core:dodo", x + 2, z + 10, 1);
  t.h.host.survival.add(t.rec, V_FOOD, -70);
  const fed = await t.until(() => t.rt.tasks.some(job => job.skill === "eat" && job.status === "done"), 160_000);
  expect(fed).toBe(true);
  expect(t.rt.tasks.find(j => j.skill === "hunt")?.args.target).toBe(`e${dodo}`);
  expect(t.steps()).toEqual(expect.arrayContaining(["hunt", "stash", "light", "loot"]));
});

test("Grunt grows one storage foundation into wood, stone and metal homes", async () => {
  const t = await survivor([
    "setting PlayerCharacterFoodDrainMultiplier 0", "setting PlayerCharacterWaterDrainMultiplier 0",
    "addxp 200000", "setstat weight 255", "give hatchet 1", "give pick 1", "give piece_foundation_thatch 1", "give piece_storage_box 1",
    "give piece_campfire 1", ...["foundation", "ceiling", "wall", "door"].map(s => `give piece_${s}_wood 14`)], true);
  const sites = t.rt.worker!.sites;
  const complete = await t.until(() => !!sites.home_3x3?.pieces && sites.home_3x3.built === sites.home_3x3.pieces, 95_000);
  expect(complete).toBe(true);
  expect(sites.home_3x3!.base).toBe(sites.first_store!.base);
  for (const [tier, what] of [["stone", "home_5x5"], ["metal", "home_6x6"]] as const) {
    for (const [form, amount] of Object.entries({ foundation: 36, ceiling: 72, wall: 92, door: 12, stairs: 1 })) {
      t.h.host.items.mint(t.rec, t.id(`piece_${form}_${tier}`), amount);
    }
    const goal = t.set({ kind: "built", what, tier });
    const done = await t.until(() => !!goal.stuck || !!sites[what]?.pieces && sites[what]!.built === sites[what]!.pieces, 950_000) && !goal.stuck;
    expect({ done, tier, why: goal.stuck?.why, pieces: sites[what]?.built }).toMatchObject({ done: true });
    expect(sites[what]!.base).toBe(sites.first_store!.base);
  }
});
