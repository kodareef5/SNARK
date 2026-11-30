// grunt/memory.ts: facts written from skill results and from what is in view, keyed by kind and position.

import { expect, test } from "bun:test";
import { Memory } from "../../grunt/memory.ts";
import { gruntOn } from "../fixtures/grunt.ts";

test("harvest records a confirmed source at the node's position", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "tree", x: 2, z: -6 }] });
  expect(h.does("harvest", { kind: "tree" }).status).toBe("done");
  const [wood] = h.memory.sources("wood");
  expect(wood).toMatchObject({ kind: "source", what: "wood", name: "tree", x: 2, z: -6, sure: true, by: "self" });
  expect(wood!.items!.wood).toBeGreaterThan(0);
});

test("a node in view is recorded as an unconfirmed lead", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 }, things: [{ type: "rock", x: 8, z: -20 }] });
  h.run(1500);
  expect(h.memory.sources("stone")).toEqual([expect.objectContaining({ name: "rock", x: 8, z: -20, sure: false })]);
  expect(h.memory.sources("flint")).toHaveLength(1);
});

test("an opened box records its contents, and a stash updates them", async () => {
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

test("a store that refused is skipped for 10 minutes", () => {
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

test("items a harvest dropped are recorded as a drop", () => {
  const m = new Memory(() => 0);
  const progress = { rock: { finds: { ore: { item: "ore", gathered: 150, source: { id: "n1", name: "rock", x: 130, z: 156 } } }, drops: [{ x: 130.7, z: 156.8, items: { ore: 150, flint: 150 } }] } };
  m.task("gather", { items: { stone: 50 } }, progress, { status: "done", data: {} });
  expect(m.holds("ore")).toEqual([{ fact: expect.objectContaining({ kind: "drop", x: 130.7, z: 156.8 }), count: 150 }]);
  expect(m.sources("ore")[0]).toMatchObject({ name: "rock", sure: true });
  // Reading the same progress twice adds nothing.
  m.task("gather", {}, progress, { status: "done", data: {} });
  expect(m.holds("ore")[0]!.count).toBe(150);
});

test("a missing box is deleted when the survivor is next to its position", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 }, things: [{ type: "chest", x: 3, z: 0 }] });
  h.run(1500);
  expect(h.memory.all("store")).toHaveLength(1);
  const chest = [...h.world.things.values()].find((t) => t.type === "chest")!;
  h.world.things.delete(chest.id);
  h.run(5000);
  expect(h.memory.all("store")).toHaveLength(0);
});

test("a tribe ride is recorded where last seen, and home is the centre of the stores", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 }, things: [{ type: "pteranodon", x: 10, z: 4, name: "Kite" }, { type: "chest", x: -4, z: 0 }, { type: "vault", x: -6, z: 2 }] });
  h.run(1500);
  expect(h.memory.all("ride")).toEqual([expect.objectContaining({ what: "pteranodon", name: "Kite", x: 10, z: 4, own: true })]);
  expect(h.memory.home()).toEqual([-5, 1]);
});

test("memory round-trips through JSON", () => {
  const m = new Memory(() => 5);
  m.put("source", "ore", 10, 20, { name: "metal_rock", sure: true });
  m.dropped(1, 2, { ore: 150 });
  m.searched("ore", 110, -40);
  const back = Memory.from(JSON.parse(JSON.stringify(m.toJSON())), () => 5);
  expect(back.facts).toEqual(m.facts);
  expect(back.wasSearched("ore", 95, -55)).toBe(true);
  expect(back.wasSearched("ore", 160, -55)).toBe(false);
});

test("only tribe-owned containers are recorded as stores", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0 }, things: [{ type: "storage_box", x: 3, z: 0 }, { type: "storage_box", x: -3, z: 0, disposition: "neutral" }] });
  h.run(1500);
  expect(h.memory.all("store")).toEqual([expect.objectContaining({ x: 3, z: 0, own: true })]);
  // An older saved file with a non-owned store loads without it.
  const back = Memory.from({ facts: [{ kind: "store", what: "small animal feces", x: 1, z: 1, at: 0, by: "self", sure: false }] });
  expect(back.facts).toEqual([]);
});

test("an open door listed as a container is not remembered as a store", () => {
  const m = Memory.from({ facts: [{ kind: "store", what: "door_open_thatch", x: 1, z: 1, at: 0, by: "self", sure: true, ref: "s9", own: true }] });
  expect(m.facts).toHaveLength(0);
});

test("drop takes a count, a keep, a share, or a load to walk with, and memory keeps each bag", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1, wood: 400, stone: 580 } } });
  const dropped = (args: Record<string, unknown>) => {
    const r = h.does("drop", args).result!;
    h.run(500);
    return r;
  };
  expect(dropped({ item: "wood", count: 50 }).data?.left).toEqual({ wood: 50 });
  expect(h.rt.belief.count("wood")).toBe(350);
  dropped({ item: "wood", keep: 100 });
  expect(h.rt.belief.count("wood")).toBe(100);
  dropped({ item: "wood", share: 0.5 });
  expect(h.rt.belief.count("wood")).toBe(50);
  expect(h.rt.belief.self?.status).toContain("overloaded");
  const walk = dropped({ item: "stone", until: "walk" });
  expect(walk.status).toBe("done");
  expect(h.rt.belief.self?.status).not.toContain("overloaded");
  expect(h.rt.belief.count("stone")).toBeGreaterThan(400);
  expect(dropped({ item: "wood", count: 1, share: 0.5 }).status).toBe("failed");
  expect(h.memory.all("drop").length).toBeGreaterThan(0);
});
