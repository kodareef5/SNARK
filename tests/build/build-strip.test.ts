// The build strip's model, with no drawing: the catalog of placing items, the counts of what the hands can make, which
// entries show, the short numbers and the recount key.

import { expect, test } from "bun:test";
import { BuildView, ENTRY_DIM, ENTRY_SHOWN, GROUP_CRAFTING, GROUP_DOORS, GROUP_FOUNDATIONS, GROUP_NAMES, GROUP_OTHER, GROUP_RECENT, GROUP_ROOFS, GROUP_STAIRS, GROUP_WALLS, TIER_NONE, buildCatalog, groupOf, shortCount, shortMore, type Placing } from "../../client/core/build-catalog.ts";
import { CraftCounts, MAKE_LEVEL, MAKE_NONE, MAKE_OK, MAKE_STATION, MAKE_UNLEARNED, type CraftProgress } from "../../client/core/craft-counts.ts";
import type { ItemDef } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { RESULT_OK, RESULT_SHORT } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, Inventory } from "../../shared/sim/items.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
const piece = (name: string): number => id(`piece_${name}`);
const engram = (name: string): number => id(`engram-piece_${name}`);

/** An inventory holding these, one stack each. */
function carrying(items: Record<string, number>): Inventory {
  const inv = new Inventory(40);
  let slot = 0;
  for (const [name, n] of Object.entries(items)) inv.set(slot++, id(name), n, 0, 0, 0);
  return inv;
}

type Job = CraftProgress["jobs"][number];
const progress = (engrams: number[], jobs: Job[] = [], level = 30): { level: number; engrams: number[]; jobs: Job[]; version: number } => ({ level, engrams, jobs, version: 1 });

test("the catalog groups placing items by role or class, thatch to tek, then level", () => {
  const cat = buildCatalog(reg);
  expect(buildCatalog(reg)).toBe(cat);
  expect(cat.entries.length).toBe(reg.places.filter((p) => p).length);
  expect(new Set(cat.entries.map((e) => e.item)).size).toBe(cat.entries.length);
  const group = (name: string): string => GROUP_NAMES[groupOf(reg, piece(name))]!;
  expect(["foundation_wood", "fence_foundation_stone", "wall_wood", "railing_thatch", "roof_wood", "trapdoor_frame_wood", "door_wood", "ladder_wood", "trapdoor_wood", "pillar_wood", "stairs_wood", "storage_box", "campfire", "smithy", "bed", "turret_auto"].map(group))
    .toEqual(["Foundations", "Foundations", "Walls", "Walls", "Roofs", "Roofs", "Doors", "Doors", "Doors", "Stairs", "Stairs", "Crafting", "Crafting", "Crafting", "Other", "Other"]);
  // Recent is the build choice's list, so no entry is in it, and the groups run in order.
  expect(cat.groupStart[GROUP_RECENT]).toBe(0);
  expect(cat.groupStart[GROUP_FOUNDATIONS]).toBe(0);
  expect(cat.groupStart[GROUP_NAMES.length]).toBe(cat.entries.length);
  for (let g = GROUP_FOUNDATIONS; g < GROUP_NAMES.length; g++) {
    expect(cat.groupStart[g + 1]!).toBeGreaterThan(cat.groupStart[g]!);
    for (let i = cat.groupStart[g]!; i < cat.groupStart[g + 1]!; i++) expect(cat.entries[i]!.group).toBe(g);
  }
  const at = (name: string): number => cat.entryOf[piece(name)]!;
  expect(at("wall_thatch")).toBeLessThan(at("wall_wood"));
  expect(at("wall_wood")).toBeLessThan(at("wall_stone"));
  expect(at("wall_stone")).toBeLessThan(at("wall_metal"));
  expect(at("wall_metal")).toBeLessThan(at("wall_tek"));
  // Inside a tier the lower engram comes first: the wooden wall at 11 before the railing at 14.
  expect(at("wall_wood")).toBeLessThan(at("railing_wood"));
  expect(at("campfire")).toBeLessThan(at("storage_box"));
  const metal = cat.entries[at("wall_metal")]!;
  expect([metal.tier, metal.engram, metal.level, metal.craftAt, metal.needs]).toEqual([3, engram("wall_metal"), 45, id("smithy"), reg.recipeOf[piece("wall_metal")]!]);
  expect([cat.entries[at("storage_box")]!.tier, cat.entries[at("turret_tek")]!.tier]).toEqual([TIER_NONE, TIER_NONE]);
  expect(cat.entryOf[id("wood")]).toBe(-1);
});

