// The build strip: the catalog of placing items, the counts of what the hands can make, which entries show, the short
// numbers and the recount key; the wheel, keys and make buttons that drive it; and where the rail stands by a mouse.

import { expect, test } from "bun:test";
// The editor's code at once, as a page has it once it has come (client/core/editor-load.ts).
import "../../client/core/editor.ts";
import { Builder } from "../../client/core/build.ts";
import { BuildView, ENTRY_DIM, ENTRY_SHOWN, GROUP_CRAFTING, GROUP_DOORS, GROUP_FOUNDATIONS, GROUP_NAMES, GROUP_OTHER, GROUP_RECENT, GROUP_ROOFS, GROUP_STAIRS, GROUP_WALLS, TIER_NONE, buildCatalog, groupOf, shortCount, shortMore, type Placing } from "../../client/core/build-catalog.ts";
import { makeBuildChoice } from "../../client/core/build-choice.ts";
import { BuildStrip, HOLD_ALL_MS, STEP_MS } from "../../client/core/build-strip.ts";
import { CraftCounts, MAKE_LEVEL, MAKE_NONE, MAKE_OK, MAKE_STATION, MAKE_UNLEARNED, type CraftProgress } from "../../client/core/craft-counts.ts";
import { KEY_BUFF } from "../../client/core/hud/buffs.ts";
import { KEY_HOTBAR } from "../../client/core/hud/hotbar.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { K_BUTTON, type UiFrame, type UiNode } from "../../client/core/ui/nodes.ts";
import { KEY_STRIP, KEY_STRIP_CHIP, KEY_STRIP_MAKE, KEY_STRIP_TILE, MAKE_ONE } from "../../client/core/ui/strip.ts";
import type { StripBase } from "../../client/core/ui/strip-base.ts";
import { itemLabel } from "../../client/core/ui/item-words.ts";
import type { ItemDef } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_CRAFT, CMD_SELECT, RESULT_DENIED, RESULT_OK, RESULT_SHORT } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, Inventory } from "../../shared/sim/items.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { direct } from "../kit/screen.ts";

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

/** A strip over a session that never met a server: what it sends, what build mode says, and a frame of build mode. */
function rig(items: Record<string, number>, engrams: string[] = []) {
  const inv = new Inventory(50, 40);
  let slot = 0;
  for (const [name, n] of Object.entries(items)) inv.set(slot++, id(name), n, 0, 0, 0);
  const p = progress(engrams.map(engram));
  const sent: number[][] = [], said: string[] = [];
  let seq = 0, forgot = 0;
  const session = {
    inventory: inv, progress: p, serverTick: 3000, held: -1, handChanging: false,
    command(op: number, write?: (w: BitWriter) => void): number {
      const args = [op];
      if (op === CMD_SELECT) session.handChanging = true;
      write?.({ u8: (v: number) => args.push(v), u16: (v: number) => args.push(v) } as unknown as BitWriter);
      sent.push(args);
      return ++seq;
    },
  };
  const host = { choice: makeBuildChoice(), say: (words: string) => void said.push(words), forgetHand: () => void forgot++ };
  const strip = new BuildStrip(host);
  strip.view = new BuildView(reg, new CraftCounts(reg));
  const s = session as unknown as ClientSession;
  return { inv, p, sent, said, session, strip, choice: host.choice, frame: (ms: number) => strip.update(s, reg, true, null, ms), forgot: () => forgot };
}

