import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import type { EntityRecord } from "../../server/records.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { camp, creature, id, put } from "../kit/kit.ts";

/** A finished home with one large box, and him on a lead beside it, so that boxes and stations are in his reach. */
function factory() {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, { items, fixtures, progression } = h.host;
  const production = h.host.ee.work!.production, { industry } = production;
  me.own(EE).site = { tier: "stone", finished: "stone", x: at.x, z: at.z, boxes: [] };
  me.engrams.push(...["sparkpowder", "gunpowder", "round_rifle", "piece_forge"].map(name => id("engram-" + name)));
  const place = (name: string, dx: number, dz = 0) => {
    const kind = id(name);
    return fixtures.ensure(h.world.structs.add(kind, at.x + dx, at.y + h.reg.halfY[kind]!, at.z + dz, 0, me.team, 2000));
  };
  const box = place("storage_large", 3);
  const stock = (rec: EntityRecord, goods: Record<string, number>) => {
    for (const [name, n] of Object.entries(goods)) items.mint(rec, id(name), n);
  };
  const held = (rec: EntityRecord, ...names: string[]) => names.map(name => items.inv(rec).total(id(name)));
  h.say(ada, `ee walk ${at.x} ${at.z - 30}`);
  const look = () => industry.plan(c, at, true);
  /** One whole round, as his work runs it: every step until it says it is done. */
  const round = () => {
    const task: ProductionTask = { mode: "works", item: id("ingot"), amount: 1, plan: 0, autopilot: true, anchor: { x: at.x, z: at.z } };
    for (let i = 0; i < 80; i++) {
      const step = production.next(c, task);
      if (step.kind === "done") return i;
      if (step.kind !== "wait") throw new Error(`${step.kind}: ${step.words}`);
    }
    throw new Error("the round did not end");
  };
  /** A station's queue runs out, as it does while he is away. */
  const finish = (station: EntityRecord) => {
    for (let i = 0; i < 500 && station.jobs.length; i++) {
      h.world.tick = Math.max(h.world.tick, station.jobs[0]!.doneAt);
      progression.due(station.pid, station.jobs[0]!.doneAt);
    }
  };
  return { h, me, ada, c, at, box, items, industry, place, stock, held, look, round, finish };
}

