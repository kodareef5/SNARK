import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { freshBatch, type ProductionTask } from "../../server/ee/production.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { makePlanCommit, writePlanCommit } from "../../shared/net/plan.ts";
import { CMD_PLAN_COMMIT, CMD_SELECT } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { encodeBlueprint, makeBlueprint } from "../../shared/world/blueprint.ts";
import { toldHealth } from "../../shared/world/structures.ts";
import { cost, repairCostOf } from "../../shared/world/upkeep.ts";
import { pieceBook, placePieces, planGround } from "../../shared/world/plan.ts";
import { THATCH, WOOD, giveHammer, house, uploadParts } from "../fixtures/plans.ts";
import { homeBox } from "../fixtures/wood-run.ts";
import { camp, id, pos, put, until } from "../kit/kit.ts";

function workshop() {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!;
  const { items, fixtures } = h.host;
  const production = h.host.ee.work!.production!;
  const make = (name: string, amount = 1): ProductionTask => ({ mode: "make", item: id(name), amount, plan: 0 });
  const give = (name: string, n: number) => items.mint(me, id(name), n);
  const station = (name: string, dx = 2, owner = me.team) => {
    const kind = id(name);
    const ref = h.world.structs.add(kind, at.x + dx, at.y + h.reg.halfY[kind]!, at.z, 0, owner, 2000);
    return fixtures.ensure(ref);
  };
  const next = (task: ProductionTask) => production.next(c, task);
  return { h, me, ada, c, production, make, next, give, station, at, items };
}

test("a hand order gathers the shortage and counts only completed new units", () => {
  const { h, me, next, give, make, items } = workshop();
  const task = make("pick", 2);
  me.engrams.push(id("engram-pick"));
  give("pick", 1);
  give("wood", 2);
  give("stone", 2);
  give("thatch", 7);
  expect(next(task)).toMatchObject({ kind: "gather", material: "thatch", amount: 13, progress: 0 });
  give("thatch", 13);
  expect(next(task)).toMatchObject({ kind: "wait", progress: 0 });
  expect(next(task).kind).toBe("wait");
  // Both picks are in his hands' queue at once.
  expect(me.jobs).toHaveLength(1);
  expect(me.jobs[0]!.left).toBe(2);
  h.run(2200);
  expect(next(task)).toMatchObject({ kind: "wait", progress: 1 });
  expect(next(task).kind).toBe("wait");
  h.run(2200);
  expect(next(task)).toMatchObject({ kind: "done", progress: 2 });
  expect(items.inv(me).total(id("pick"))).toBe(3);
  expect(items.audit()).toEqual([]);
});

test("by hand he gathers for the whole batch before he makes the first of it", () => {
  const { me, next, give, make } = workshop();
  const task = make("pick", 2);
  me.engrams.push(id("engram-pick"));
  give("wood", 2);
  give("stone", 2);
  // Enough thatch for one pick, and two are wanted.
  give("thatch", 12);
  expect(next(task)).toMatchObject({ kind: "gather", material: "thatch", amount: 8 });
  give("thatch", 8);
  expect(next(task).kind).toBe("wait");
  expect(me.jobs[0]!.left).toBe(2);
});

test("a blueprint pays its recipe cost and survives making a locked item", () => {
  const { h, me, next, give, make, items } = workshop();
  const task = make("hatchet");
  expect(next(task).kind).toBe("blocked");
  items.mint(me, task.item, 1, 0, 0, -1, "", FLAG_BLUEPRINT);
  give("flint", 1);
  give("wood", 1);
  give("thatch", 10);
  expect(next(task).kind).toBe("wait");
  expect(me.jobs[0]?.bp).toBe(0);
  h.run(2200);
  expect(next(task).kind).toBe("done");
  expect(items.inv(me).blueprint(task.item, 0)).toBeGreaterThanOrEqual(0);
  expect(items.inv(me).total(task.item)).toBe(1);
});