test("the wheel and the arrows choose the piece, on into the next group; Shift and a sideways swipe change group", () => {
  const r = rig({ piece_foundation_thatch: 2, piece_foundation_wood: 3, piece_wall_thatch: 1, piece_wall_wood: 4, piece_roof_wood: 1, piece_pillar_wood: 2 });
  const { strip, choice } = r, name = (): string => reg.ids[choice.item]!.slice("core:piece_".length);
  choice.item = piece("foundation_wood");
  strip.enter();
  r.frame(0);
  expect([strip.group, strip.tiles]).toEqual([GROUP_FOUNDATIONS, [piece("foundation_thatch"), piece("foundation_wood")]]);
  // A notch down is the next piece; past the group's end it goes on into the next group with any.
  strip.wheel(1, 0, false, 1000);
  expect([name(), strip.group]).toEqual(["wall_thatch", GROUP_WALLS]);
  // A notch inside STEP_MS of a step is dropped; half notches add up.
  strip.wheel(1, 0, false, 1000 + STEP_MS / 2);
  expect(name()).toBe("wall_thatch");
  strip.wheel(1, 0, false, 1100);
  expect(name()).toBe("wall_wood");
  strip.wheel(.5, 0, false, 1300);
  strip.wheel(.5, 0, false, 1340);
  expect([name(), strip.group]).toEqual(["roof_wood", GROUP_ROOFS]);
  strip.wheel(-1, 0, false, 1500);
  expect(name()).toBe("wall_wood");
  // Left steps back, into the group before at its end.
  for (const ms of [1600, 1601]) expect(strip.key("ArrowLeft", true, false, false, ms)).toBe(true);
  expect([name(), strip.group]).toEqual(["foundation_wood", GROUP_FOUNDATIONS]);
  // Shift with either, and a sideways swipe, change group, each at the piece last chosen in it.
  strip.key("ArrowRight", true, false, true, 1700);
  expect(name()).toBe("wall_thatch");
  strip.wheel(1, 0, true, 1800);
  expect([name(), strip.group]).toEqual(["roof_wood", GROUP_ROOFS]);
  strip.wheel(0, -1, false, 1900);
  expect(name()).toBe("wall_thatch");
  strip.wheel(.2, 1, false, 2000);
  expect(name()).toBe("roof_wood");
  // Pieces stepped past are not Recent; one clicked is, and Recent shows it once build mode is entered again.
  expect(choice.recent).toEqual([]);
  strip.choose(piece("pillar_wood"), true);
  expect([choice.recent, strip.has(GROUP_RECENT)]).toEqual([[piece("pillar_wood")], false]);
  strip.enter();
  r.frame(2100);
  expect([strip.group, strip.has(GROUP_RECENT)]).toEqual([GROUP_STAIRS, true]);
  strip.key("ArrowRight", true, false, true, 2200);
  expect([strip.group, strip.tiles]).toEqual([GROUP_RECENT, [piece("pillar_wood")]]);
  // A piece in hand that is not the one chosen is put away once, and build mode forgets it was in hand.
  r.inv.set(40, piece("wall_wood"), 1, 0, 0, 0);
  r.session.held = 0;
  strip.choose(piece("foundation_wood"), false);
  strip.choose(piece("wall_wood"), false);
  expect([r.sent, r.forgot()]).toEqual([[[CMD_SELECT, 255]], 1]);
});

test("a trackpad flick takes a few steps, and each notch of a mouse wheel one", () => {
  const r = rig({ piece_foundation_thatch: 1, piece_foundation_wood: 1, piece_wall_thatch: 1, piece_wall_wood: 1, piece_roof_wood: 1, piece_pillar_wood: 1 });
  const { strip, choice } = r;
  choice.item = piece("foundation_wood");
  strip.enter();
  r.frame(0);
  let steps = 0;
  const scroll = (ms: number, dy: number, mode = 0): void => {
    const was = choice.item;
    strip.wheel(mode === 1 ? dy / 3 : dy / 100, 0, false, ms);
    if (choice.item !== was) steps++;
  };
  // A flick as Chrome on a Mac sends it, a frame apart: the fingers' few, then the momentum's, about 25 notches in all.
  let ms = 1000, travel = 0;
  for (const dy of [4, 12, 30, 58, 86, 104, 112]) scroll((ms += 16), dy), (travel += dy);
  for (let dy = 112 * .95; dy >= 1; dy *= .95) scroll((ms += 16), dy), (travel += dy);
  expect(travel / 100).toBeGreaterThan(24);
  expect(steps).toBeGreaterThanOrEqual(3);
  expect(steps).toBeLessThanOrEqual(10);
  // A mouse's notches, and a wheel that counts lines.
  steps = 0;
  for (let k = 0; k < 5; k++) scroll((ms += 150), 100);
  for (let k = 0; k < 3; k++) scroll((ms += 150), -3, 1);
  expect(steps).toBe(8);
});

