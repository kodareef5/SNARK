// grunt/goals.ts: wants resolve into steps from the bag, memory and what is in view. No model.
// These tests run the steps by hand. In play the worker runs them.

import { expect, test } from "bun:test";
import { learn, resolve, type View, type Want, weighs } from "../../grunt/goals.ts";
import { sideWork } from "../../grunt/judge.ts";
import type { Scene } from "../../tools/grunt/scenes.ts";
import { gruntOn } from "../fixtures/grunt.ts";

type Grunt = Awaited<ReturnType<typeof gruntOn>>;
const view = (h: Grunt, barred: string[] = []): View => ({ b: h.rt.belief, mem: h.memory, now: h.world.t, home: h.memory.home(), reserved: {}, held: {}, sites: {}, barred: (sig) => barred.includes(sig) });

/** Runs a want step by step, like the worker does. Returns the skills run, until met or stuck. */
function work(h: Grunt, want: Want, most = 20): string[] {
  const steps: string[] = [];
  for (let i = 0; i < most; i++) {
    const r = resolve(want, view(h));
    if (r.met) break;
    for (const side of r.side) h.does(side.skill, side.args), steps.push(side.skill);
    if (r.body) learn(r.body.for!, r.body.skill, h.does(r.body.skill, r.body.args).result), steps.push(r.body.args.check ? "check" : r.body.skill);
    else if (r.wait) h.run(r.wait.until - h.world.t + 100);
    else if (!r.side.length) return [...steps, `stuck: ${r.stuck}`];
    h.run(1200);
  }
  return steps;
}

/** Opens every box and station, so the planner knows what they hold. Otherwise it checks them first. */
const openBoxes = (h: Grunt) => {
  for (const t of h.world.things.values()) if (t.kind === "container" || t.type === "forge") h.does("peek", { target: t.id });
};

const camp: Scene = {
  me: { x: 0, z: 0, items: { stone_pick: 1, stone_hatchet: 1 }, hold: "stone_pick" },
  things: [{ type: "forge", x: 4, z: 0 }, { type: "storage_box", x: -4, z: 0 }, { type: "rock", name: "metal_rock", x: 0, z: -20 }, { type: "tree", x: 10, z: -10 }],
};

test("have ingot resolves to: harvest ore, load the forge, light it, wait, loot", async () => {
  const h = await gruntOn(camp);
  h.run(1500);
  openBoxes(h);
  const first = resolve({ kind: "have", items: { ingot: 2 } }, view(h));
  expect(first.path).toEqual(["have 2 ingot", "have 4 ore, 3 wood", "have 4 ore"]);
  expect(first.body).toMatchObject({ skill: "harvest", args: { kind: "rock", node: "metal_rock", until: { ore: 4 } } });
  expect(first.bill).toMatchObject({ ingot: 2, ore: 4 });
  const steps = work(h, { kind: "have", items: { ingot: 2 } });
  expect(h.world.count("ingot")).toBe(2);
  // The forge stays open while the survivor waits next to it, so no peek is needed.
  expect(steps).toEqual(["harvest", "harvest", "stash", "light", "loot"]);
});

test("dropped ore is looted before harvesting more", async () => {
  const h = await gruntOn({ ...camp, me: { x: 0, z: 0, items: { stone_pick: 1, ore: 80 } } });
  h.run(1500);
  h.does("walk_to", { x: 30, z: 30 });
  const ore = h.rt.belief.inventory!.slots.find((s) => s.item === "ore")!;
  h.rt.body.act([{ control: "items", op: "drop", slot: ore.slot, count: 80 }], "set down");
  h.run(1500);
  h.memory.dropped(30, 30, { ore: 80 });
  h.does("walk_to", { x: 0, z: 0 });
  const want: Want = { kind: "have", items: { ore: 10 } };
  expect(resolve(want, view(h)).body).toMatchObject({ skill: "loot", why: "take ore from my dropped bag", fact: { kind: "drop", x: 30, z: 30 } });
  expect(work(h, want)).toEqual(["loot"]);
  expect(h.world.count("ore")).toBeGreaterThanOrEqual(10);
});

