// What a grunt keeps of what it has learned (grunt/memory.ts): written from what its skills report and its senses show,
// kept by kind and place, and corrected when it goes and looks.

import { expect, test } from "bun:test";
import { Memory } from "../../grunt/memory.ts";
import { gruntOn } from "../fixtures/grunt.ts";

test("a harvest leaves a sure source where each thing came from", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "tree", x: 2, z: -6 }] });
  expect(h.does("harvest", { kind: "tree" }).status).toBe("done");
  const [wood] = h.memory.sources("wood");
  expect(wood).toMatchObject({ kind: "source", what: "wood", name: "tree", x: 2, z: -6, sure: true, by: "self" });
  expect(wood!.items!.wood).toBeGreaterThan(0);
});

test("a node only seen is a lead until it is worked", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 }, things: [{ type: "rock", x: 8, z: -20 }] });
  h.run(1500);
  expect(h.memory.sources("stone")).toEqual([expect.objectContaining({ name: "rock", x: 8, z: -20, sure: false })]);
  expect(h.memory.sources("flint")).toHaveLength(1);
});

test("a box opened is known by what it holds, and a delivery brings that up to date", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { wood: 40 } }, things: [{ type: "chest", x: 5, z: 2, name: "Ore box", items: { ore: 150 } }] });
  h.run(1500);
  expect(h.memory.all("store")).toEqual([expect.objectContaining({ what: "chest", name: "Ore box", x: 5, z: 2, sure: false })]);
  expect(h.memory.holds("ore")).toEqual([]);
  h.does("peek", { target: "Ore box" });
  expect(h.memory.holds("ore")).toEqual([{ fact: expect.objectContaining({ kind: "store", sure: true }), count: 150 }]);
  h.does("stash", { to: "Ore box", items: ["wood"] });
  expect(h.memory.stock("wood")).toBe(40);
  expect(h.memory.all("store")).toHaveLength(1);
});

test("a place that refused is ruled out for its time, then may be tried again", () => {
  let now = 0;
  const m = new Memory(() => now);
  const box = { id: "e9", type: "storage_box", x: 4, z: 0 };
  m.put("store", "storage_box", 4, 0, { items: { wood: 10 }, sure: true });
  m.task("stash", { to: "e9" }, {}, { status: "blocked", data: { to: box, moved: {}, reason: "refused", code: "not_permitted" } });
  expect(m.stores(0, 0)).toEqual([]);
  expect(m.holds("wood")).toEqual([]);
  expect(m.all("store")).toHaveLength(1);
  now += 11 * 60_000;
  expect(m.stores(0, 0)).toHaveLength(1);
  expect(m.holds("wood")).toHaveLength(1);
});

test("what a harvest set down to carry on is a drop to go back for", () => {
  const m = new Memory(() => 0);
  const progress = { rock: { finds: { ore: { item: "ore", gathered: 150, source: { id: "n1", name: "rock", x: 130, z: 156 } } }, drops: [{ x: 130.7, z: 156.8, items: { ore: 150, flint: 150 } }] } };
  m.task("gather", { items: { stone: 50 } }, progress, { status: "done", data: {} });
  expect(m.holds("ore")).toEqual([{ fact: expect.objectContaining({ kind: "drop", x: 130.7, z: 156.8 }), count: 150 }]);
  expect(m.sources("ore")[0]).toMatchObject({ name: "rock", sure: true });
  // The same record read again adds nothing.
  m.task("gather", {}, progress, { status: "done", data: {} });
  expect(m.holds("ore")[0]!.count).toBe(150);
});

test("a box that is gone is forgotten once the character stands by it", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 }, things: [{ type: "chest", x: 3, z: 0 }] });
  h.run(1500);
  expect(h.memory.all("store")).toHaveLength(1);
  const chest = [...h.world.things.values()].find((t) => t.type === "chest")!;
  h.world.things.delete(chest.id);
  h.run(5000);
  expect(h.memory.all("store")).toHaveLength(0);
});

test("a ride of ours is kept where it was last seen, and home is where the stores are", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 }, things: [{ type: "pteranodon", x: 10, z: 4, name: "Kite" }, { type: "chest", x: -4, z: 0 }, { type: "vault", x: -6, z: 2 }] });
  h.run(1500);
  expect(h.memory.all("ride")).toEqual([expect.objectContaining({ what: "pteranodon", name: "Kite", x: 10, z: 4, own: true })]);
  expect(h.memory.home()).toEqual([-5, 1]);
});

test("memory comes back whole from its saved form", () => {
  const m = new Memory(() => 5);
  m.put("source", "ore", 10, 20, { name: "metal_rock", sure: true });
  m.dropped(1, 2, { ore: 150 });
  m.searched("ore", 110, -40);
  const back = Memory.from(JSON.parse(JSON.stringify(m.toJSON())), () => 5);
  expect(back.facts).toEqual(m.facts);
  expect(back.wasSearched("ore", 95, -55)).toBe(true);
  expect(back.wasSearched("ore", 160, -55)).toBe(false);
});