test("G makes one, Shift+G five, held G all it can; Backspace takes back what has not begun", () => {
  const r = rig({ piece_wall_wood: 1, wood: 400, thatch: 100, fiber: 100 }, ["wall_wood"]);
  const { strip, choice } = r, wall = piece("wall_wood");
  const crafts = (): number[][] => r.sent.filter((c) => c[0] === CMD_CRAFT).map((c) => c.slice(1));
  choice.item = wall;
  strip.enter();
  r.frame(0);
  // 400 wood makes 10. Each press counts at once, before any frame.
  const press = (ms: number, shift = false): void => {
    strip.key("KeyG", true, false, shift, ms);
    strip.key("KeyG", false, false, shift, ms + 50);
  };
  press(100);
  press(200, true);
  expect(crafts()).toEqual([[wall, 1], [wall, 5]]);
  // Held: one at once, then at HOLD_ALL_MS the rest the hands can make, with the ring filling meanwhile.
  strip.key("KeyG", true, false, false, 1000);
  r.frame(1000 + HOLD_ALL_MS / 2);
  expect(strip.holding()).toBeCloseTo(.5, 5);
  strip.key("KeyG", true, true, false, 1400);
  r.frame(1000 + HOLD_ALL_MS + 10);
  strip.key("KeyG", false, false, false, 1700);
  expect([crafts(), strip.holding()]).toEqual([[[wall, 1], [wall, 5], [wall, 1], [wall, 3]], 0]);
  // None left to make: G says what is short, and sends nothing.
  press(1800);
  expect([crafts().length, r.said.at(-1)]).toEqual([4, "Needs 40 more wood and 10 more thatch"]);
  // Backspace takes back the units not begun; a refusal lets the count go, and with none waiting it says so.
  strip.key("Backspace", true, false, false, 1900);
  expect(crafts().at(-1)).toEqual([wall, 0]);
  strip.result(r.sent.length, RESULT_DENIED);
  r.frame(2000);
  expect(strip.view!.counts.making(wall)).toBe(10);
  strip.result(1, RESULT_DENIED);
  r.frame(2100);
  expect(strip.view!.counts.making(wall)).toBe(9);
  r.p.jobs = [];
  r.p.version++;
  for (let k = 0; k < r.sent.length; k++) strip.result(k + 1, RESULT_DENIED);
  r.frame(2200);
  strip.key("Backspace", true, false, false, 2300);
  expect([crafts().length, r.said.at(-1)]).toEqual([5, "Nothing of it waits to be made"]);
  // A piece made at a station, and one whose engram is not learned, say so.
  for (const [name, words] of [["wall_metal", "Made at the smithy"], ["wall_stone", "Learn its engram first (P)"]]) {
    choice.item = piece(name!);
    press(2400);
    expect([crafts().length, r.said.at(-1)]).toEqual([5, words]);
  }
});

