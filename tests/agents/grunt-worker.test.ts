// grunt/worker.ts on the mock world, rules only, no model.

import { expect, test } from "bun:test";
import { chosen, chooseTravel, Decider, goalMoment, needStatus, nextStage, priority, Progress } from "../../shared/autopilot/index.ts";
import { resolve, say, type Want } from "../../grunt/goals.ts";
import { Memory } from "../../grunt/memory.ts";
import { Worker } from "../../grunt/worker.ts";
import { type Scene, seededField } from "../../tools/grunt/scenes.ts";
import { gruntOn } from "../fixtures/grunt.ts";

type Grunt = Awaited<ReturnType<typeof gruntOn>>;
const worker = (h: Grunt) => h.rt.worker!;
/** Body steps the worker started, in order, as "skill" strings. */
const steps = (h: Grunt) => h.rt.trace.of("work").filter((r) => r.event === "step" && (r.step as { lane: string }).lane === "body").map((r) => (r.step as { skill: string }).skill);
const goalReports = (h: Grunt, event: string) => h.rt.reports.filter((r) => r.kind === "goal" && r.data?.event === event);
const set = (h: Grunt, want: Want) => worker(h).set(want, "director", undefined, h.world.t);
const thing = (h: Grunt, name: string) => [...h.world.things.values()].find((t) => t.name === name || t.type === name)!;

const camp: Scene = {
  me: { x: 0, z: 0, items: { stone_pick: 1, stone_hatchet: 1 }, hold: "stone_pick" },
  things: [{ type: "forge", x: 4, z: 0 }, { type: "storage_box", x: -4, z: 0 }, { type: "rock", name: "metal_rock", x: 0, z: -20 }, { type: "tree", x: 10, z: -10 }],
};

test("ore the survivor dropped is looted first, and the ingots get made", async () => {
  const h = await gruntOn(camp, { independent: true });
  h.world.place("container", "bag", 20, 20, { slots: [{ slot: 0, item: "ore", count: 40 }] });
  h.memory.dropped(20, 20, { ore: 40 });
  set(h, { kind: "have", items: { ingot: 2 } });
  h.run(180_000, () => goalReports(h, "met").length > 0);
  expect(h.world.count("ingot")).toBeGreaterThanOrEqual(2);
  const done = steps(h);
  // It opens the box and the forge it has not opened yet, then takes the dropped ore.
  expect(done.filter((s) => s !== "peek")[0]).toBe("loot");
  expect(done.slice(0, done.indexOf("light"))).not.toContain("explore");
  expect(goalReports(h, "met")).toHaveLength(1);
});

test("with no ore source known, the worker explores, finds the metal rock and remembers it", async () => {
  const h = await gruntOn({ me: camp.me, things: [{ type: "storage_box", x: -4, z: 0 }, { type: "rock", name: "metal_rock", x: 0, z: -170 }] }, { independent: true });
  set(h, { kind: "have", items: { ore: 8 } });
  h.run(300_000, () => goalReports(h, "met").length > 0);
  // Let the harvest task close, so memory records its yield.
  h.run(2000);
  expect(h.world.count("ore")).toBeGreaterThanOrEqual(8);
  expect(steps(h).slice(0, 2)).toEqual(["peek", "explore"]);
  expect(h.memory.sources("ore")[0]).toMatchObject({ name: "metal_rock", sure: true });
});

test("a box that refuses is tried once, and the other box gets the delivery", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { wood: 60, thatch: 20 } }, things: [{ type: "storage_box", x: 3, z: 0, name: "Small box", refusing: true }, { type: "storage_box", x: 9, z: 0, name: "Large box" }] }, { independent: true });
  set(h, { kind: "stock", items: { wood: 60 } });
  h.run(120_000, () => goalReports(h, "met").length > 0);
  expect(goalReports(h, "met")).toHaveLength(1);
  expect(thing(h, "Large box").slots).toEqual([expect.objectContaining({ item: "wood", count: 60 })]);
  const small = thing(h, "Small box").id;
  const tries = () => h.rt.tasks.filter((t) => t.args.target === small || t.args.to === small).length;
  expect(tries()).toBe(1);
  // A second delivery inside the 10 minute ban goes straight to the large box.
  set(h, { kind: "stock", items: { thatch: 20 } });
  h.run(120_000, () => goalReports(h, "met").length > 1);
  expect(goalReports(h, "met")).toHaveLength(2);
  expect(tries()).toBe(1);
});