test("the forge supplies a smithy and a saved job collects only its own output", () => {
  const { h, me, c, production, make, next, give, station, items } = workshop();
  const smithy = station("smithy"), forge = station("forge", -2);
  const task = make("pick_metal");
  me.engrams.push(id("engram-pick_metal"));
  give("wood", 2);
  give("hide", 10);
  expect(next(task).kind).toBe("wait");
  expect(next(task)).toMatchObject({ kind: "gather", material: "metal", amount: 2 });
  expect(c.open).toBe(0);
  give("ore", 2);
  expect(next(task).kind).toBe("wait");
  expect(next(task).kind).toBe("wait");
  expect(forge.fire).toBeTruthy();
  production.interrupt(c, task);
  expect(c.open).toBe(0);
  h.world.tick += 20 * TICK_RATE;
  expect(next(task)).toMatchObject({ kind: "wait", progress: 0 });
  expect(forge.fire).toBeNull();
  expect(items.inv(me).total(id("ingot"))).toBe(1);
  items.mint(smithy, task.item, 1, 2);
  for (let i = 0; i < 4; i++) expect(next(task).kind).toBe("wait");
  expect(smithy.jobs[0]?.by).toBe(me.pid);
  const saved = JSON.parse(JSON.stringify(task)) as ProductionTask;
  h.world.tick = smithy.jobs[0]!.doneAt;
  h.host.progression.due(smithy.pid, h.world.tick);
  expect(next(saved)).toMatchObject({ kind: "done", progress: 1 });
  expect(items.inv(me).total(task.item)).toBe(1);
  expect(items.inv(smithy).total(task.item)).toBe(1);
  expect(smithy.inv!.quality[smithy.inv!.item.indexOf(task.item)]).toBe(2);
  expect(items.audit()).toEqual([]);
});

test("a campfire cooks a meal and leaves the previous meal inside", () => {
  const { h, make, me, next, give, station, items } = workshop();
  const fire = station("campfire");
  const task = make("meat_cooked");
  items.mint(fire, task.item, 1);
  give("meat", 1);
  give("wood", 1);
  for (let i = 0; i < 3; i++) expect(next(task).kind).toBe("wait");
  expect(fire.fire).toBeTruthy();
  h.world.tick += h.reg.cookTicks[id("meat")]!;
  expect(next(task)).toMatchObject({ kind: "done", progress: 1 });
  expect(items.inv(fire).total(task.item)).toBe(1);
  expect(items.inv(me).total(task.item)).toBe(1);
  expect(items.audit()).toEqual([]);
});

test("a pantry run lights a batch, walks away and comes back for its meals", () => {
  const { h, c, ada, at, me, make, next, give, station, items, production } = workshop();
  const fire = station("campfire"), task = make("meat_cooked", 40), raw = id("meat");
  task.autopilot = true;
  items.mint(fire, task.item, 2);
  items.mint(fire, id("wood"), 3);
  give("meat", 40);
  give("wood", 25);
  const count = freshBatch({ world: h.world, items }, raw);
  expect(count).toBe(29);
  const ticks = h.reg.cookTicks[raw]! * count, fuel = Math.ceil(ticks / h.reg.fuelTicks[id("wood")]!);
  for (let i = 0; i < 2; i++) expect(next(task).kind).toBe("wait");
  expect(next(task)).toMatchObject({ kind: "wait", wake: h.world.tick + ticks });
  expect(task.pending).toMatchObject({ pid: fire.pid, count, total: count, fired: true });
  expect(items.inv(me).total(raw)).toBe(40 - count);
  expect(items.inv(me).total(id("wood"))).toBe(28 - fuel);
  production.interrupt(c, task);
  expect(c.open).toBe(0);
  put(h, ada, { ...at, x: at.x - 10 });
  h.world.tick += 2 * h.reg.cookTicks[raw]!;
  expect(next(task).kind).toBe("wait");
  expect(items.inv(fire).total(task.item)).toBe(4);
  expect(items.inv(me).total(task.item)).toBe(0);
  h.world.tick += ticks;
  expect(next(task).kind).toBe("go");
  expect(fire.fire).toBeNull();
  put(h, ada, at);
  expect(next(task)).toMatchObject({ kind: "done", progress: count });
  expect(items.inv(fire).total(task.item)).toBe(2);
  expect(items.inv(me).total(task.item)).toBe(count);
  expect(items.inv(me).total(id("charcoal"))).toBeGreaterThan(0);
  expect(next(task)).toMatchObject({ kind: "done", progress: count });
  expect(items.inv(me).total(task.item)).toBe(count);
  expect(items.audit()).toEqual([]);
});