test("the card says what is carried, what more the bag makes, and what is under way", () => {
  const r = rig({ piece_wall_wood: 12, wood: 400, thatch: 100, fiber: 100, piece_wall_metal: 2 }, ["wall_wood"]);
  const { strip, choice } = r, wall = piece("wall_wood");
  choice.item = wall;
  strip.enter();
  r.frame(0);
  expect([strip.stock, strip.making]).toEqual(["12 carried · 10 more from your bag", ""]);
  // Three queued, one under way and four seconds from done: its tile's line is a fifth along.
  r.p.jobs = [{ item: wall, left: 3, doneAt: 3000 + 4 * TICK_RATE }];
  r.p.version++;
  r.frame(100);
  expect([strip.stock, strip.making]).toEqual(["12 carried · 8 more from your bag", "Making 3 · next in 4 s"]);
  expect(strip.unitDone(wall, reg)).toBeCloseTo(.2, 9);
  // Another item's job first: these wait.
  r.p.jobs = [{ item: piece("foundation_wood"), left: 1, doneAt: 3100 }, { item: wall, left: 2, doneAt: 0 }];
  r.p.version++;
  r.frame(200);
  expect(strip.making).toBe("Making 2 · waits its turn");
  // None carried: build mode stays on it while the strip lists it, and the card says how to get one.
  r.p.jobs = [];
  r.p.version++;
  r.inv.set(0, 0, 0, 0, 0, 0);
  r.frame(300);
  expect([strip.lists(wall), strip.stock]).toEqual([true, "None carried · G makes 1 (5 s)"]);
  strip.touch = true;
  r.frame(400);
  expect(strip.stock).toBe("None carried · tap it again to make it (5 s)");
  strip.touch = false;
  r.inv.set(1, 0, 0, 0, 0, 0);
  r.frame(500);
  expect(strip.stock).toBe("None carried · needs 40 more wood");
  choice.item = piece("wall_metal");
  r.frame(600);
  expect(strip.stock).toBe("2 carried · made at the smithy");
});

/** The interface by a mouse at a window's size, building a wooden wall with many pieces carried, and 16 buffs up. */
function railAt(width: number, height: number): { d: ReturnType<typeof direct>; f: UiFrame; strip: UiNode[]; others: UiNode[]; builder: Builder } {
  const d = direct(width, height, [0, 0, 0, 0], { bare: true }), builder = new Builder(), session = d.session;
  const inv = new Inventory(50, 40), cat = buildCatalog(reg);
  // Four foundations, twelve walls, a roof, a pillar and a box.
  const items = [...cat.entries.slice(cat.groupStart[GROUP_FOUNDATIONS], cat.groupStart[GROUP_FOUNDATIONS]! + 4), ...cat.entries.slice(cat.groupStart[GROUP_WALLS], cat.groupStart[GROUP_WALLS]! + 12)].map((e) => e.item);
  items.push(piece("roof_wood"), piece("pillar_wood"), piece("storage_box"));
  items.forEach((item, i) => inv.set(i, item, 3 + i, 0, 0, 0));
  inv.set(20, id("wood"), 400, 0, 0, 0);
  inv.set(21, id("thatch"), 100, 0, 0, 0);
  inv.set(22, id("fiber"), 100, 0, 0, 0);
  session.inventory = inv;
  session.progress.engrams.push(engram("wall_wood"), engram("foundation_wood"));
  session.progress.version++;
  builder.choice.item = piece("wall_wood");
  builder.active = true;
  builder.strip.update(session, reg, true, null, 0);
  d.ui.screen<StripBase>("strip").builder = builder;
  d.ui.building = true;
  d.hud.buffs.push(...Array.from({ length: 16 }, () => ({ label: "Buff", seconds: 10, tint: 0x335577 })));
  const f = d.build(), all = f.nodes.slice(0, f.count);
  const ours = (n: UiNode): boolean => n.key >= KEY_STRIP && n.key < KEY_STRIP + 500;
  return { d, f, strip: all.filter(ours), others: all.filter((n) => !ours(n)), builder };
}

