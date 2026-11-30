// A grunt's goals as data (grunt/goals.ts): what a want is short of and what comes next, worked out from what it holds,
// what it remembers and what it sees, with no model. The skills are run here by hand; the worker does that in play.

import { expect, test } from "bun:test";
import { learn, resolve, type View, type Want } from "../../grunt/goals.ts";
import type { Scene } from "../../tools/grunt/scenes.ts";
import { gruntOn } from "../fixtures/grunt.ts";

type Grunt = Awaited<ReturnType<typeof gruntOn>>;
const view = (h: Grunt, barred: string[] = []): View => ({ b: h.rt.belief, mem: h.memory, now: h.world.t, home: h.memory.home(), reserved: {}, barred: (sig) => barred.includes(sig) });

/** Works a want by hand, a step at a time, as the worker will: the steps taken, until it is met or cannot go on. */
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

const camp: Scene = {
  me: { x: 0, z: 0, items: { stone_pick: 1, stone_hatchet: 1 }, hold: "stone_pick" },
  things: [{ type: "forge", x: 4, z: 0 }, { type: "storage_box", x: -4, z: 0 }, { type: "rock", name: "metal_rock", x: 0, z: -20 }, { type: "tree", x: 10, z: -10 }],
};

test("ingots unfold into ore from the metal rock, wood, a lit forge and a wait", async () => {
  const h = await gruntOn(camp);
  h.run(1500);
  const first = resolve({ kind: "have", items: { ingot: 2 } }, view(h));
  expect(first.path).toEqual(["have 2 ingot", "have 4 ore, 3 wood", "have 4 ore"]);
  expect(first.body).toMatchObject({ skill: "harvest", args: { kind: "rock", node: "metal_rock", until: { ore: 4 } } });
  expect(first.bill).toMatchObject({ ingot: 2, ore: 4 });
  const steps = work(h, { kind: "have", items: { ingot: 2 } });
  expect(h.world.count("ingot")).toBe(2);
  // The forge stays open beside it while it burns, so the ingots are seen without another look.
  expect(steps).toEqual(["harvest", "harvest", "stash", "light", "loot"]);
});

test("ore set down by the hut is picked up before any rock is struck", async () => {
  const h = await gruntOn({ ...camp, me: { x: 0, z: 0, items: { stone_pick: 1, ore: 80 } } });
  h.run(1500);
  h.does("walk_to", { x: 30, z: 30 });
  const ore = h.rt.belief.inventory!.slots.find((s) => s.item === "ore")!;
  h.rt.body.act([{ control: "items", op: "drop", slot: ore.slot, count: 80 }], "set down");
  h.run(1500);
  h.memory.dropped(30, 30, { ore: 80 });
  h.does("walk_to", { x: 0, z: 0 });
  const want: Want = { kind: "have", items: { ore: 10 } };
  expect(resolve(want, view(h)).body).toMatchObject({ skill: "loot", why: "take ore from the things I left", fact: { kind: "drop", x: 30, z: 30 } });
  expect(work(h, want)).toEqual(["loot"]);
  expect(h.world.count("ore")).toBeGreaterThanOrEqual(10);
});

test("with no ore known anywhere, the next step looks over the nearest ground not yet searched", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_pick: 1 } }, things: [{ type: "storage_box", x: 2, z: 0 }] });
  h.run(1500);
  const want: Want = { kind: "have", items: { ore: 10 } };
  const r = resolve(want, view(h));
  expect(r.path).toEqual(["have 10 ore", "know where ore is"]);
  expect(r.body).toMatchObject({ skill: "explore", risky: true });
  // A cell looked over is not looked over again.
  const { x, z } = r.body!.args as { x: number; z: number };
  h.memory.searched("*", x, z);
  expect(resolve(want, view(h)).body!.args).not.toEqual({ x, z });
});

test("a way that is barred makes room for the next way", async () => {
  const h = await gruntOn({ ...camp, things: [...camp.things!, { type: "chest", x: -6, z: 2, items: { ore: 40 } }] });
  h.run(1500);
  h.does("peek", { target: [...h.world.things.values()].find((t) => t.type === "chest")!.id });
  const want: Want = { kind: "have", items: { ore: 10 } };
  const loot = resolve(want, view(h)).body!;
  expect(loot.skill).toBe("loot");
  expect(resolve(want, view(h, [loot.sig])).body).toMatchObject({ skill: "harvest", args: { node: "metal_rock" } });
});

test("stock is met by the count in the open box, not by knowing where ore is", async () => {
  const h = await gruntOn(camp);
  h.run(1500);
  const want: Want = { kind: "stock", items: { ore: 8 } };
  expect(resolve(want, view(h)).body).toMatchObject({ skill: "peek" });
  const steps = work(h, want);
  expect(steps).toEqual(["peek", "harvest", "stash"]);
  expect(h.memory.stock("ore")).toBeGreaterThanOrEqual(8);
  expect(resolve(want, view(h)).met).toBe(true);
  // More is gathered fresh: what the box holds is never taken out to be put back.
  const more = resolve({ kind: "stock", items: { ore: 30 } }, view(h));
  expect(more.body!.skill).toBe("harvest");
});

test("a recipe for a later level is stuck, and says the level", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { wood: 50 } } });
  h.run(500);
  h.rt.belief.inventory!.craftable.push({ item: "saddle", needs: { hide: 10 }, can: 0, seconds: 5, at: null, level: 30 });
  expect(resolve({ kind: "have", items: { saddle: 1 } }, view(h))).toMatchObject({ met: false, stuck: "saddle is learned at level 30" });
});

test("clearing ground fells what stands on it and is met when nothing is left", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "tree", x: 4, z: -4 }, { type: "bush", x: -3, z: 5 }, { type: "tree", x: 60, z: 0 }] });
  h.run(1500);
  const want: Want = { kind: "cleared", x: 0, z: 0, radius: 15 };
  expect(work(h, want)).toEqual(["harvest", "harvest"]);
  expect(resolve(want, view(h)).met).toBe(true);
  expect([...h.world.things.values()].filter((t) => t.kind === "resource")).toHaveLength(1);
});

test("a forge is checked for its ground and bill, supplied, and set down on a floor of its own", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_pick: 1, stone_hatchet: 1, stone: 125, flint: 5, hide: 65, fiber: 60, thatch: 30 } }, things: [{ type: "tree", x: 6, z: -6 }, { type: "storage_box", x: -4, z: 0 }] });
  h.run(1500);
  const want: Want = { kind: "built", what: "forge" };
  expect(resolve(want, view(h)).body).toMatchObject({ skill: "build", args: { check: true } });
  const steps = work(h, want);
  expect(steps).toEqual(["check", "harvest", "build"]);
  expect(want.kind === "built" && want.site).toMatchObject({ pieces: 2, built: 2 });
  expect([...h.world.things.values()].some((t) => t.type === "forge")).toBe(true);
  expect(resolve(want, view(h)).met).toBe(true);
});