test("when every tribe box refuses, the goal is reported stuck once and the items stay in the bag", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { wood: 60 } }, things: [{ type: "storage_box", x: 3, z: 0, refusing: true }, { type: "storage_box", x: 9, z: 0, refusing: true }] }, { independent: true });
  const goal = set(h, { kind: "stock", items: { wood: 60 } });
  h.run(180_000);
  const stuck = goalReports(h, "stuck").filter((r) => r.data?.goal === goal.id);
  expect(stuck).toHaveLength(1);
  expect(stuck[0]!.text).toContain("every tribe store refused me");
  expect(h.world.count("wood")).toBe(60);
});

test("a Director errand cancels the worker's step, and the goal continues after it", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1 }, hold: "stone_hatchet" }, things: [{ type: "tree", x: 5, z: -5 }, { type: "tree", x: -6, z: 4 }, { type: "tree", x: 7, z: 6 }] }, { independent: true });
  set(h, { kind: "cleared", x: 0, z: 0, radius: 15 });
  h.run(3000, () => h.rt.current?.by === "worker");
  const first = h.rt.current!;
  expect(first.by).toBe("worker");
  const errand = h.rt.start("walk_to", { x: 0, z: 30 });
  expect(first.status).toBe("cancelled");
  h.run(60_000, () => errand.status !== "running");
  expect(errand.status).toBe("done");
  h.run(240_000, () => goalReports(h, "met").length > 0);
  expect(goalReports(h, "met")[0]!.text).toBe("done: clear 15 m around 0, 0");
  expect([...h.world.things.values()].filter((t) => t.type === "tree")).toHaveLength(0);
});

test("worker state and memory reload from JSON and give the same next step", async () => {
  const h = await gruntOn(camp, { independent: true });
  const goal = set(h, { kind: "have", items: { ingot: 2 } });
  h.run(20_000, () => h.world.count("ore") >= 4);
  const savedWorker = JSON.parse(JSON.stringify(worker(h).toJSON()));
  const savedMemory = JSON.parse(JSON.stringify(h.memory.toJSON()));
  const again = Worker.from(savedWorker), memory = Memory.from(savedMemory, () => h.world.t);
  expect(again.list.filter((c) => c.from === "director").map((c) => [c.id, say(c.want)])).toEqual([[goal.id, "have 2 ingot"]]);
  const view = (mem: Memory) => ({ b: h.rt.belief, mem, now: h.world.t, home: mem.home(), reserved: {}, held: {}, sites: {}, barred: () => false });
  const before = resolve(worker(h).list[0]!.want, view(h.memory)), after = resolve(again.list[0]!.want, view(memory));
  expect(after.body?.sig ?? after.wait?.why).toBe(before.body?.sig ?? before.wait?.why);
  expect(after.path).toEqual(before.path);
});

test("with no goal set and no model, the body is busy and side tasks run", async () => {
  const h = await gruntOn({ ...seededField(7, { boxes: true, forge: true }), me: { x: 0, z: 0 }, leveling: true }, { independent: true });
  let busy = 0, ticks = 0;
  for (let t = 0; t < 120_000; t += 100) {
    h.run(100);
    if (t < 3000) continue;
    ticks++;
    if (h.rt.current) busy++;
  }
  expect(busy / ticks).toBeGreaterThan(0.98);
  const side = h.rt.tasks.filter((t) => t.by === "worker" && ["craft", "level_up"].includes(t.skill));
  expect(side.length).toBeGreaterThan(0);
  expect(h.rt.trace.of("decision").some((d) => d.point === "goal.next")).toBe(true);
});

test("The worker checks storage before expanding the wooden home", async () => {
  const h = await gruntOn(camp, { independent: true });
  h.run(5000, () => h.rt.tasks.some(t => t.skill === "build"));
  const first = h.rt.tasks.find(t => t.skill === "build");
  expect(first?.args).toMatchObject({ blueprint: "first_store", tier: "wood", check: true });
  expect(worker(h).list.some(c => c.want.kind === "built" && c.want.tier === "stone")).toBe(false);
});