test("can make takes the scarcest ingredient, less what unbegun queued units burn", () => {
  const counts = new CraftCounts(reg);
  const wall = piece("wall_wood"), foundation = piece("foundation_wood");
  // A wooden wall is 40 wood, 10 thatch and 7 fiber; a wooden foundation 80 wood, 20 thatch and 15 fiber.
  const inv = carrying({ wood: 400, thatch: 60, fiber: 100 });
  // A blueprint is never an ingredient.
  inv.set(10, id("wood"), 1000, 0, 0, 0, FLAG_BLUEPRINT);
  const p = progress([engram("wall_wood"), engram("foundation_wood")]);
  expect(counts.update(inv, p)).toBe(true);
  expect([counts.carried(id("wood")), counts.canMake(wall), counts.canMake(foundation)]).toEqual([400, 6, 3]);
  // The first job's unit under way has burnt its share; its other two units hold 80 wood, 20 thatch and 14 fiber.
  p.jobs = [{ item: wall, left: 3, doneAt: 900 }, { item: foundation, left: 1, doneAt: 0 }];
  p.version++;
  counts.update(inv, p);
  expect([counts.making(wall), counts.making(foundation), counts.available(id("wood")), counts.available(id("thatch"))]).toEqual([2, 1, 240, 20]);
  expect([counts.canMake(wall), counts.canMake(foundation)]).toEqual([2, 1]);

  // Why not: the engram, the station, the level, no recipe. Each counts 0.
  expect([counts.why(wall), counts.why(piece("wall_stone")), counts.why(piece("wall_metal")), counts.why(piece("bunk_bed"))]).toEqual([MAKE_OK, MAKE_UNLEARNED, MAKE_STATION, MAKE_NONE]);
  expect([counts.canMake(piece("wall_stone")), counts.canMake(piece("wall_metal"))]).toEqual([0, 0]);
  const pick = id("pick");
  const leveled = { ...reg, defs: reg.defs.map((d, k) => (k === pick ? { ...(d as ItemDef), craft: { ...(d as ItemDef).craft!, level: 5 } } : d)) } as Registry;
  const low = new CraftCounts(leveled);
  low.update(carrying({ stone: 5, wood: 5, thatch: 50 }), progress([id("engram-pick")], [], 4));
  expect([low.why(pick), low.canMake(pick)]).toEqual([MAKE_LEVEL, 0]);
  low.update(carrying({ stone: 5, wood: 5, thatch: 50 }), progress([id("engram-pick")], [], 5));
  expect([low.why(pick), low.canMake(pick)]).toEqual([MAKE_OK, 5]);
});

test("an asked craft counts at once, until refused or the next queue after a yes", () => {
  const counts = new CraftCounts(reg);
  const wall = piece("wall_wood");
  const inv = carrying({ wood: 400, thatch: 60, fiber: 100 });
  const p = progress([engram("wall_wood")]);
  counts.update(inv, p);
  expect(counts.canMake(wall)).toBe(6);
  counts.ask(11, wall, 2);
  expect(counts.changed(inv, p)).toBe(true);
  counts.update(inv, p);
  expect([counts.making(wall), counts.canMake(wall)]).toEqual([2, 4]);
  // Yes, and the queue told after it holds the job: the job counts, not the ask.
  counts.result(11, RESULT_OK, p);
  counts.update(inv, p);
  expect(counts.canMake(wall)).toBe(4);
  p.jobs = [{ item: wall, left: 2, doneAt: 900 }];
  p.version++;
  inv.set(0, id("wood"), 360, 0, 0, 0);
  inv.set(1, id("thatch"), 50, 0, 0, 0);
  inv.set(2, id("fiber"), 93, 0, 0, 0);
  counts.update(inv, p);
  expect([counts.making(wall), counts.canMake(wall)]).toEqual([1, 4]);
  // A refusal lets go at once.
  counts.ask(12, wall, 3);
  counts.update(inv, p);
  expect(counts.canMake(wall)).toBe(1);
  counts.result(12, RESULT_SHORT, p);
  counts.update(inv, p);
  expect(counts.canMake(wall)).toBe(4);
  // Taking back frees what the units not begun held, before the server says so. A command never sent is not held.
  counts.ask(13, wall, 0);
  counts.ask(0, wall, 5);
  counts.update(inv, p);
  expect([counts.making(wall), counts.canMake(wall)]).toEqual([0, 5]);
});

