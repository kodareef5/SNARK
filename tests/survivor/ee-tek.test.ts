// Sir. EE builds and stocks the Tek workshop.
import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { goals } from "../../server/ee/goals.ts";
import { Homestead, type HomeSite } from "../../server/ee/homestead.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import type { Works } from "../../server/ee/projects.ts";
import { DEDICATED_SLOTS } from "../../server/ee/storage.ts";
import { baseLayout } from "../../shared/autopilot/base.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { stackOf } from "../../shared/sim/items.ts";
import { at as lattice, grid, METAL, raise } from "../fixtures/plans.ts";
import { woods } from "../fixtures/wood-run.ts";
import { camp, id, put, until } from "../kit/kit.ts";

/** His home box, and boxes of any kind beside it, each in a frame of its own. */
function home() {
  const run = woods({ off: 8 });
  const { h, me, st, box } = run, { items, fixtures } = h.host, { structs } = h.world;
  const boxes = st.boxes = [box.pid], works: Works[] = [];
  st.site = { tier: "metal", finished: "metal", x: box.x, z: box.z, boxes, works, fr: structs.frames.make(0, 0, 0, 0, me.team).gid };
  const place = (name: string, dx: number, dz = 0) => {
    const kind = id(name), x = box.x + dx, z = box.z + dz;
    const frame = structs.frames.make(0, 0, 0, 0, me.team);
    const ref = structs.add(kind, x, h.world.hf.heightAt(x, z) + h.reg.halfY[kind]!, z, 0, me.team, 2000);
    if (ref < 0) throw new Error(`no room for a ${name} at ${x}, ${z}`);
    structs.putOnDeck(ref, frame);
    const store = fixtures.ensure(ref);
    boxes.push(store.pid);
    return store;
  };
  const task: ProductionTask = { mode: "make", item: id("pick"), plan: 0, amount: 1, autopilot: true, home: box.pid, stores: boxes, anchor: box };
  return { ...run, place, task, items, stores: h.host.jobs.stores, production: h.host.ee.work!.production };
}