test("a side craft does not use items the running build needs", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_pick: 1, stone_hatchet: 1, stone: 125, flint: 5, hide: 65, fiber: 60, thatch: 30 } }, things: [{ type: "tree", x: 6, z: -6 }, { type: "storage_box", x: -4, z: 0 }] }, { independent: true });
  set(h, { kind: "built", what: "forge" });
  h.run(120_000, () => goalReports(h, "met").length > 0);
  expect(goalReports(h, "met")[0]?.text).toBe("done: build forge");
  expect(h.rt.tasks.filter((t) => t.skill === "build" && t.status === "blocked")).toHaveLength(0);
});

test("a survivor too heavy to harvest, with no usable box, drops bulk instead of retrying", async () => {
  // 580 of 600 weight: harvest refuses above 95%, but the survivor can still walk.
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1, stone: 580 }, hold: "stone_hatchet" }, things: [{ type: "tree", x: 5, z: -5 }, { type: "bush", x: -4, z: 3 }] }, { independent: true });
  set(h, { kind: "cleared", x: 0, z: 0, radius: 15 });
  h.run(60_000, () => goalReports(h, "met").length > 0);
  expect(h.rt.tasks.filter((t) => t.skill === "harvest" && t.result?.data?.reason === "weight").length).toBeLessThanOrEqual(1);
  expect(h.rt.tasks.some((t) => t.skill === "unload" && t.status === "done")).toBe(true);
  expect(goalReports(h, "met")).toHaveLength(1);
});

test("a stuck self-chosen goal is reported once, not re-added under new ids", async () => {
  // Far tribe pins the survivor cannot reach make clear goals that get stuck.
  const h = await gruntOn({ me: { x: 0, z: 0 }, things: [{ type: "storage_box", x: 3, z: 0 }], terrain: { bounds: [-30, -30, 30, 30], features: [] } }, { independent: true });
  for (let i = 0; i < 12; i++) h.rt.belief.marks.push({ id: `p${i}`, kind: "resource", x: 900 + i * 60, z: 900, label: "far", mine: false, shared: true } as never);
  h.run(120_000);
  const stuck = goalReports(h, "stuck").map((r) => String(r.data?.want));
  expect(stuck.length).toBe(new Set(stuck).size);
  expect(stuck.length).toBeLessThan(20);
});

test("an overloaded survivor that can drop nothing waits instead of retrying walks", async () => {
  // Overloaded by tools alone: unload keeps tools, so there is nothing it may drop.
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 610 } }, things: [{ type: "tree", x: 30, z: -30 }] }, { independent: true });
  set(h, { kind: "cleared", x: 30, z: -30, radius: 10 });
  h.run(120_000);
  const walks = h.rt.tasks.filter((t) => (t.skill === "walk_to" || t.skill === "travel") && t.result?.data?.reason === "weight");
  expect(walks.length).toBeLessThanOrEqual(2);
});

test("a base_4x4 built in thatch is rebuilt in wood at the same site", async () => {
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1, stone_pick: 1 } }, things: [
    { type: "storage_box", x: -4, z: 3, items: { wood: 3000, thatch: 1500, fiber: 1000, stone: 100, flint: 20 } },
    { type: "storage_box", x: -6, z: 3, items: { wood: 3000, thatch: 1500, fiber: 600 } },
    { type: "rock", x: 12, z: 12 }, { type: "tree", x: -12, z: 14 },
  ] }, { independent: true });
  const piece = (tier: string) => [...h.world.things.values()].filter((t) => t.piece?.form === "foundation" && t.piece.tier === tier);
  set(h, { kind: "built", what: "base_4x4", tier: "thatch" });
  // 53 pieces crafted at 5 s each, then placed.
  h.run(900_000, () => goalReports(h, "met").some((r) => r.data?.from === "director"));
  expect(piece("thatch")).toHaveLength(16);
  const at = piece("thatch").map((t) => `${Math.round(t.x)},${Math.round(t.z)}`).sort();
  set(h, { kind: "built", what: "base_4x4", tier: "wood" });
  h.run(1_800_000, () => goalReports(h, "met").filter((r) => r.data?.from === "director").length > 1);
  expect(goalReports(h, "met").filter((r) => r.data?.from === "director").map((r) => r.data?.want)).toEqual(["build base_4x4 in thatch", "build base_4x4 in wood"]);
  expect(piece("thatch")).toHaveLength(0);
  expect(piece("wood").map((t) => `${Math.round(t.x)},${Math.round(t.z)}`).sort()).toEqual(at);
});