const meets = (a: UiNode, b: UiNode): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("by a mouse the rail stands over the hotbar, clear of the chat, the buffs and the field hubs", () => {
  for (const [width, height] of [[1280, 720], [1024, 768], [800, 720]] as const) {
    const where = `${width} by ${height}`, { f, strip, others } = railAt(width, height);
    const rail = strip.find((n) => n.key === KEY_STRIP)!;
    expect(rail, where).toBeDefined();
    // Everything of it lies on the rail, and nothing else the HUD draws there but the world's marks and the zones.
    for (const n of strip) expect(n.x >= rail.x - .5 && n.y >= rail.y - .5 && n.x + n.w <= rail.x + rail.w + .5 && n.y + n.h <= rail.y + rail.h + .5, `${where}: ${n.key}`).toBe(true);
    const near = others.filter((n) => n.alpha > 0 && n.w < f.width * .9 && n.h < f.height * .9 && meets(n, rail));
    expect(near.map((n) => n.key), where).toEqual([]);
    expect(rail.y + rail.h, where).toBeLessThanOrEqual(f.find(KEY_HOTBAR)!.y);
    expect(rail.x + rail.w, where).toBeLessThan(Math.min(...others.filter((n) => n.key >= KEY_BUFF && n.key < KEY_BUFF + 16).map((n) => n.x)));
    // Tiles of 44 on a pitch of 48, as many as fit, and every button named.
    const tiles = strip.filter((n) => n.key >= KEY_STRIP_TILE && (n.key - KEY_STRIP_TILE) % 8 === 0);
    expect(tiles.length, where).toBeGreaterThanOrEqual(width >= 1000 ? 8 : 2);
    for (const t of tiles) expect([t.w, t.h, t.interactive, t.label !== ""], where).toEqual([44, 44, true, true]);
    if (tiles.length > 1) expect(tiles[1]!.x - tiles[0]!.x).toBe(48);
    for (const n of strip) if (n.kind === K_BUTTON) expect(n.label, `${where}: ${n.key}`).not.toBe("");
  }
});

test("the rail draws under a hundred nodes, lights the chosen tile, and a click on a name, a tile or Make does its key's work", () => {
  const { d, strip, builder } = railAt(1280, 720);
  expect(strip.length).toBeLessThan(100);
  const backs = (): UiNode[] => d.ui.frame.nodes.slice(0, d.ui.frame.count).filter((n) => n.key >= KEY_STRIP_TILE && n.key < KEY_STRIP + 500 && (n.key - KEY_STRIP_TILE) % 8 === 1);
  const lit = (): string[] => backs().filter((n) => n.tint === 0x2f7494).map((n) => d.ui.frame.find(n.key - 1)!.label);
  expect(lit()).toEqual([itemLabel(reg, piece("wall_wood"))]);
  const sent: number[][] = [];
  d.session.command = ((op: number, write?: (w: BitWriter) => void) => {
    const args = [op];
    write?.({ u8: (v: number) => args.push(v), u16: (v: number) => args.push(v) } as unknown as BitWriter);
    sent.push(args);
    return sent.length;
  }) as typeof d.session.command;
  const click = (key: number): void => {
    const n = d.ui.frame.find(key)!;
    d.ui.pointer(0, key, n.x + 1, n.y + 1, 0, d.session);
    d.ui.pointer(1, key, n.x + 1, n.y + 1, 0, d.session);
    builder.strip.update(d.session, reg, true, null, 0);
    d.build();
  };
  click(KEY_STRIP_CHIP + GROUP_FOUNDATIONS);
  expect([builder.strip.group, builder.choice.item]).toEqual([GROUP_FOUNDATIONS, piece("foundation_thatch")]);
  click(KEY_STRIP_TILE + 8);
  expect([builder.choice.item, builder.choice.recent, lit()]).toEqual([builder.strip.tiles[1], [builder.strip.tiles[1]], [d.ui.frame.find(KEY_STRIP_TILE + 8)!.label]]);
  // The wooden wall, the one piece here whose engram is learned, made from the rail.
  click(KEY_STRIP_CHIP + GROUP_WALLS);
  click(d.ui.frame.nodes.find((n) => n.key >= KEY_STRIP_TILE && n.label === itemLabel(reg, piece("wall_wood")))!.key);
  click(KEY_STRIP_MAKE + MAKE_ONE);
  expect([builder.choice.item, sent]).toEqual([piece("wall_wood"), [[CMD_CRAFT, piece("wall_wood"), 1]]]);
});