test("A Tek vault stores anything and dedicated storage takes one bulk good", () => {
  const { h, c, box, items, place, stores, production, task } = home();
  const stone = id("stone"), wood = id("wood"), fiber = id("fiber"), { table } = items;
  const chest = place("storage_large", 4), safe = place("tek_vault", -4), only = place("tek_dedicated_storage", 0, 4);
  expect(stores.isVault(safe.kind)).toBe(true);
  expect(stores.isVault(chest.kind)).toBe(false);
  expect(stores.isDedicated(only.kind)).toBe(true);
  // A little of everything: no thing fills enough of the boxes to be given eighteen hundred slots.
  items.mint(chest, stone, stackOf(stone, 0, table) * (DEDICATED_SLOTS - 1));
  items.mint(chest, wood, stackOf(wood, 0, table) * 3);
  h.run(1100);
  expect(stores.claims(c).size).toBe(0);
  expect(stores.delivery(c, [box, chest, safe, only], fiber, 10)).not.toContain(only);
  expect(stores.list(c, box, fiber)).not.toContain(only);
  // One stack more and stone has it. Stone goes into it before the vault; nothing else goes in at all.
  items.mint(box, stone, stackOf(stone, 0, table));
  h.run(1100);
  expect([...stores.claims(c)]).toEqual([[only.pid, stone]]);
  expect(stores.delivery(c, [box, chest, safe, only], stone, 500)[0]).toBe(only);
  expect(stores.delivery(c, [box, chest, safe, only], wood, 500)).not.toContain(only);
  expect(stores.list(c, box, wood)).not.toContain(only);
  expect(production.inventory(c, { ...task, autopilot: false }, fiber).pid).not.toBe(only.pid);
  // Locked to stone by what went in, it stays stone's while it has room.
  items.mint(only, stone, 1);
  h.run(1100);
  expect(stores.claims(c).size).toBe(0);
  expect(stores.list(c, box, stone)).toContain(only);
  expect(stores.list(c, box, wood)).not.toContain(only);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("He consolidates bulk goods in batches and leaves workshop supplies alone", () => {
  const { h, ada, c, box, st, items, place, stores, production, task } = home();
  const stone = id("stone"), { table } = items, stack = stackOf(stone, 0, table);
  const chest = place("storage_large", 4), other = place("storage_large", -4), only = place("tek_dedicated_storage", 0, 4);
  items.mint(chest, stone, stack * DEDICATED_SLOTS);
  items.mint(other, stone, stack * 6);
  const plan = () => production.industry.plan(c, box, true);
  const move = stores.overflow(c, [box, chest, other, only], plan().loose, () => true);
  // Stone is heavy: what he carries in one walk, whole stacks of it, and no more than four.
  expect(move && [move.from.pid, move.to.pid, move.item, move.count % stack]).toEqual([chest.pid, only.pid, stone, 0]);
  expect(move!.count).toBeGreaterThanOrEqual(stack);
  expect(move!.count).toBeLessThanOrEqual(4 * stack);
  // The foundry's shelves feed its forge: what is on them stays.
  st.site!.works = [{ key: "foundry", x: chest.x, z: chest.z, ox: 0, oy: 0, oz: 0, yaw: 0, fr: h.world.structs.deck.at(chest.at)!.fr, fit: 1, shell: true, done: true }];
  const workshop = stores.overflow(c, [box, chest, other, only], plan().loose, () => true);
  expect(workshop?.from.pid).toBe(other.pid);
  st.site!.works = [];
  const run: ProductionTask = { ...task, mode: "works", item: id("ingot") };
  // A stack a walk for this new survivor: twenty-six of them, each to the chest and back.
  for (let i = 0; i < 200 && items.inv(only).total(stone) < stack * (DEDICATED_SLOTS + 6); i++) {
    const step = production.next(c, run);
    if (step.kind === "go") put(h, ada, { x: step.x, z: step.z - 1.5 });
    h.run(200);
  }
  expect(items.inv(only).total(stone)).toBe(stack * (DEDICATED_SLOTS + 6));
  expect(items.inv(chest).total(stone) + items.inv(other).total(stone)).toBe(0);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

/** A finished metal house of the ladder, raised whole, his box by it and a chest in the yard. */
function house() {
  const { h, ada, at, me } = camp({ host: { startingCreatures: 0 }, rules: { PlayerCharacterWaterDrainMultiplier: 0, PlayerCharacterFoodDrainMultiplier: 0 } });
  const { fixtures, build, items, progression } = h.host, { structs } = h.world;
  const old = baseLayout("metal").filter(p => p.form !== "thing");
  const pieces = old.map(({ form, side, level, cell: [x, z] }) => lattice(h.reg, form, METAL, grid(-x + Number(side === "w"), -z + Number(side === "n")),
    4 * (level + Number(form === "ceiling")), side === "w" || side === "e" ? 3 : 0, Number(side === "w" || side === "s")));
  const { fr, refs } = raise(h, pieces, me.team, at.x, at.z + 8);
  refs.forEach((ref, i) => build.swapKind(ref, id(old[i]!.form + "_metal")));
  const parts = refs.map(ref => fixtures.ensure(ref).pid);
  const st = me.own(EE), c = h.client(ada)!;
  const site: HomeSite = { progressive: true, fr, tier: "metal", finished: "metal", x: at.x, z: at.z, parts, boxes: [] };
  const kind = id("storage_large");
  const chest = fixtures.ensure(structs.add(kind, at.x - 12, h.world.hf.heightAt(at.x - 12, at.z) + h.reg.halfY[kind]!, at.z, 0, me.team, 2000));
  site.boxes.push(chest.pid);
  Object.assign(st, { site, home: chest.pid, homeX: chest.x, homeZ: chest.z, boxes: site.boxes });
  st.policy = { ...EE_DEFAULTS, hunt: false, food: "off", water: "off", tools: false, mend: false, gather: false };
  me.xp = progression.most(me);
  return { h, ada, c, me, st, site, chest, items, home: new Homestead(h.host), stores: h.host.jobs.stores };
}

test("He sets dedicated stone storage beside a finished metal house", () => {
  const { h, ada, c, me, st, site, chest, items, home, stores } = house();
  const stone = id("stone"), kind = id("tek_dedicated_storage"), piece = id("piece_tek_dedicated_storage");
  items.mint(chest, stone, stackOf(stone, 0, items.table) * DEDICATED_SLOTS);
  h.run(1100);
  expect(stores.unserved(c)).toEqual([stone]);
  expect(home.hasTekRoom(c, site, kind)).toBe(true);
  // He saves for one: a goal of the home's list, the workstation it is made at before it.
  const { production } = h.host.ee.work!;
  st.active = true;
  production.industry.plan(c, { x: site.x, z: site.z }, true);
  expect(goals.list(me).find(g => g.key === "tek-store")).toBeDefined();
  const pilot = h.host.ee.work!.pilot;
  expect(pilot.next(c, st)).not.toMatchObject({ auto: "tek-store" });
  items.mint(me, piece, 1);
  expect(pilot.next(c, st)).toMatchObject({ auto: "tek-store", mode: "storage" });
  let placed: number | undefined;
  for (let turn = 0; turn < 30 && !placed; turn++) {
    const step = home.tekStore(c, site, kind)!;
    if (step.kind === "blocked") throw new Error(step.words);
    if (step.kind === "need") throw new Error(`asked for ${h.reg.ids[step.item]}`);
    if (step.kind === "go") put(h, ada, { x: step.x, z: step.z });
    if (step.kind === "box") placed = step.pid;
    h.run(200);
  }
  const box = h.host.records.byPid.get(placed!)!;
  expect(box.kind).toBe(kind);
  expect(site.boxes).toContain(box.pid);
  expect(items.inv(me).total(piece)).toBe(0);
  h.run(1100);
  expect([...stores.claims(c)]).toEqual([[box.pid, stone]]);
  expect(stores.unserved(c)).toEqual([]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("An industrial forge and a generator let him save for a Tek forge", () => {
  const { h, me, st, site, c } = house();
  const { fixtures } = h.host, production = h.host.ee.work!.production;
  const place = (name: string, dx: number, dz = 0) => {
    const kind = id(name), x = site.x + dx, z = site.z + dz;
    return fixtures.ensure(h.world.structs.add(kind, x, h.world.hf.heightAt(x, z) + h.reg.halfY[kind]!, z, 0, me.team, 2000));
  };
  st.active = true;
  const wants = () => {
    // The list is written again at most every fifteen seconds while its first goal stands (observeGoals).
    goals.replace(me, []);
    production.industry.plan(c, { x: site.x, z: site.z }, true);
    return goals.list(me).some(g => g.key === "core:forge_tek");
  };
  expect(wants()).toBe(false);
  place("forge_industrial", -14, 6);
  expect(wants()).toBe(false);
  place("tek_generator", -14, -6);
  expect(wants()).toBe(true);
  h.host.shutdown();
});

test("He empties and dismantles small forges once the Tek forge is running", () => {
  const { h, ada, at, me } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, { items, fixtures, records } = h.host, production = h.host.ee.work!.production;
  const st = me.own(EE);
  const place = (name: string, dx: number, dz = 0) => {
    const kind = id(name);
    return fixtures.ensure(h.world.structs.add(kind, at.x + dx, at.y + h.reg.halfY[kind]!, at.z + dz, 0, me.team, 2000));
  };
  const box = place("storage_large", 3);
  st.site = { tier: "stone", finished: "stone", x: at.x, z: at.z, boxes: [box.pid] };
  Object.assign(st, { home: box.pid, homeX: box.x, homeZ: box.z, boxes: st.site.boxes });
  const idle = place("forge", 6, 4), busy = place("forge", -6, 4), ore = id("ore"), ingot = id("ingot"), wood = id("wood");
  items.mint(idle, ingot, 30);
  items.mint(idle, wood, 40);
  items.mint(busy, ore, 30);
  items.mint(box, ore, 2000);
  const { consolidator } = production;
  // No Tek forge: the small forges are the home's, and they are fed.
  expect(consolidator.forges(c, me, at)).toEqual([]);
  const forge = place("forge_tek", 0, -6), gen = place("tek_generator", 0, -10);
  h.host.devices.placed(me.pid, forge.at);
  items.mint(gen, id("element"), 1);
  expect(h.host.stations.toggle(gen.at)).toBe(0);
  h.run(200);
  expect(records.byPid.get(forge.pid)!.fire).toBeTruthy();
  expect(consolidator.forges(c, me, at)).toEqual([idle]);
  const steps = production.industry.plan(c, at, true).steps;
  expect(steps.some(s => s.kind === "move" && s.item === ore && (s.to === idle || s.to === busy))).toBe(false);
  expect(steps.some(s => s.kind === "move" && s.item === ore && s.to.pid === forge.pid)).toBe(true);
  const task: ProductionTask = { mode: "make", item: 0, plan: 0, amount: 1, autopilot: true, home: box.pid, stores: st.boxes, anchor: { x: at.x, z: at.z } };
  let done = "";
  for (let i = 0; i < 60 && !done; i++) {
    const step = consolidator.retire(c, me, task);
    if (step.kind === "blocked") throw new Error(step.words);
    if (step.kind === "done") done = step.words;
    if (step.kind === "go") {
      expect(h.host.led.take(c)).toBe("");
      expect(h.host.led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true })).toBe("");
      until(h, () => !h.host.led.has(c), 20);
    }
    h.run(200);
  }
  expect(done).toBe("Took 1 small forge down");
  expect(h.world.structs.chunks[idle.at >>> 16]?.kind[idle.at & 0xffff]).not.toBe(idle.kind);
  expect(items.inv(box).total(ingot) + items.inv(me).total(ingot)).toBe(30);
  expect(items.inv(busy).total(ore)).toBeGreaterThan(0);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});