test("a heavy survivor gathering the rest of a batch keeps the batch's stone", async () => {
  // 575 of 600 weight: the fiber cannot be picked until something goes, and the stone is the batch's.
  const h = await gruntOn({ me: { x: 0, z: 0, items: { stone_hatchet: 1, stone: 575 } }, things: [{ type: "bush", x: 4, z: 3 }, { type: "bush", x: -4, z: 5 }] }, { independent: true });
  set(h, { kind: "have", items: { stone: 575, fiber: 20 } });
  h.run(60_000);
  // Its stone is never dropped to make room, so it is never looted back.
  expect(h.rt.tasks.filter((t) => t.skill === "loot").length).toBe(0);
  expect(h.rt.tasks.filter((t) => t.skill === "unload").length).toBeLessThanOrEqual(2);
});

test("Survivors handle danger and critical needs before a heavy pack", () => {
  const s = { danger: true, critical: true, overloaded: true, needs: true, working: true };
  expect(priority(s)).toBe("flee");
  s.danger = false;
  expect(priority(s)).toBe("critical");
  s.critical = false;
  expect(priority(s)).toBe("unload");
  expect(needStatus(0.05, "critical")).toBe("critical");
  expect(needStatus(0.06, "critical")).toBeNull();
  expect(needStatus(0.45, "auto")).toBe("nearby");
  expect(needStatus(0.5, "auto")).toBeNull();
  expect(needStatus(0, "off")).toBeNull();
});

test("A survivor borrows only when the personal option costs over ten percent", () => {
  const tribe = { id: "griffin", seconds: 50 };
  const suit = { id: "suit", seconds: 55, personal: true };
  expect(chooseTravel([tribe, suit])).toBe("suit");
  expect(chooseTravel([{ ...suit, seconds: 56 }, tribe])).toBe("griffin");
  expect(chooseTravel([{ id: "broken", seconds: NaN }])).toBeUndefined();
});

test("A failed step waits longer each time until a measured gain resets it", () => {
  const p = new Progress();
  expect(p.start("wood", 0, 5)).toBe(true);
  p.cancel("wood");
  expect(p.start("wood", 1, 5)).toBe(true);
  expect(p.settle("wood", 1, 5, 5, "no wood arrived")).toBe(false);
  expect(p.start("wood", 60_000, 5)).toBe(false);
  expect(p.start("wood", 60_001, 5)).toBe(true);
  expect(p.settle("wood", 60_001, 5, 6, "lost wood")).toBe(false);
  expect(p.start("wood", 300_000, 5)).toBe(false);
  expect(p.start("wood", 300_001, 5)).toBe(true);
  expect(p.settle("wood", 300_002, 5, 4, "gathered")).toBe(true);
  expect(p.failure("wood")).toBeUndefined();
  expect(p.strike("wood", 300_003, "blocked")).toBe(1);
});

test("Jev drops expired and invented answers, then retries after backing off", () => {
  const q = goalMoment([{ key: "wood", when: "low wood" }, { key: "stone", when: "low stone" }],
    { has_tools: true, base: [], stores_low: [], next_base_step: null });
  let now = 0, choice = "wood";
  const d = new Decider(() => ({ goal: { type: "choice", choice, probabilities: { wood: 0.9, stone: 0.1 }, confidence: 0.8 } }),
    { clock: () => now, ttlMs: 50 });
  expect(chosen(d.answers(q), "goal")).toBe("wood");
  choice = "invented";
  expect(chosen(d.answers(q), "goal")).toBe("wood");
  now = 51;
  expect(d.answers(q)).toBeUndefined();
  choice = "stone";
  expect(d.answers(q)).toBeUndefined();
  expect(d.stats.calls).toBe(2);
  now += 2000;
  expect(chosen(d.answers(q), "goal")).toBeUndefined();
  expect(d.stats.calls).toBe(3);
});

test("An upgraded base adds a vault before the perimeter", () => {
  const opts = { upgrade: true, expand: true };
  expect(nextStage("stone", { ...opts, upgrade: false })).toBeUndefined();
  expect(nextStage("metal", opts)).toBe("vault");
  expect(nextStage("metal", { ...opts, vault: true })).toBe("compound");
  expect(nextStage("metal", { ...opts, vault: true, compound: true })).toBeUndefined();
});