test("the view shows what is carried or learned in a tier in use; short ones dim", () => {
  const view = new BuildView(reg, new CraftCounts(reg));
  const cat = view.catalog;
  const flags = (name: string): number => view.flags[cat.entryOf[piece(name)]!]!;
  const names = ["foundation_wood", "wall_wood", "wall_thatch", "wall_stone", "foundation_stone", "storage_box", "smithy", "door_wood"];
  const p = progress(["wall_thatch", "wall_wood", "foundation_wood", "wall_stone", "storage_box", "smithy"].map(engram));
  const S = ENTRY_SHOWN, D = ENTRY_SHOWN | ENTRY_DIM;

  // Nothing carried: no tier is in use, so every learned piece shows, dimmed. What is not learned does not.
  view.update(new Inventory(40), p);
  expect(names.map(flags)).toEqual([D, D, D, D, 0, D, D, 0]);
  expect(view.tiersInUse).toBe(0);

  // Wooden foundations carried put wood in use: its learned pieces show, thatch's and stone's do not. Learned things always show.
  view.restart();
  const inv = carrying({ piece_foundation_wood: 3 });
  view.update(inv, p);
  expect(names.map(flags)).toEqual([S, D, 0, 0, 0, D, D, 0]);
  expect(view.tiersInUse).toBe(1 << 1);
  expect([GROUP_FOUNDATIONS, GROUP_WALLS, GROUP_ROOFS, GROUP_DOORS, GROUP_STAIRS, GROUP_CRAFTING, GROUP_OTHER].map((g) => view.shownIn[g])).toEqual([1, 1, 0, 0, 0, 2, 0]);

  // What the hands can make puts a tier in use too: these make two thatch walls, so thatch shows, and a box is no longer dim.
  inv.set(1, id("wood"), 100, 0, 0, 0);
  inv.set(2, id("thatch"), 30, 0, 0, 0);
  inv.set(3, id("fiber"), 20, 0, 0, 0);
  view.update(inv, p);
  expect(names.map(flags)).toEqual([S, S, S, 0, 0, S, D, 0]);
  expect(names.slice(0, 3).map((n) => view.more[cat.entryOf[piece(n)]!])).toEqual([1, 2, 2]);
  expect(view.held[cat.entryOf[piece("foundation_wood")]!]).toBe(3);

  // A stone foundation alone: stone is in use, and what showed before stays, dimmed, until build mode is entered again.
  for (let s = 0; s < 4; s++) inv.set(s, 0, 0, 0, 0, 0);
  inv.set(0, piece("foundation_stone"), 1, 0, 0, 0);
  view.update(inv, p);
  expect(names.map(flags)).toEqual([D, D, D, D, S, D, D, 0]);
  view.restart();
  view.update(inv, p);
  expect(names.map(flags)).toEqual([0, 0, 0, D, S, D, D, 0]);

  // The one placed and not yet taken from the inventory is not carried: no tier is in use again.
  const placing = { stamp: 1, pending: (item: number): number => (item === piece("foundation_stone") ? 1 : 0) };
  view.update(inv, p, placing);
  expect(names.map(flags)).toEqual([D, D, D, D, D, D, D, 0]);
});

test("the recount key moves with inventory, progress, asks, placing, other views", () => {
  const counts = new CraftCounts(reg);
  const a = new BuildView(reg, counts), b = new BuildView(reg, counts);
  const placing: Placing & { stamp: number } = { stamp: 0, pending: () => 0 };
  let inv = carrying({ piece_foundation_wood: 2 });
  const p = progress([engram("foundation_wood")]);
  expect(a.update(inv, p, placing)).toBe(true);
  expect([a.update(inv, p, placing), a.changed(inv, p, placing)]).toEqual([false, false]);
  const moved = (): boolean => {
    const was = a.changed(inv, p, placing);
    a.update(inv, p, placing);
    return was && !a.changed(inv, p, placing);
  };
  inv.set(5, id("stone"), 1, 0, 0, 0);
  expect(moved()).toBe(true);
  // A full resend is a new inventory, even with the same slots.
  inv = carrying({ piece_foundation_wood: 2 });
  expect(moved()).toBe(true);
  p.version++;
  expect(moved()).toBe(true);
  placing.stamp++;
  expect(moved()).toBe(true);
  counts.ask(3, piece("foundation_wood"), 1);
  expect(moved()).toBe(true);
  // Another view recounting the shared counts moves this one's key as well.
  inv.set(6, id("stone"), 1, 0, 0, 0);
  expect(b.update(inv, p, placing)).toBe(true);
  expect(a.changed(inv, p, placing)).toBe(true);
});

test("short numbers: as they are below 1000, then 1.2k below 10,000, then 12k", () => {
  expect([0, 7, 999, 1000, 1099, 1234, 9999, 10000, 12345, 999999, 1234567].map(shortCount)).toEqual(["0", "7", "999", "1k", "1k", "1.2k", "9.9k", "10k", "12k", "999k", "1234k"]);
  expect([shortMore(7), shortMore(1234), shortCount(-3), shortCount(1234)]).toEqual(["+7", "+1.2k", "0", "1.2k"]);
});