test("One round fills and lights every forge, and starts no craft it lacks the goods for", () => {
  const { h, c, at, box, items, industry, place, stock, held, look, round } = factory();
  const forges = [place("forge", 5), place("forge", -5)], mortar = place("mortar", 0, 4), smithy = place("smithy", 0, -4);
  stock(box, { ore: 1000, wood: 2000 });
  expect(look().steps.length).toBeGreaterThan(0);
  round();
  // Each takes a full load of ore and the wood to burn under it, of which the fire has the first piece. The rest stays in the box.
  for (const forge of forges) expect([!!forge.fire, ...held(forge, "ore", "wood")]).toEqual([true, 300, 119]);
  expect(held(box, "ore", "wood")).toEqual([400, 1760]);
  // No flint for sparkpowder and no charcoal yet: the mortar and the smithy are given nothing.
  expect([mortar.jobs.length, smithy.jobs.length, items.inv(mortar).used(), items.inv(smithy).used()]).toEqual([0, 0, 0, 0]);
  expect(look().steps).toEqual([]);
  // He goes out for the basics he is low on, then for what the list is short of, and for ore when all else is there.
  expect(industry.fetch(c, at)).toEqual(["stone", "thatch", "flint", "fiber", "metal"]);
  expect(look().wild.get(id("hide"))).toBe(65);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("What the fires leave is ground and made into rounds while he is away, and the rest goes to the box", () => {
  const { h, box, items, place, stock, held, look, round, finish } = factory();
  const forge = place("forge", 5), mortar = place("mortar", 0, 4), smithy = place("smithy", 0, -4);
  stock(forge, { charcoal: 40, ingot: 10 });
  stock(box, { sparkpowder: 40 });
  round();
  // The charcoal went from the forge to the mortar with no stop in a box, and the ingots to the box.
  expect(mortar.jobs.map(job => [job.item, job.left])).toEqual([[id("gunpowder"), 40]]);
  expect(held(forge, "charcoal", "ingot")).toEqual([0, 0]);
  expect(held(box, "ingot", "sparkpowder")).toEqual([10, 0]);
  // While the mortar grinds, a second look finds nothing to do there.
  expect(look().steps.filter(step => step.kind === "craft")).toEqual([]);
  finish(mortar);
  round();
  // Three pairs of rounds take six ingots and thirty-six gunpowder. What is over waits in the box.
  expect(smithy.jobs.map(job => [job.item, job.left])).toEqual([[id("round_rifle"), 3]]);
  expect(held(box, "ingot", "gunpowder")).toEqual([4, 4]);
  finish(smithy);
  round();
  expect(held(box, "round_rifle")).toEqual([6]);
  expect([items.inv(mortar).used(), items.inv(smithy).used()]).toEqual([0, 0]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A handful of charcoal waits for more, and a station at work is left its goods", () => {
  const { h, box, place, stock, held, look, round } = factory();
  const forge = place("forge", 5), mortar = place("mortar", 0, 4);
  stock(box, { sparkpowder: 400, flint: 400, stone: 400, wood: 2000 });
  stock(forge, { charcoal: 4, wood: 100 });
  round();
  // Four gunpowder are not worth a queue, so the mortar grinds sparkpowder for the powder still owed. The forge is lit.
  expect(mortar.jobs.map(job => [job.item, job.left])).toEqual([[id("sparkpowder"), 100]]);
  expect([!!forge.fire, ...held(forge, "charcoal")]).toEqual([true, 4]);
  // What its queue still needs stays in the mortar: nothing there is loose.
  expect(look().loose.has(mortar)).toBe(false);
  expect(held(box, "flint", "stone")).toEqual([200, 300]);
  h.host.shutdown();
});

test("What the wrecks give is asked of the street and what prey gives of the hunt, and a want he cannot make is passed over", () => {
  const { h, me, box, industry, place, stock, look } = factory();
  place("mortar", 0, 4);
  place("smithy", 0, -4);
  me.own(EE).site!.progressive = true;
  // He has not learned pistol rounds and is too green to: they wait, and name nothing he could go and get.
  expect(look().stuck.get(id("round_pistol"))).toBe(id("round_pistol"));
  me.engrams.push(...["round_pistol", "round_shotgun", "round_advanced_rifle", "piece_turret_auto", "piece_fabricator", "electronics", "polymer", "paste"].map(name => id("engram-" + name)));
  stock(box, { shotgun: 1, round_shotgun: 60, ingot: 500, stone: 500, flint: 50, hide: 100, wood: 2000, fiber: 100, sparkpowder: 100, obsidian: 100, chitin: 400, paste: 20 });
  const seen = look();
  // The fabricator's crystal and oil are the street's to give: he goes out for them, and nothing waits for good.
  expect([...seen.scrap]).toEqual([[id("crystal"), 15], [id("oil"), 10]]);
  expect([...seen.stuck]).toEqual([]);
  expect(seen.build).toEqual({ piece: id("piece_forge"), kind: id("forge"), count: 1 });
  // His chip says what he is short of.
  expect(industry.words(seen)).toBe("Stations at work · need crystal");
  // With them in the box and no forge asked for, the fabricator is the station he builds. His tuning asks two turrets here.
  h.host.tune.read("[Numbers]\nForges=0\nTurrets=2\n");
  stock(box, { crystal: 15, oil: 10 });
  expect(look().build).toEqual({ piece: id("piece_fabricator"), kind: id("fabricator"), count: 1 });
  // Once it stands the two turrets are in reach: their electronics and polymer are the street's too, and their silica
  // pearls a trilobite's. Nothing waits for good.
  place("fabricator", 6, 4);
  const stands = look();
  expect([...stands.scrap]).toEqual([[id("electronics"), 140], [id("polymer"), 40]]);
  expect(stands.wild.get(id("silica_pearls"))).toBe(420);
  expect([...stands.stuck]).toEqual([]);
  expect(stands.build).toBeUndefined();
  // It is left unlit while it has nothing to make: its gasoline is asked for when there is gunpowder enough for a queue
  // worth the light.
  expect(stands.scrap.has(id("gasoline"))).toBe(false);
  stock(place("storage_large", -3), { gunpowder: 3000 });
  expect(look().scrap.get(id("gasoline"))).toBe(2);
  h.host.shutdown();
});

test("A want that waits holds what it is shortest of, and the rest is free for the wants after it", () => {
  const { h, me, box, place, stock, look } = factory();
  place("mortar", 0, 4);
  const smithy = place("smithy", 0, -4);
  me.engrams.push(...["round_pistol", "round_shotgun"].map(name => id("engram-" + name)));
  // Twelve gunpowder make one pair of rifle rounds, two pairs of pistol rounds, or four of shotgun rounds.
  stock(box, { ingot: 500, gunpowder: 12, round_pistol: 30 });
  h.host.tune.read("[Numbers]\nForges=0\n");
  const crafts = look().steps.filter(step => step.kind === "craft").map(step => [step.item, step.runs, step.station]);
  // The rifle rounds are first on the list and have it. The wants after them find none left.
  expect(crafts).toEqual([[id("round_rifle"), 1, smithy]]);
  h.host.shutdown();
});

/** A grown survivor's home with a frame of its own, one of each station, and what he may learn learned as it is asked for. */
function grown() {
  const f = factory(), { h, me, place } = f, st = me.own(EE);
  st.site!.fr = h.world.structs.frames.make(0, 0, 0, 0, me.team).gid;
  st.engram = "auto";
  me.xp = h.host.progression.most(me);
  const mortar = place("mortar", 0, 4), smithy = place("smithy", 0, -4), fabricator = place("fabricator", 6, 4);
  h.host.items.mint(fabricator, id("gasoline"), 5);
  expect(h.host.build.light(f.c, fabricator.at, 20)).toBe(0);
  h.host.items.mint(me, id("template_hammer"), 1);
  // The gun he hunts with and its shells, which are the first things such a home makes itself.
  h.host.items.mint(me, id("shotgun"), 1);
  h.host.items.mint(me, id("round_shotgun"), 60);
  h.host.tune.read("[Numbers]\nForges=0\nTurrets=3\n");
  const crafts = () => f.look().steps.filter(s => s.kind === "craft").map(s => s.item);
  // A large box holds forty-five stacks, and these homes have hundreds.
  return { ...f, box: place("vault", 7, -4), st, mortar, smithy, fabricator, crafts };
}

test("What he has all the goods for is made before the stock he tops up, however long that has stood on the list", () => {
  const { h, box, place, mortar, stock, look, crafts } = grown();
  // A home once held the goods of three turrets for six hours and lacked the paste alone. Its mortar ground powder for
  // rounds, which went into the ammunition box as they were made.
  place("ammo_box", 5, -3);
  place("turret_auto", 10, 6);
  stock(box, { charcoal: 600, sparkpowder: 600, chitin: 700, stone: 2000, wood: 2000, thatch: 2000, silica_pearls: 655, electronics: 632, polymer: 2316, ingot: 9000, gasoline: 20 });
  expect(look().ready).toContain(id("piece_turret_auto"));
  const at = look().steps.find(s => s.kind === "craft" && s.station === mortar);
  expect(at).toMatchObject({ item: id("paste"), runs: 100 });
  expect(crafts()).not.toContain(id("gunpowder"));
  // While the mortar has a long queue the paste waits for, he sets up another, and goes out for nothing on its account.
  mortar.jobs.push({ item: id("gunpowder"), left: 100, doneAt: h.world.tick + 1e6, by: 0 });
  expect(look().build).toBeUndefined();
  stock(box, { hide: 15 });
  expect(look().build).toEqual({ piece: id("piece_mortar"), kind: id("mortar"), count: 2 });
  expect(look().wild.has(id("hide"))).toBe(false);
  h.host.shutdown();
});

test("A goal he cannot finish keeps nothing from one he can", () => {
  const { h, box, place, stock, look, crafts } = grown();
  // All of a generator and the element in it, and some of a turret. The turret once held the pearls for six hours.
  place("ammo_box", 5, -3);
  stock(box, { silica_pearls: 150, electronics: 832, polymer: 2663, crystal: 1051, ingot: 2000, stone: 2000, wood: 2000, thatch: 2000, gasoline: 20 });
  expect(look().ready).toContain(id("piece_tek_generator"));
  expect(look().ready).not.toContain(id("piece_turret_auto"));
  expect(crafts()).toContain(id("element"));
  // What he goes out for next is what the nearest goal still lacks, and that alone.
  const { next } = look();
  expect(next?.item).toBe(id("piece_turret_auto"));
  expect(next!.lacks.has(id("chitin"))).toBe(true);
  expect(next!.lacks.has(id("crystal"))).toBe(false);
  h.host.shutdown();
});

test("Stone that his paste and his walls wait on is fetched before anything further off", () => {
  const { h, c, at, box, industry, stock } = grown();
  stock(box, { wood: 2000, thatch: 2000, stone: 40 });
  expect(industry.pressing(c, at)[0]).toBe("stone");
  stock(box, { stone: 3000 });
  expect(industry.pressing(c, at)).not.toContain("stone");
  h.host.shutdown();
});

test("The house's pieces are made by his stations, and he sets to it when there is one to set down", () => {
  const { h, me, c, at, box, st, stock, look } = grown(), { pilot } = h.host.ee.work!;
  Object.assign(st.site!, { progressive: true, boxes: [box.pid] });
  Object.assign(st, { home: box.pid, homeX: box.x, homeZ: box.z, boxes: [box.pid] });
  st.policy = { ...EE_DEFAULTS, hunt: false, drops: false, water: "off", food: "off" };
  for (const tool of ["pick_metal", "hatchet_metal"]) h.host.items.mint(me, id(tool), 1);
  h.host.tune.read("[Numbers]\nForges=0\nTurrets=0\n");
  stock(box, { stone: 2000, wood: 2000, thatch: 2000, ingot: 2000, fiber: 1000 });
  // Metal comes next, and there is none of it: the job is not his to start, time after time, on the same shortage.
  const { house } = look();
  expect(house).toEqual({ item: id("piece_foundation_metal"), ready: 0, made: true });
  expect(look().next).toMatchObject({ key: "house" });
  const job = () => { const a = pilot.next(c, st); return a && a !== "thinking" ? a.auto : a; };
  expect(job()).not.toBe("metal");
  // With the goods at home the smithy makes the first of them, and once one is there he goes to set it down.
  stock(box, { paste: 400 });
  expect(look().steps.some(s => s.kind === "craft" && s.item === id("piece_foundation_metal") && s.runs > 1)).toBe(true);
  expect(job()).toBe("works");
  stock(box, { piece_foundation_metal: 4 });
  expect(look().house!.ready).toBe(4);
  expect(industryMaking()).toBe(false);
  function industryMaking() { return h.host.ee.work!.production.industry.making(c, at, [{ item: id("piece_foundation_metal") }]); }
  h.host.shutdown();
});

test("With a forge that is always low he goes a few rounds in a row, and then other work has a turn", () => {
  const { h, c, me, st, at, box, place, stock, look } = grown(), { pilot } = h.host.ee.work!;
  Object.assign(st.site!, { progressive: true, boxes: [box.pid] });
  Object.assign(st, { home: box.pid, homeX: box.x, homeZ: box.z, boxes: [box.pid] });
  st.policy = { ...EE_DEFAULTS, hunt: false, drops: false, water: "off", food: "off" };
  for (const tool of ["pick_metal", "hatchet_metal"]) h.host.items.mint(me, id(tool), 1);
  h.host.tune.read("[Numbers]\nForges=2\nTurrets=0\n");
  for (const x of [-8, -5]) place("forge", x, 10);
  stock(box, { stone: 2000, wood: 4000, thatch: 2000, fiber: 1000, ore: 2000 });
  expect(look().chores).toBeGreaterThan(0);
  const job = () => { const a = pilot.next(c, st); return a && a !== "thinking" ? a.auto : a; };
  // Each round brings something home, and the next would be the first thing to do for ever.
  const round = () => pilot.finish(c, st, { mode: "make", auto: "works", item: "core:ingot", amount: 1, x: at.x, z: at.z, label: "", task: { mode: "works", item: id("ingot"), amount: 1, made: 1, plan: 0, anchor: { x: at.x, z: at.z } } });
  const seen = Array.from({ length: 5 }, () => {
    const now = job();
    round();
    return now;
  });
  expect(seen).toEqual(["works", "works", "works", "works", "works"]);
  const other = job();
  expect([typeof other, other]).not.toEqual(["string", "works"]);
  pilot.finish(c, st, { mode: "pack", auto: "away", item: "core:stone", x: at.x, z: at.z, label: "", done: 5 });
  expect(job()).toBe("works");
  h.host.shutdown();
});

test("He keeps the ammunition box by his turrets full and their generator lit, and counts a turret that stands", () => {
  const { h, box, items, place, stock, held, look, round } = factory();
  h.host.tune.read("[Numbers]\nForges=0\nTurrets=2\nAmmoBoxRounds=600\n");
  const ammo = place("ammo_box", 5, 2), generator = place("tek_generator", -5, 2);
  // The rounds he made are in the box with his goods, and one element.
  stock(box, { round_advanced_rifle: 900, element: 1 });
  const steps = look().steps.map(step => step.kind === "move" ? [step.kind, step.item, step.count, step.to] : [step.kind, step.station]);
  expect(steps).toEqual([["move", id("round_advanced_rifle"), 600, ammo], ["move", id("element"), 1, generator]]);
  // Both are chores: he comes home for them.
  expect(look().chores).toBe(2);
  // One round does it all: four stacks of rounds into the box (the rest when it is under half again), the element into
  // the generator, and a light. The fire takes the element as it starts: it burns for days.
  round();
  expect([...held(ammo, "round_advanced_rifle"), ...held(box, "round_advanced_rifle", "element"), ...held(generator, "element")]).toEqual([400, 500, 0, 0]);
  const lit = h.host.records.byPid.get(generator.pid)!;
  expect(!!lit.fire || h.reg.burning[lit.kind] === 1).toBe(true);
  // A box over half full is left alone, and a lit generator too.
  expect(look().steps).toEqual([]);
  // A turret on a roof is a turret the home has: with two standing, the two his tuning asks are there.
  place("turret_auto", 10, 6);
  place("turret_auto", 12, 6);
  expect(look().wild.has(id("silica_pearls"))).toBe(false);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("For what only prey gives his stations he goes to prey he knows of, and a look at the land comes last of all", () => {
  const { h, me, c, at, box, stock } = factory();
  const st = me.own(EE), { pilot } = h.host.ee.work!;
  // He has his tools, and may do all but gather: so nothing here is a pack to fetch.
  h.host.items.mint(me, id("pick"), 1);
  h.host.items.mint(me, id("hatchet"), 1);
  st.policy = { ...EE_DEFAULTS, gather: false, drops: false, water: "off" };
  const job = (last = false) => {
    const a = pilot.next(c, st, last);
    return a && a !== "thinking" ? a : undefined;
  };
  // His own reserves of hide and chitin are in the box. The stations want more hide than that.
  stock(box, { hide: 40, chitin: 20 });
  expect(h.host.ee.work!.production.industry.plan(c, at, true).wild.get(id("hide"))).toBeGreaterThan(0);
  // No prey he knows of: he does not walk the land for it, first or last.
  expect([job()?.auto, job(true)?.auto]).toEqual([undefined, undefined]);
  // A dodo stands out of sight: he goes straight to it.
  creature(h, "dodo", { x: at.x + 90, z: at.z + 60 });
  const out = job()!;
  expect(out).toMatchObject({ auto: "scout", mode: "trip", fly: true, known: true, label: "Out for hide" });
  expect(Math.round(Math.hypot(out.x - at.x - 90, out.z - at.z - 60))).toBe(0);
  // The hour's allowance of looking is spent: that holds back a look at the land, and not this trip, which is one
  // for supplies to a place he knows.
  const { activity } = h.host.ee.work!;
  activity.enter(c);
  ((activity as any).pilots.get(c) as { searchSeconds: number }).searchSeconds = 300;
  expect(activity.searchSpent(c)).toBe(true);
  expect(job()).toMatchObject({ auto: "scout", known: true, label: "Out for hide" });
  h.host.shutdown();
});

test("A reserve of his own he may look for, but only when nothing else is to do", () => {
  const { h, me, c, box, stock } = factory();
  const st = me.own(EE), { pilot } = h.host.ee.work!;
  h.host.items.mint(me, id("pick"), 1);
  h.host.items.mint(me, id("hatchet"), 1);
  st.policy = { ...EE_DEFAULTS, gather: false, drops: false, water: "off" };
  h.host.tune.read("ScoutMetres=25\nScoutFarMetres=50\n");
  const job = (last = false) => {
    const a = pilot.next(c, st, last);
    return a && a !== "thinking" ? a : undefined;
  };
  // Under his own mark of hide, with no prey anywhere: the look waits for the last call, which comes after the home's packs.
  stock(box, { hide: 10, chitin: 20 });
  expect(job()).toBeUndefined();
  const legs = [0, 1].map(() => {
    const leg = job(true)!;
    expect(leg).toMatchObject({ auto: "scout", mode: "trip", label: "Scout for hide" });
    pilot.finish(c, st, leg);
    return leg;
  });
  expect(legs).toHaveLength(2);
  // The round found nothing: he rests from it, last call or not.
  expect([job()?.auto, job(true)?.auto]).toEqual([undefined, undefined]);
  h.world.tick += 240 * TICK_RATE;
  expect(job(true)).toMatchObject({ auto: "scout" });
  h.host.shutdown();
});

test("He finishes searching for prey before walking home", () => {
  const { h, ada, me, c, at, box, stock } = factory();
  const st = me.own(EE), { pilot } = h.host.ee.work!;
  h.host.items.mint(me, id("pick"), 1);
  h.host.items.mint(me, id("hatchet"), 1);
  st.policy = { ...EE_DEFAULTS, gather: false, drops: false, water: "off" };
  // A home of his own to walk back to, and legs that end well out of its yard.
  Object.assign(st, { anchored: true, homeX: at.x, homeZ: at.z });
  h.host.tune.read("ScoutMetres=60\nScoutFarMetres=120\n");
  const job = (last = false) => {
    const a = pilot.next(c, st, last);
    return a && a !== "thinking" ? a : undefined;
  };
  stock(box, { hide: 10, chitin: 20 });
  const first = job(true)!;
  expect(first).toMatchObject({ auto: "scout", label: "Scout for hide" });
  put(h, ada, { x: first.x, z: first.z });
  pilot.finish(c, st, first);
  // Out at the end of the first leg the call before the last gives him nothing, where it once sent him home, and the
  // last call gives the next leg from where he stands.
  expect(job()).toBeUndefined();
  const second = job(true)!;
  expect(second).toMatchObject({ auto: "scout", label: "Scout for hide" });
  expect(Math.hypot(second.x - at.x, second.z - at.z)).toBeGreaterThan(Math.hypot(first.x - at.x, first.z - at.z));
  put(h, ada, { x: second.x, z: second.z });
  pilot.finish(c, st, second);
  // The round is over and found nothing: now he goes home, and rests from the look.
  expect(job()).toMatchObject({ auto: "home", mode: "trip" });
  h.host.shutdown();
});

test("industrial reserves require station, level, fuel and backlog, and never request a second forge", () => {
  const { h, me, stock, place, look, box, items } = factory();
  const st = me.own(EE);
  st.site!.fr = h.world.structs.frames.make(0, 0, 0, 0, me.team).gid;
  st.engram = "auto";
  const vault = place("vault", 7);
  stock(vault, { ore: 4999 });
  stock(box, { gasoline: 2 });
  expect(look().workshop).toBeUndefined();
  place("fabricator", -5);
  expect(look().workshop).toBeUndefined();
  me.xp = h.host.progression.most(me);
  expect(look().workshop).toBeUndefined();
  stock(vault, { ore: 1 });
  const saving = look();
  expect(saving.workshop).toBe("saving");
  expect(saving.scrap.get(id("crystal"))).toBeGreaterThanOrEqual(250);
  expect(saving.scrap.get(id("oil"))).toBeGreaterThanOrEqual(400);
  expect(saving.scrap.get(id("polymer"))).toBeGreaterThanOrEqual(400);
  const forge = place("forge_industrial", 0, 6);
  const reuse = look();
  expect(reuse.workshop).toBeUndefined();
  expect(reuse.steps.some(s => s.kind === "move" && s.to === forge && s.item === id("ore"))).toBe(true);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("The workshop reports its own remaining chitin after accounting for stored paste", () => {
  const { h, me, stock, place, look, industry } = factory();
  const st = me.own(EE);
  st.site!.fr = h.world.structs.frames.make(0, 0, 0, 0, me.team).gid;
  st.engram = "auto";
  me.xp = h.host.progression.most(me);
  const vault = place("vault", 7);
  stock(vault, { ore: 5000, gasoline: 2, paste: 565, stone: 300 });
  place("fabricator", -5);
  place("mortar", 0, 4);
  expect(industry.words(look(), true)).toBe("140 chitin · Turtles, trikes, trilobites");
  stock(vault, { chitin: 40 });
  expect(look().projectChitin).toBe(100);
  // Keratin stands for chitin: what a carbonemys gave counts toward the paste as a trilobite's does.
  stock(vault, { keratin: 60 });
  expect(look().projectChitin).toBe(40);
  stock(vault, { paste: 10 });
  expect(look().projectChitin).toBeUndefined();
  h.host.shutdown();
});

test("A fabricator that went out under its queue is fuelled and lit again, and finishes it", () => {
  const { h, me, box, place, stock, look, round } = factory();
  const fab = place("fabricator", -5), item = id("polymer");
  // It went out with a unit under way: its ticks are left, its goods are spent, and while it has a queue nobody orders more of it.
  fab.jobs.push({ item, left: 1, doneAt: 0, by: me.pid, rest: 3 * TICK_RATE });
  expect(look().scrap.get(id("gasoline"))).toBeGreaterThan(0);
  stock(box, { gasoline: 5 });
  expect(look().steps[0]).toMatchObject({ kind: "move", item: id("gasoline"), to: fab });
  round();
  expect(look().steps.filter(step => step.kind === "light")).toEqual([]);
  const now = h.host.records.byPid.get(fab.pid)!;
  expect(!!now.fire).toBe(true);
  h.run(5000);
  expect(now.jobs).toEqual([]);
  expect(h.host.items.inv(now).total(item)).toBeGreaterThan(0);
  h.host.shutdown();
});

test("The keratin he loads for a queue of paste stays in the mortar until the queue has spent it", () => {
  const { h, me, box, place, stock, held, look, round, finish } = factory();
  const st = me.own(EE), mortar = place("mortar", 0, 4);
  st.site!.fr = h.world.structs.frames.make(0, 0, 0, 0, me.team).gid;
  st.engram = "auto";
  me.xp = h.host.progression.most(me);
  place("fabricator", -5);
  // A home that saves for its industrial forge: 70 paste short, and keratin for all of it, with a little chitin.
  const vault = place("vault", 7);
  stock(vault, { ore: 5000, gasoline: 2, paste: 530, stone: 900, keratin: 270 });
  stock(box, { chitin: 10 });
  round();
  const paste = mortar.jobs.find(job => job.item === id("paste"));
  expect(paste?.left).toBe(70);
  // One unit is paid for already. Nothing the other sixty-nine take is loose, whichever of the two it is.
  expect(held(mortar, "chitin", "keratin").reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(69 * 4);
  const loose = look().loose.get(mortar);
  expect([loose?.get(id("chitin")) ?? 0, loose?.get(id("keratin")) ?? 0]).toEqual([0, 0]);
  round();
  finish(mortar);
  expect(held(mortar, "paste")).toEqual([70]);
  h.host.shutdown();
});

test("An order of his that asks for chitin is made from the keratin in his boxes, and from both where neither is enough", () => {
  const { h, me, c, at, box, items, place, stock, held, finish } = factory();
  const production = h.host.ee.work!.production, mortar = place("mortar", 0, 4);
  me.engrams.push(id("engram-paste"));
  me.xp = h.host.progression.most(me);
  /** An order for paste, as the house builder gives one for its next piece: until it is made or something stops it. */
  const order = (amount: number) => {
    const task: ProductionTask = { mode: "make", item: id("paste"), amount, plan: 0, autopilot: true, approved: "menu", anchor: { x: at.x, z: at.z }, stores: [box.pid] };
    for (let i = 0; i < 120; i++) {
      const step = production.next(c, task);
      if (step.kind !== "wait") return step;
      finish(mortar);
    }
    throw new Error("the order did not end");
  };
  // Keratin and no chitin: it is made, and he does not go looking for chitin.
  stock(box, { keratin: 40, stone: 400 });
  expect(order(5).kind).toBe("done");
  expect([...held(box, "keratin"), ...held(me, "chitin")]).toEqual([20, 0]);
  // Neither is enough for five more by itself, and both together are.
  stock(box, { chitin: 8 });
  items.burnItem(box, id("keratin"), 8);
  expect(order(5).kind).toBe("done");
  expect([box, me, mortar].map(r => held(r, "chitin", "keratin").reduce((a, b) => a + b, 0))).toEqual([0, 0, 0]);
  // With neither he looks for what the recipe names, and for all of what is lacking.
  expect(order(5)).toMatchObject({ kind: "supply", item: id("chitin"), amount: 20 });
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("automated smelting uses a powered Tek Forge without spending gasoline", () => {
  const { h, me, box, stock, place, held, items, round } = factory();
  try {
    const forge = place("forge_tek", 4), gen = place("tek_generator", 8);
    h.host.devices.placed(me.pid, forge.at);
    items.mint(gen, id("element"), 1);
    expect(h.host.stations.toggle(gen.at)).toBe(0);
    h.run(200);
    stock(box, { ore: 120, gasoline: 2 });
    round();
    expect(held(forge, "ore", "gasoline")).toEqual([120, 0]);
    h.run(10200);
    expect(held(forge, "ingot", "ore")).toEqual([40, 80]);
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("The lit industrial forge processes spare wood alongside ore and leaves the building reserve intact", () => {
  const { h, box, stock, place, held, items, round } = factory();
  const large = place("forge_industrial", 4);
  place("mortar", -4);
  stock(box, { wood: 1060, ore: 120, gasoline: 2 });
  round();
  expect(large.fire).toBeTruthy();
  expect(held(large, "wood", "ore")).toEqual([60, 120]);
  expect(held(box, "wood", "gasoline")).toEqual([1000, 1]);
  h.run(21_000);
  expect(held(large, "ingot", "charcoal")).toEqual([20, 21]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A queued fabricator defers the soul vault until free, unless the vault is already made", () => {
  const { h, st, box, stock, look, items, fabricator } = grown();
  try {
    stock(box, { ingot: 900, crystal: 100, polymer: 200, silica_pearls: 90, gasoline: 60 });
    items.mintRef(box, id("soul_ball_full"), 4242);
    st.site!.tames = [{ species: "core:trike", level: 90, tick: 1, pid: 4242 }];
    const busy = { item: id("electronics"), left: 50, doneAt: h.world.tick + 90 * TICK_RATE, by: 0 };
    fabricator.jobs.push(busy);
    expect(look().build?.kind).not.toBe(id("soul_vault"));
    fabricator.jobs.pop();
    expect(look().build?.kind).toBe(id("soul_vault"));
    fabricator.jobs.push(busy);
    stock(box, { piece_soul_vault: 1 });
    expect(look().build?.kind).toBe(id("soul_vault"));
  } finally { h.host.shutdown(); }
});

test("A home that holds a tamed animal in its ball gets a soul vault, and the ball lies in it charged", () => {
  const { h, st, box, place, stock, look, round, held, items } = grown(), full = id("soul_ball_full");
  stock(box, { ingot: 900, crystal: 100, polymer: 200, silica_pearls: 90, gasoline: 60, stone: 2000, wood: 2000, thatch: 2000 });
  // With nothing to keep in it he wants none. With a ball at home, and the goods, he sets to it.
  expect(look().build?.kind).not.toBe(id("soul_vault"));
  // One that its player keeps there is none of his: he sets up no vault for it.
  items.mintRef(box, full, 4242);
  expect(look().build?.kind).not.toBe(id("soul_vault"));
  st.site!.tames = [{ species: "core:trike", level: 90, tick: 1, pid: 4242 }];
  expect(look().build).toMatchObject({ piece: id("piece_soul_vault"), kind: id("soul_vault"), count: 1 });
  const vault = place("soul_vault", -5);
  round();
  expect([!!vault.fire, ...held(vault, "soul_ball_full", "gasoline")]).toEqual([true, 1, 23]);
  // What lies there is let lie.
  expect(look().steps.some(s => s.kind === "move" && (s.from === vault || s.to === vault))).toBe(false);
  h.host.shutdown();
});

test("a survivor stores a tame in a Tek Soul Fridge without supplying fuel", () => {
  const { h, st, box, place, stock, look, round, held, items } = grown();
  const fridge = place("soul_vault_tek_lit", -5);
  stock(box, { piece_soul_vault: 1, gasoline: 60 });
  items.mintRef(box, id("soul_ball_full"), 4242);
  st.site!.tames = [{ species: "core:trike", level: 90, tick: 1, pid: 4242 }];
  expect(look().build?.kind).not.toBe(id("soul_vault"));
  round();
  expect(held(fridge, "soul_ball_full", "gasoline")).toEqual([1, 0]);
  h.host.shutdown();
});

test("With ore in heaps and no industrial forge in reach he sets up more of the small ones, and no more than that", () => {
  const { h, box, place, stock, look } = grown(), forge = id("forge");
  for (let i = 0; i < 4; i++) place("forge", -8 + 3 * i, 10);
  h.host.tune.read("[Numbers]\nForges=4\nTurrets=0\n");
  stock(box, { stone: 4000, hide: 1200, flint: 400, fiber: 2000, wood: 2000, thatch: 2000, ore: 5000 });
  expect(look().build?.kind).not.toBe(forge);
  // One home sat on thirty-one thousand for hours with four fires.
  stock(box, { ore: 9000 });
  expect(look().build).toMatchObject({ kind: forge, count: 5 });
  place("forge", 4, 10);
  h.run(100);
  expect(look().build?.kind).not.toBe(forge);
  h.host.shutdown();
});

test("A home low on wood keeps one fire going for the ore that lies in its forges", () => {
  const { h, box, stock, place, held, items, round } = factory();
  // The ore in a cold forge was counted as ingots on the way, and no wood could be spared for it: the last foundation
  // of a house waited on them for good.
  const forges = [place("forge", 5), place("forge", -5)];
  for (const forge of forges) stock(forge, { ore: 80 });
  stock(box, { wood: 150 });
  round();
  expect(forges.filter(f => f.fire)).toHaveLength(1);
  const burning = forges.find(f => f.fire)!;
  expect(held(box, "wood")).toEqual([118]);
  // What he gave it is enough for all of its ore.
  h.run(900_000);
  expect(held(burning, "ore", "ingot")).toEqual([0, 40]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("an idle, unfueled industrial forge keeps ore available to the ordinary fires", () => {
  const { h, box, stock, place, look } = factory();
  const large = place("forge_industrial", 0, 6), ordinary = place("forge", -3);
  stock(box, { wood: 2000, ore: 200 });
  const dry = look();
  expect(dry.scrap.has(id("gasoline"))).toBe(true);
  expect(dry.steps.some(s => s.kind === "move" && s.to === large)).toBe(false);
  expect(dry.steps.some(s => s.kind === "move" && s.to === ordinary && s.item === id("ore"))).toBe(true);
  h.host.shutdown();
});

test("a route reported as blocked takes an alternate approach before deferring the exact transfer", () => {
  const { h, me, c, box, place, stock, industry } = factory();
  const work = h.host.ee.work!, st = me.own(EE);
  st.home = box.pid;
  st.homeX = box.x;
  st.homeZ = box.z;
  st.policy = { ...EE_DEFAULTS, food: "off", water: "off", gather: false, hunt: false, tools: false, mend: false };
  const f = place("forge_industrial", 27);
  stock(box, { ore: 100, gasoline: 2 });
  expect(work.automatic(c)).toBe("");
  h.run(400);
  const task = st.queue[0]?.task;
  expect(task?.mode).toBe("works");
  const route = () => industry.hauls.available(c, h.world.tick, box.pid, f.pid, id("ore"));
  expect(h.host.led.progress(c)).not.toBeNull();
  expect(work.tripped(c, false, "Route blocked")).toBe(true);
  expect(st.queue[0]?.task).toBe(task);
  expect(route()).toBe(true);
  h.run(200);
  expect(work.tripped(c, false, "Route blocked")).toBe(true);
  expect(route()).toBe(false);
  expect(st.active).toBe(true);
  expect(industry.hauls.available(c, h.world.tick, box.pid, f.pid, id("gasoline"))).toBe(true);
  h.host.shutdown();
});

test("A ball kept for the player cannot replace the catch a station trip needs from a box", () => {
  const { h, c, me, ada, at, box, items, place, stock } = factory();
  try {
    h.say(ada, "setting SirEEStorageReach 0");
    const full = id("soul_ball_full"), vault = place("soul_vault", -4);
    items.mintRef(me, full, 812);
    items.mintRef(box, full, 913);
    stock(vault, { gasoline: 20 });
    me.own(EE).site!.tames = [{ species: "core:trike", level: 60, tick: 1, pid: 913 }];
    const task: ProductionTask = { mode: "works", item: id("ingot"), amount: 2, plan: 0, autopilot: true, anchor: at };
    for (let i = 0; i < 90 && !items.inv(vault).total(full); i++) {
      const step = h.host.ee.work!.production.next(c, task);
      if (step.kind === "go") put(h, ada, step.x < at.x ? { x: vault.x, z: vault.z - 1.8 } : { x: box.x, z: box.z - 1.5 });
      if (step.kind === "done" || step.kind === "blocked") break;
      h.run(300);
    }
    const owns = (r: EntityRecord, n: number) => items.inv(r).item.some((item,i) => item === full && items.inv(r).refOf(i) === n);
    expect(owns(me,812)).toBeTrue();
    expect(owns(vault,913)).toBeTrue();
  } finally { h.host.shutdown(); }
});

test("a minimum usable order reserves inputs across smithy queues even below the normal batch size", () => {
  const { h, me, items, stock, look, finish, smithy, box, round, place } = grown();
  try {
    const shell = id("round_shotgun");
    items.burnItem(me, shell, 48);
    place("turret_auto", 10, 2);
    stock(box, { ingot: 400, gunpowder: 48, round_pistol: 1 });
    const steps = () => look().steps.flatMap(s => s.kind === "craft" ? [[h.reg.ids[s.item], s.runs]] : []);
    expect(steps()).toContainEqual(["core:round_pistol", 6]);
    expect(steps().some(([item]) => item === "core:round_advanced_rifle")).toBeFalse();
    round();
    finish(smithy);
    expect(steps()).toContainEqual(["core:round_shotgun", 4]);
    round();
    finish(smithy);
    expect([me, box, smithy].reduce((n, b) => n + items.inv(b).total(shell), 0)).toBe(20);
    expect(h.host.items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("delivered supplies count once toward the installed reserve and never as loose ingredients", () => {
  const { h, me, items, stock, look, box, place } = grown();
  try {
    const turret = place("turret_auto", 10, 2), ammo = place("ammo_box", 5, 2);
    const advanced = id("round_advanced_rifle");
    h.host.tune.read("[Numbers]\nForges=0\nTurrets=1\nAmmoBoxRounds=600\n");
    stock(turret, { round_advanced_rifle: 600 });
    stock(ammo, { round_advanced_rifle: 200 });
    stock(box, { ingot: 500, gunpowder: 408, round_pistol: 1, round_rifle: 200 });
    items.burnItem(me, id("round_shotgun"), 48);
    const order = look();
    expect(order.steps.some(s => s.kind === "craft" && s.item === advanced)).toBeFalse();
    expect(order.loose.has(turret)).toBeFalse();
    expect(order.loose.has(ammo)).toBeFalse();
    expect(order.steps.some(s => s.kind === "craft" && s.item === id("round_pistol"))).toBeTrue();
  } finally { h.host.shutdown(); }
});