test("with no known ore source the next step explores the nearest unsearched cell", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_pick: 1 } }, things: [{ type: "storage_box", x: 2, z: 0 }] });
  h.run(1500);
  openBoxes(h);
  const want: Want = { kind: "have", items: { ore: 10 } };
  const r = resolve(want, view(h));
  expect(r.path).toEqual(["have 10 ore", "find ore"]);
  expect(r.body).toMatchObject({ skill: "explore", risky: true });
  // A searched cell is not searched again.
  const { x, z } = r.body!.args as { x: number; z: number };
  h.memory.searched("*", x, z);
  expect(resolve(want, view(h)).body!.args).not.toEqual({ x, z });
});

test("a banned step falls through to the next option", async () => {
  const h = await gruntOn({ ...camp, things: [...camp.things!, { type: "chest", x: -6, z: 2, items: { ore: 40 } }] });
  h.run(1500);
  openBoxes(h);
  const want: Want = { kind: "have", items: { ore: 10 } };
  const loot = resolve(want, view(h)).body!;
  expect(loot.skill).toBe("loot");
  expect(resolve(want, view(h, [loot.sig])).body).toMatchObject({ skill: "harvest", args: { node: "metal_rock" } });
});

test("stock is met only by the count in an opened box", async () => {
  const h = await gruntOn(camp);
  h.run(1500);
  const want: Want = { kind: "stock", items: { ore: 8 } };
  expect(resolve(want, view(h)).body).toMatchObject({ skill: "peek" });
  const steps = work(h, want);
  expect(steps).toEqual(["peek", "harvest", "stash"]);
  expect(h.memory.stock("ore")).toBeGreaterThanOrEqual(8);
  expect(resolve(want, view(h)).met).toBe(true);
  // stock gathers new ore. It never takes ore out of the box to put it back.
  const more = resolve({ kind: "stock", items: { ore: 30 } }, view(h));
  expect(more.body!.skill).toBe("harvest");
});

test("a level-locked recipe is stuck and names the level", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { wood: 50 } } });
  h.run(500);
  h.rt.belief.inventory!.craftable.push({ item: "saddle", needs: { hide: 10 }, can: 0, seconds: 5, at: null, level: 30 });
  expect(resolve({ kind: "have", items: { saddle: 1 } }, view(h))).toMatchObject({ met: false, stuck: "saddle unlocks at level 30" });
});

test("cleared harvests every node in the radius, then is met", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "tree", x: 4, z: -4 }, { type: "bush", x: -3, z: 5 }, { type: "tree", x: 60, z: 0 }] });
  h.run(1500);
  const want: Want = { kind: "cleared", x: 0, z: 0, radius: 15 };
  expect(work(h, want)).toEqual(["harvest", "harvest"]);
  expect(resolve(want, view(h)).met).toBe(true);
  expect([...h.world.things.values()].filter((t) => t.kind === "resource")).toHaveLength(1);
});

test("built forge runs the build check, crafts the pieces, then builds", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_pick: 1, stone_hatchet: 1, stone: 125, flint: 5, hide: 65, fiber: 60, thatch: 30 } }, things: [{ type: "tree", x: 6, z: -6 }, { type: "storage_box", x: -4, z: 0 }] });
  h.run(1500);
  openBoxes(h);
  const want: Want = { kind: "built", what: "forge" };
  expect(resolve(want, view(h)).body).toMatchObject({ skill: "build", args: { check: true } });
  const steps = work(h, want);
  // It crafts each piece as soon as its materials are in the bag, then builds.
  expect(steps).toEqual(["check", "harvest", "craft", "harvest", "craft", "build"]);
  expect(want.kind === "built" && want.site).toMatchObject({ pieces: 2, built: 2 });
  expect([...h.world.things.values()].some((t) => t.type === "forge")).toBe(true);
  expect(resolve(want, view(h)).met).toBe(true);
});

test("an unopened tribe box nearby is checked before gathering or searching", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 }, things: [{ type: "storage_box", x: 3, z: 0, items: { hide: 30 } }] });
  h.run(1500);
  const want: Want = { kind: "have", items: { hide: 20 } };
  expect(resolve(want, view(h)).body).toMatchObject({ skill: "peek", why: "check what the storage_box holds" });
  expect(work(h, want)).toEqual(["peek", "loot"]);
  expect(h.world.count("hide")).toBeGreaterThanOrEqual(20);
});