test("a campfire uses the wood on hand and stays ready for another batch", () => {
  const { h, me, make, next, give, station, items } = workshop();
  const fire = station("campfire");
  give("meat", 6);
  for (const left of [6, 3]) {
    const task = make("meat_cooked", left);
    task.autopilot = true;
    give("wood", 2);
    for (let i = 0; i < 4 && !task.pending; i++) expect(next(task).kind).toBe("wait");
    expect(task.pending?.count).toBe(3);
    h.world.tick += 60 * TICK_RATE;
    expect(next(task)).toMatchObject({ kind: "done", progress: 3 });
    expect(items.inv(fire).used()).toBe(0);
  }
  expect(items.inv(me).total(id("meat_cooked"))).toBe(6);
  expect(items.audit()).toEqual([]);
});

test("a pantry run draws the missing ingredients from approved storage", () => {
  const { h, me, make, next, give, station, items } = workshop();
  const fire = station("campfire"), box = station("storage_box", -2), task = make("meat_cooked", 6);
  task.autopilot = true;
  task.home = box.pid;
  items.mint(box, id("meat"), 20);
  items.mint(box, id("wood"), 20);
  give("meat", 1);
  for (let i = 0; i < 8 && !task.pending; i++) expect(next(task).kind).toBe("wait");
  expect(task.pending?.count).toBe(6);
  expect(items.inv(box).total(id("meat"))).toBe(15);
  expect(items.inv(box).total(id("wood"))).toBe(16);
  h.world.tick += 120 * TICK_RATE;
  expect(next(task)).toMatchObject({ kind: "done", progress: 6 });
  expect(items.inv(me).total(task.item)).toBe(6);
  expect(items.inv(fire).total(task.item)).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("an old piece spoiling during cooking shortens the pantry delivery", () => {
  const { h, me, make, next, give, station, items } = workshop();
  const fire = station("campfire"), task = make("meat_cooked", 6);
  task.autopilot = true;
  items.mint(fire, task.item, 2);
  give("meat", 6);
  h.world.tick += items.table.spoilTicks[id("meat")]! - TICK_RATE;
  give("wood", 4);
  for (let i = 0; i < 4 && !task.pending; i++) expect(next(task).kind).toBe("wait");
  h.world.tick += 120 * TICK_RATE;
  expect(next(task)).toMatchObject({ kind: "done", progress: 5 });
  expect(items.inv(me).total(task.item)).toBe(5);
  expect(items.inv(fire).total(task.item)).toBe(2);
  expect(items.inv(fire).total(id("spoiled_meat"))).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("campfire waste leaves room for the next load", () => {
  const { h, me, make, next, give, station, items } = workshop();
  const fire = station("campfire"), task = make("meat_cooked", 6);
  task.autopilot = true;
  give("meat", 6);
  h.world.tick += items.table.spoilTicks[id("meat")]! - 101 * TICK_RATE;
  give("wood", 4);
  for (let i = 0; i < 4 && !task.pending; i++) expect(next(task).kind).toBe("wait");
  h.world.tick += 130 * TICK_RATE;
  expect(next(task)).toMatchObject({ kind: "done", progress: 5 });
  expect(items.inv(fire).used()).toBe(0);
  expect(items.inv(me).total(id("spoiled_meat"))).toBe(1);
  expect(items.audit()).toEqual([]);
});

test("a crowded campfire takes neither fuel nor meat without output space", () => {
  const { me, make, next, give, station, items } = workshop();
  const fire = station("campfire"), task = make("meat_cooked", 6);
  task.autopilot = true;
  items.mint(fire, id("stone"), 1);
  give("meat", 6);
  give("wood", 4);
  expect(next(task).kind).toBe("blocked");
  expect(items.inv(me).total(id("meat"))).toBe(6);
  expect(items.inv(me).total(id("wood"))).toBe(4);
  expect(items.inv(fire).used()).toBe(1);
  expect(items.audit()).toEqual([]);
});

test("a pantry run leaves another cook's burning batch alone", () => {
  const { h, me, next, give, make, station, items } = workshop();
  const fire = station("campfire"), task = make("meat_cooked", 4);
  task.autopilot = true;
  items.mint(fire, id("wood"), 4);
  items.mint(fire, id("meat"), 3);
  h.host.stations.toggle(fire.at);
  give("meat", 4);
  give("wood", 4);
  expect(next(task).kind).toBe("blocked");
  expect(items.inv(me).total(id("meat"))).toBe(4);
  h.world.tick += 60 * TICK_RATE;
  expect(items.inv(fire).total(task.item)).toBe(3);
  expect(fire.fire).toBeTruthy();
  expect(items.audit()).toEqual([]);
});

test("a named home supplies a shortage and a stranger's station stays untouched", () => {
  const { me, make, next, station, items } = workshop();
  const box = station("storage_box"), forge = station("forge", -2, me.team + 7);
  const task = make("hatchet");
  me.engrams.push(id("engram-hatchet"));
  items.mint(box, id("flint"), 20);
  task.home = box.pid;
  // He goes out for what no box holds before he takes the rest from home.
  let step = next(task);
  expect(step).toMatchObject({ kind: "gather", material: "wood" });
  for (; step.kind === "gather"; step = next(task)) items.mint(me, id(step.material), step.amount);
  expect(step.kind).toBe("wait");
  expect(items.inv(box).total(id("flint"))).toBe(19);
  expect(next(make("ingot")).kind).toBe("blocked");
  expect(forge.inv).toBeNull();
  expect(items.audit()).toEqual([]);
});

test("for a packful he gathers what the box lacks before he takes, and keeps the whole load", () => {
  const { me, make, next, station, items } = workshop();
  const box = station("storage_box"), flint = id("flint"), task = make("hatchet", 4);
  me.engrams.push(id("engram-hatchet"));
  items.mint(box, flint, 2);
  task.home = box.pid;
  const gathered = new Map<string, number>();
  let step = next(task);
  for (; step.kind === "gather"; step = next(task)) {
    const load = step.keep.find(n => n.item === flint)!.count;
    // He goes out for the load less what the box holds. A full pack then has nothing of it to store as spare.
    if (step.material === "flint") expect(step.amount).toBe(load - 2);
    gathered.set(step.material, step.amount);
    items.mint(me, id(step.material), step.amount);
  }
  // Back with the load he takes what the box holds, and queues all four.
  for (let i = 0; i < 6 && !me.jobs.length; i++) step = next(task);
  expect([gathered.has("flint"), step.kind, items.inv(box).total(flint), me.jobs[0]?.left]).toEqual([true, "wait", 0, 4]);
  expect(items.audit()).toEqual([]);
});

function commitPlan({ h, ada, at }: ReturnType<typeof workshop>, width = 2, depth = 1, floors = 0) {
  const book = pieceBook(h.reg);
  const bp = makeBlueprint("Pad", "ada", "", house(h.reg, width, depth, floors, floors ? WOOD : THATCH));
  const encoded = encodeBlueprint(bp, book.forms), placed = placePieces(book, bp, false, 0, [0, 0, 0, 0], 0);
  if (!encoded.ok || !placed.ok) throw new Error("invalid pad");
  const commit = makePlanCommit();
  expect(planGround((x, z) => h.world.hf.heightAt(x, z), h.reg, h.reg.forms, placed.placed, at.x + 7, at.z, 0, 0, commit)).toBe(true);
  giveHammer(h, ada);
  ada.command(CMD_SELECT, (w) => w.u8(7));
  h.run(200);
  uploadParts(h, ada, encoded.bytes);
  ada.command(CMD_PLAN_COMMIT, (w) => writePlanCommit(w, commit));
  h.run(400);
  const plan = [...h.host.plans.byId.values()][0]!;
  return plan;
}

test("the builder walks toward a plan while crafting its first piece", () => {
  const shop = workshop(), plan = commitPlan(shop, 1);
  const { h, ada, me, at, give } = shop;
  me.engrams.push(id("engram-piece_foundation_thatch"));
  give("thatch", 20);
  give("wood", 6);
  give("fiber", 15);
  put(h, ada, { x: at.x - 52, z: at.z });
  h.say(ada, "ee build " + plan.id);
  expect(until(h, () => !!me.jobs.length && pos(h, ada).x > at.x - 50, 4)).toBe(true);
  expect(until(h, () => !me.own(EE).leading, 20)).toBe(true);
  expect(plan.left).toBe(0);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a tribe plan consumes one real piece per fill and ends at the last cell", () => {
  const shop = workshop(), plan = commitPlan(shop);
  const { h, me, next, give, items } = shop;
  expect(plan.left).toBe(2);
  const task: ProductionTask = { mode: "build", item: 0, amount: 2, plan: plan.id };
  give("piece_foundation_thatch", 1);
  const team = me.team;
  me.team++;
  expect(next(task).kind).toBe("blocked");
  me.team = team;
  expect(next(task)).toMatchObject({ kind: "wait", progress: 1 });
  expect(plan.left).toBe(1);
  expect(items.inv(me).total(id("piece_foundation_thatch"))).toBe(0);
  me.engrams.push(id("engram-piece_foundation_thatch"));
  expect(next(task)).toMatchObject({ kind: "gather", material: "thatch", amount: 20 });
  give("thatch", 20);
  give("wood", 6);
  give("fiber", 15);
  expect(next(task).kind).toBe("wait");
  h.world.tick = me.jobs[0]!.doneAt;
  h.host.progression.due(me.pid, h.world.tick);
  expect(next(task)).toMatchObject({ kind: "wait", progress: 1 });
  expect(next(task)).toMatchObject({ kind: "done", progress: 2 });
  expect(h.host.plans.byId.has(plan.id)).toBe(false);
  expect(items.audit()).toEqual([]);
});

test("an approved box accepts exact counts and refuses transfers after capture", () => {
  const { c, make, production, station, give, h, me, items } = workshop();
  const box = station("storage_box"), task = make("wood");
  give("wood", 12);
  expect(production.store(c, task, box.pid, task.item, 0).kind).toBe("done");
  expect(c.open).toBe(box.pid);
  expect(production.store(c, task, box.pid, task.item, 9).kind).toBe("wait");
  expect(production.stocked(c, box.pid, task.item)).toBe(9);
  expect(items.inv(me).total(task.item)).toBe(3);
  h.world.structs.chunks[box.at >>> 16]!.owner[box.at & 0xffff] = me.team + 1;
  expect(production.stocked(c, box.pid, task.item)).toBeNull();
  expect(production.store(c, task, box.pid, task.item, 1, true).kind).toBe("blocked");
  expect(items.inv(me).total(task.item)).toBe(3);
  production.interrupt(c, task);
  expect(c.open).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("repairs pay the menu cost, respect cooldown and spare foreign structures", () => {
  const { h, me, station, give, next, items } = workshop();
  const box = station("storage_box"), other = station("storage_box", -1, me.team + 1);
  const task: ProductionTask = { mode: "repair", item: 0, plan: 0, amount: 0 };
  const kind = box.kind, hp = h.reg.maxHp[kind]!;
  for (const ref of [box.at, other.at]) {
    h.world.structs.mend(ref, hp);
    h.world.structs.damage(ref, Math.round(hp / 2), h.world.tick);
    h.host.build.hurt(ref, h.world.tick);
  }
  expect(next(task).kind).toBe("gather");
  const table = h.world.structs.chunks[box.at >>> 16]!;
  expect(repairCostOf(h.reg, kind, toldHealth(table.hp[box.at & 0xffff]!, hp))).toBe(true);
  for (let i = 0; i < cost.n; i++) give(h.reg.ids[cost.item[i]!]!, cost.count[i]!);
  expect(next(task).kind).toBe("blocked");
  h.world.tick += 181 * TICK_RATE;
  expect(next(task)).toMatchObject({ kind: "wait", progress: 1 });
  expect(table.hp[box.at & 0xffff]).toBe(hp);
  expect(next(task).kind).toBe("done");
  expect(h.host.build.repaired).toBe(1);
  for (let i = 0; i < cost.n; i++) expect(items.inv(me).total(cost.item[i]!)).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("a player order uses a station, collects a batch and returns control", () => {
  const { h, ada, c, me, station, give, items } = workshop();
  const mortar = station("mortar");
  me.engrams.push(id("engram-sparkpowder"));
  give("flint", 2);
  give("stone", 1);
  h.say(ada, "ee make 2 sparkpowder");
  expect(h.host.led.has(c)).toBe(true);
  h.run(2500);
  expect(items.inv(me).total(id("sparkpowder"))).toBe(2);
  expect(items.inv(mortar).total(id("sparkpowder"))).toBe(0);
  expect([c.open, h.host.led.has(c), h.host.ee.state(c)?.queue]).toEqual([0, false, []]);
  expect(items.audit()).toEqual([]);
});

test("a player order walks to the home box and takes only the recipe shortfall", () => {
  const { h, ada, c, me, give, items, at } = workshop();
  const { box } = homeBox(h, ada, { x: at.x, z: at.z + 3 });
  me.engrams.push(id("engram-pick"));
  items.mint(box, id("thatch"), 20);
  give("thatch", 3);
  give("wood", 1);
  give("stone", 1);
  h.say(ada, "ee make 1 pick");
  expect(h.host.led.has(c)).toBe(true);
  h.run(3800);
  expect(items.inv(box).total(id("thatch"))).toBe(13);
  expect(items.inv(me).total(id("pick"))).toBe(1);
  expect([c.open, h.host.led.has(c), h.host.ee.state(c)?.queue]).toEqual([0, false, []]);
  expect(items.audit()).toEqual([]);
});

test("the fabricator runs a second unit on the same gasoline", () => {
  const { h, me, station, give, make, next, items } = workshop();
  const fab = station("fabricator");
  const task = make("electronics", 2);
  me.engrams.push(id("engram-electronics"));
  give("gasoline", 1);
  give("ingot", 2);
  give("silica_pearls", 6);
  for (let unit = 1; unit <= 2; unit++) {
    for (let i = 0; i < 5 && !task.pending; i++) expect(next(task).kind).toBe("wait");
    expect(fab.jobs[0]?.by).toBe(me.pid);
    h.world.tick = fab.jobs[0]!.doneAt;
    h.host.progression.due(fab.pid, h.world.tick);
    expect(next(task)).toMatchObject({ kind: unit === 1 ? "wait" : "done", progress: unit });
  }
  expect(fab.fire).toBeNull();
  expect(items.inv(me).total(id("electronics"))).toBe(2);
  expect(items.audit()).toEqual([]);
});

test("Only an active lead can transfer through a wall within the server radius", () => {
  const { h, me, c, ada, at, station, items, make, production, give } = workshop();
  const box = station("storage_box", 6), { stores } = h.host.jobs;
  const wall = id("wall_wood");
  h.world.structs.add(wall, at.x + 3, at.y + 1.5, at.z, 16384, me.team, 1000);
  const task = make("wood");
  give("wood", 9);
  expect(stores.reached(c, box)).toBe(false);
  h.say(ada, `ee walk ${at.x} ${at.z - 30}`);
  expect(stores.reached(c, box)).toBe(true);
  expect(production.store(c, task, box.pid, task.item, 3).kind).toBe("wait");
  expect([c.open, items.inv(box).total(task.item)]).toEqual([0, 3]);
  h.say(ada, "setting SirEEStorageReach 4");
  expect(stores.reached(c, box)).toBe(false);
  expect(production.store(c, task, box.pid, task.item, 3).kind).toBe("go");
  h.say(ada, "setting SirEEStorageReach 8");
  h.say(ada, "ee stop");
  expect(stores.reached(c, box)).toBe(false);
  expect([items.inv(box).total(task.item), items.inv(me).total(task.item), items.audit()]).toEqual([3, 6, []]);
  h.host.shutdown();
});

test("On a lead he loads, lights and empties a forge behind a wall from where he stands", () => {
  const { h, me, c, ada, at, station, items, make, next, give } = workshop();
  const forge = station("forge", 4);
  h.world.structs.add(id("wall_wood"), at.x + 2, at.y + 1.5, at.z, 16384, me.team, 1000);
  const task = make("ingot");
  give("wood", 5);
  give("ore", 2);
  // With no reach he walks up to it, as a player does.
  h.say(ada, `ee walk ${at.x} ${at.z - 30}`);
  h.say(ada, "setting SirEEStorageReach 0");
  expect(next(task)).toMatchObject({ kind: "go", reach: 2.2 });
  h.say(ada, "setting SirEEStorageReach 8");
  const steps = [];
  for (let i = 0; i < 6 && !task.pending; i++) steps.push(next(task).kind);
  expect(new Set(steps)).toEqual(new Set(["wait"]));
  expect([!!forge.fire, c.open]).toEqual([true, 0]);
  for (let i = 0; i < 60 && task.made !== 1; i++) {
    h.run(1000);
    // He paces past the forge while it burns.
    h.say(ada, `ee walk ${at.x} ${at.z + (i % 2 ? -5 : 5)}`);
    if (Math.hypot(h.world.ents.x[c.ent]! - forge.x, h.world.ents.z[c.ent]! - forge.z) < 7.5) next(task);
  }
  expect([task.made, items.inv(me).total(id("ingot")), c.open]).toEqual([1, 1, 0]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("He works no station of another tribe from a distance, nor past his reach", () => {
  const { h, me, c, ada, at, station } = workshop();
  const { stores } = h.host.jobs, near = station("forge", 5), far = station("forge", 14), foreign = station("smithy", -5, me.team + 1);
  expect(stores.works(c, near)).toBe(false);
  h.say(ada, `ee walk ${at.x} ${at.z - 30}`);
  expect([near, far, foreign].map(s => stores.works(c, s))).toEqual([true, false, false]);
  expect(stores.light(c, foreign)).not.toBe(0);
  h.host.shutdown();
});

test("The fullest matching stack wins over a nearer box and foreign storage", () => {
  const { h, me, c, station, items } = workshop();
  const close = station("storage_box", 4), far = station("storage_box", 20);
  const foreign = station("storage_box", 9, me.team + 1);
  foreign.lock = 2;
  station("ammo_box", 12);
  station("storage_box", 45);
  const item = id("wood");
  items.mint(close, item, 5);
  items.mint(far, item, 85);
  items.mint(foreign, item, 99);
  const boxes = () => h.host.jobs.stores.list(c, undefined, item).map(b => b.pid);
  expect(boxes()).toEqual([far.pid, close.pid]);
  items.mint(far, item, 15);
  expect(boxes()).toEqual([close.pid, far.pid]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a powered Tek Forge fills a short order at its own yield without fuel", () => {
  const { h, me, c, next, give, make, station, items, production, at } = workshop();
  try {
    const forge = station("forge_tek"), regular = station("forge", -2), gen = station("tek_generator", 6);
    h.host.devices.placed(me.pid, forge.at);
    const task = make("ingot", 22);
    expect(production.stationFor(c, at, task.item)?.pid).toBe(regular.pid);
    items.mint(gen, id("element"), 1);
    expect(h.host.stations.toggle(gen.at)).toBe(0);
    h.run(200);
    expect(production.stationFor(c, at, task.item)?.pid).toBe(forge.pid);
    give("ore", 22);
    for (let i = 0; i < 6 && !task.pending; i++) expect(next(task).kind).toBe("wait");
    expect(task.pending).toMatchObject({ pid: forge.pid, count: 22, until: h.world.tick + 25 * TICK_RATE });
    h.world.tick += 10 * TICK_RATE;
    expect(next(task).kind).toBe("done");
    expect(items.inv(me).total(task.item)).toBe(22);
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("a player order uses an available industrial forge and reuses its fuel for the short final load", () => {
  const { h, me, c, next, give, make, station, items, production, at } = workshop();
  const forge = station("forge_industrial"), regular = station("forge", -1.5), task = make("ingot", 23);
  expect(production.stationFor(c, at, task.item)?.pid).toBe(regular.pid);
  give("gasoline", 1);
  give("ore", 46);
  items.mint(forge, task.item, 4);
  for (const count of [20, 3]) {
    for (let i = 0; i < 6 && !task.pending; i++) expect(next(task).kind).toBe("wait");
    expect(task.pending).toMatchObject({ pid: forge.pid, fired: true, count, until: h.world.tick + 35 * TICK_RATE });
    h.world.tick += 20 * TICK_RATE;
    expect(next(task).kind).toBe(count === 20 ? "wait" : "done");
  }
  expect([items.inv(me).total(task.item), items.inv(forge).total(task.item), forge.fire]).toEqual([23, 4, null]);
  expect(items.audit()).toEqual([]);
});

test("a gasoline order needs starter fuel and credits the full batch after ignition", () => {
  const { h, me, next, give, make, station, items } = workshop();
  const forge = station("forge_industrial"), task = make("gasoline", 100);
  give("oil", 120);
  give("hide", 100);
  expect(next(task)).toMatchObject({ kind: "blocked", words: expect.stringMatching(/gasoline/i) });
  give("gasoline", 1);
  for (let i = 0; i < 8 && !task.pending; i++) expect(next(task).kind).toBe("wait");
  expect(task.pending).toMatchObject({ pid: forge.pid, count: 100, before: 0, until: h.world.tick + 35 * TICK_RATE });
  h.world.tick += 10 * TICK_RATE;
  expect(next(task).kind).toBe("wait");
  h.world.tick += 10 * TICK_RATE;
  expect(next(task)).toMatchObject({ kind: "done", progress: 100 });
  expect(items.inv(me).total(task.item)).toBe(100);
  expect(items.audit()).toEqual([]);
});

test("a gasoline order preserves the stock left after the next can starts burning", () => {
  const { h, me, next, give, make, station, items } = workshop();
  const forge = station("forge_industrial"), task = make("gasoline", 5);
  items.mint(forge, task.item, 3);
  h.host.stations.toggle(forge.at);
  h.world.tick += 895 * TICK_RATE;
  give("oil", 6);
  give("hide", 5);
  for (let i = 0; i < 6 && !task.pending; i++) expect(next(task).kind).toBe("wait");
  expect(task.pending).toMatchObject({ count: 5, before: 1, lit: false });
  h.world.tick += 20 * TICK_RATE;
  expect(next(task)).toMatchObject({ kind: "done", progress: 5 });
  expect([items.inv(me).total(task.item), items.inv(forge).total(task.item), !!forge.fire]).toEqual([5, 1, true]);
  expect(items.audit()).toEqual([]);
});

test("the forge smelts all the ore he holds, and a shortage is mined by the packful", () => {
  const { me, next, give, make, station, items } = workshop();
  station("forge");
  const task = make("ingot", 1);
  task.autopilot = true;
  give("wood", 20);
  // One ingot is asked for and he holds the ore for five.
  give("ore", 10);
  for (let i = 0; i < 4 && !task.pending; i++) expect(next(task).kind).toBe("wait");
  expect(task.pending?.count).toBe(5);
  expect(items.inv(me).total(id("ore"))).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("with too little ore for an order he mines far more than it lacks", () => {
  const { next, give, make, station } = workshop();
  station("forge");
  const task = make("ingot", 2);
  task.autopilot = true;
  give("wood", 20);
  give("ore", 1);
  // He loads the fuel and the ore he has, then goes for ore.
  const step = [next(task), next(task), next(task)].find(s => s.kind === "gather");
  expect((step as { amount: number } | undefined)?.amount).toBeGreaterThan(10);
});

test("an automatic forge run pays for the whole batch and leaves old ingots", () => {
  const { h, me, next, give, make, station, items } = workshop();
  const forge = station("forge"), task = make("ingot", 4);
  task.autopilot = true;
  give("wood", 3);
  give("ore", 8);
  items.mint(forge, task.item, 3);
  task.noProcess = true;
  expect(next(task)).toMatchObject({ kind: "blocked" });
  expect(items.inv(me).total(id("ore"))).toBe(8);
  expect(forge.fire).toBeNull();
  task.noProcess = false;
  for (let i = 0; i < 4 && !task.pending; i++) expect(next(task).kind).toBe("wait");
  expect(task.pending?.count).toBe(4);
  h.world.tick += 80 * TICK_RATE;
  expect(next(task)).toMatchObject({ kind: "done", progress: 4 });
  expect(items.inv(me).total(task.item)).toBe(4);
  expect(items.inv(forge).total(task.item)).toBe(3);
  expect(items.inv(forge).total(id("ore"))).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("automatic processing requests only animal supplies missing from stock", () => {
  const { me, next, give, make, station, items } = workshop();
  station("mortar");
  const box = station("storage_box", -2), task = make("paste", 3);
  me.engrams.push(id("engram-paste"));
  give("chitin", 2);
  items.mint(box, id("chitin"), 4);
  expect(next(task).kind).toBe("gather");
  task.autopilot = true;
  expect(next(task)).toMatchObject({ kind: "supply", item: id("chitin"), amount: 6 });
  expect(items.inv(box).total(id("chitin"))).toBe(4);
  expect(items.audit()).toEqual([]);
});

test("disabling construction leaves the station kit in the pack", () => {
  const { me, at, next, give, make, items } = workshop();
  me.own(EE).site = { tier: "metal", progressive: true, finished: "stone", boxes: [], x: at.x, z: at.z };
  give("piece_forge", 1);
  const task = make("ingot");
  task.autopilot = task.noBuild = true;
  expect(next(task)).toMatchObject({ kind: "blocked" });
  expect(items.inv(me).total(id("piece_forge"))).toBe(1);
  expect(items.audit()).toEqual([]);
});