test("a forge never opened is opened before ore is gathered for it", async () => {
  const h = await gruntOn(camp);
  h.run(1500);
  for (const t of h.world.things.values()) if (t.kind === "container") h.does("peek", { target: t.id });
  expect(resolve({ kind: "have", items: { ingot: 2 } }, view(h)).body).toMatchObject({ skill: "peek", why: "check what the forge holds" });
});

test("a node type that gave none of an item is skipped for that item", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_pick: 1 } }, things: [{ type: "rock", x: 4, z: -4 }, { type: "rock", x: 40, z: -40 }] });
  h.run(1500);
  const want: Want = { kind: "have", items: { ore: 5 } };
  const first = resolve(want, view(h)).body!;
  expect(first).toMatchObject({ skill: "harvest", args: { node: "rock" } });
  h.memory.fail(first.fact!, "empty");
  expect(resolve(want, view(h)).body).toMatchObject({ skill: "explore" });
});

test("a new base site that does not fit is forgotten, a half-built one is kept", () => {
  const sites = { starter_base: { x: 10, z: 10, facing: "n" as const } };
  const w = { kind: "built", what: "starter_base", tier: "thatch", site: { ...sites.starter_base } } as Want;
  learn(w, "build", { status: "blocked", data: { reason: "enemy_near" } }, sites);
  expect((w as { site?: unknown }).site).toBeUndefined();
  expect(sites.starter_base).toBeUndefined();
  const half = { kind: "built", what: "starter_base", site: { x: 1, z: 1, facing: "n", pieces: 20, built: 6 } } as Want;
  learn(half, "build", { status: "blocked", data: { reason: "site" } }, {});
  expect((half as { site?: { built?: number } }).site?.built).toBe(6);
});

test("with every tribe box full, a stock goal asks for a large storage box", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1 } }, things: [{ type: "storage_box", x: 3, z: 0 }] });
  openBoxes(h);
  for (const f of h.memory.all("store")) h.memory.fail(f, "full");
  const r = resolve({ kind: "stock", items: { wood: 100 } }, view(h));
  expect(r.body?.for).toMatchObject({ kind: "built", what: "storage_large" });
});

test("stat points go to weight until the survivor carries 400, then mostly weight", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 } });
  const self = h.rt.belief.self!;
  h.rt.belief.levelStats = ["health", "stamina", "weight"];
  self.stat_points = 2;
  self.level = 6;
  self.vitals.weight = [50, 300];
  expect(sideWork(view(h))?.args.stat).toBe("weight");
  // Four spent before (level 7 with 2 left): the cycle is weight, health, weight, stamina.
  self.vitals.weight = [50, 450];
  self.level = 8;
  expect(sideWork(view(h))?.args.stat).toBe("health");
});

test("weighs adds up items by the weights seen, and knows nothing of unseen ones", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 } });
  h.rt.belief.weights.set("wood", 0.5).set("stone", 0.5).set("thatch", 0.02);
  expect(weighs(h.rt.belief, { wood: 300, stone: 100, thatch: 200 })).toBe(204);
  expect(weighs(h.rt.belief, { wood: 10, ore: 5 })).toBeUndefined();
});

test("a stock goal fetches a trip's load the bag can carry, not the whole shortfall", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1 } }, things: [{ type: "storage_box", x: 3, z: 0 }, { type: "tree", x: 6, z: 6 }] });
  openBoxes(h);
  h.rt.belief.weights.set("wood", 0.5);
  h.rt.belief.self!.vitals.weight = [0, 140];
  const r = resolve({ kind: "stock", items: { wood: 300 } }, view(h));
  // 60% of 140 is 84 weight: 168 wood at 0.5 each.
  expect(r.body?.for).toMatchObject({ kind: "have", items: { wood: 168 } });
});

test("a tree the game names (a palm) is harvested for wood without a confirmed source", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1 } }, things: [{ type: "tree", name: "palm", x: 6, z: 4 }] });
  h.run(1500);
  expect(h.memory.sources("wood").every((f) => !f.sure)).toBe(true);
  const r = resolve({ kind: "have", items: { wood: 20 } }, view(h));
  expect(r.body).toMatchObject({ skill: "harvest", args: { node: "palm" } });
});
