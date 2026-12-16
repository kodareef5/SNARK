// The collector (server/ee/collect.ts): he marks the animals worth having, puts the best to sleep in a pen, feeds it,
// watches over it, and brings it home in a soul ball.

import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { validSite } from "../../server/ee/homestead.ts";
import { TAME_ITEM, nameOf } from "../../server/ee/collect.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import type { EntityRecord } from "../../server/records.ts";
import { STAT_WEIGHT } from "../../server/survival.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { V_HEALTH, V_WATER } from "../../shared/sim/vitals.ts";
import { camp, creature, id, until } from "../kit/kit.ts";

/** A finished home on open ground, the goods of a taming trip in its boxes, and him beside it. */
function collector() {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 }, rules: { TamingSpeedMultiplier: 50, SoulBallChillSeconds: 0 } });
  const c = h.client(ada)!, { items, fixtures } = h.host, production = h.host.ee.work!.production;
  const place = (name: string, dx: number, dz = 0) => {
    const kind = id(name);
    return fixtures.ensure(h.world.structs.add(kind, at.x + dx, at.y + h.reg.halfY[kind]!, at.z + dz, 0, me.team, 2000));
  };
  const floor = h.world.structs.frames.make(0, 0, 0, 0, me.team);
  const boxes = [place("storage_large", 3), place("storage_large", -3)];
  place("smithy", 0, 4);
  const st = me.own(EE);
  Object.assign(st, { site: { tier: "stone", finished: "stone", x: at.x, z: at.z, boxes: boxes.map(b => b.pid), fr: floor.gid }, boxes: boxes.map(b => b.pid),
    home: boxes[0]!.pid, homeX: boxes[0]!.x, homeZ: boxes[0]!.z, policy: { ...EE_DEFAULTS }, engram: "auto" });
  me.xp = h.host.progression.most(me);
  for (let i = 0; i < 40; i++) h.host.progression.spend(me, STAT_WEIGHT);
  me.engrams.push(...["template_hammer", "crossbow", "arrow_tranq", "soul_ball", "piece_foundation_stone", "piece_fence_foundation_stone", "piece_railing_stone"].map(name => id("engram-" + name)));
  const stock = (rec: EntityRecord, goods: Record<string, number>) => {
    for (const [name, n] of Object.entries(goods)) items.mint(rec, id(name), n);
  };
  stock(boxes[0]!, { stone: 2400, wood: 1600, thatch: 900 });
  stock(boxes[1]!, { berry: 100, soul_ball: 1, fiber: 700, flint: 120, ingot: 60, hide: 20, arrow_tranq: 110, crossbow: 1 });
  const task: ProductionTask = { mode: "works", item: id(TAME_ITEM), amount: 1, plan: 0, autopilot: true, approved: "menu", home: st.home, stores: st.boxes, anchor: { x: at.x, z: at.z } };
  const trip = (most = 6000, stop = (_: string) => false, order = task): string[] => {
    const said: string[] = [], { led } = h.host;
    for (let i = 0; i < most && !stop(said.at(-1) ?? ""); i++) {
      if (!led.has(c)) expect(led.take(c)).toBe("");
      const step = production.next(c, order), words = step.words.replace(/\d+/g, "#");
      if (said[said.length - 1] !== words) said.push(words);
      if (step.kind === "done" || step.kind === "blocked") return [...said, `${step.kind}: ${step.words}`];
      if (step.kind === "go") {
        expect(led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, fly: step.fly !== false, ...(step.pad === false && { pad: false }) })).toBe("");
        until(h, () => led.progress(c) === null, 90);
      } else if (step.kind === "wait") h.run(step.wake !== undefined ? Math.max(33, (step.wake - h.world.tick) * 1000 / TICK_RATE) : 150);
      else throw new Error(`${step.kind}: ${step.words} (after ${said.slice(-4).join(" | ")})`);
    }
    return [...said, "unfinished"];
  };
  const look = () => {
    h.world.tick += 3 * TICK_RATE;
    production.collector.look(c, st);
  };
  const pins = () => h.host.pins.of(me.team).map(p => p.label);
  return { h, ada, me, c, at, st, boxes, items, production, task, trip, look, pins };
}

test("He marks the animals worth having on the tribe's map: Tek ones at any level, others by theirs, and takes a mark away again", () => {
  const { h, ada, me, at, st, production, look, pins } = collector(), { collector: col } = production;
  const good = creature(h, "trike", { x: at.x + 40, z: at.z }, 140), tek = creature(h, "tek_trike", { x: at.x - 40, z: at.z }, 12);
  creature(h, "trike", { x: at.x, z: at.z + 45 }, 8);
  creature(h, "dodo", { x: at.x, z: at.z - 20 }, 150);
  look();
  expect(st.site!.finds!.map(f => [f.pid, f.level])).toEqual([[tek.rec.pid, tek.rec.genome!.level], [good.rec.pid, 140]]);
  expect(pins()).toEqual([`Tek trike ${tek.rec.genome!.level}`, "trike 140"]);
  expect(validSite(JSON.parse(JSON.stringify(st.site)))).toBe(true);
  // A mark of his draws none of the tribe's own animals to it.
  expect(h.host.pins.of(me.team).map(p => p.pull)).toEqual([0, 0]);
  // He does not shoot what he would have.
  expect([col.wishes(st.site, tek.rec.pid), col.wishes(st.site, 5)]).toEqual([true, false]);
  expect(h.say(ada, "ee dinos").join("\n")).toContain(`Wanted, on the map: Tek trike ${tek.rec.genome!.level}, trike 140`);
  // It walks off, and its pin goes after it as he sees it again.
  const before = h.host.pins.of(me.team)[1]!;
  h.world.ents.x[good.e] = h.world.ents.x[good.e]! + 45;
  look();
  expect(h.host.pins.of(me.team).find(p => p.id === before.id)!.x).toBeCloseTo(before.x + 45, 0);
  // Another tribe has it now: it goes from his list and from the map.
  h.world.ents.team[tek.e] = tek.rec.team = 77;
  look();
  expect(pins()).toEqual(["trike 140"]);
  // A pin that went by itself, as the oldest does past the most a tribe has, is set again: nobody said it was not wanted.
  h.host.pins.remove(me.team, before.id);
  look();
  expect(pins()).toEqual(["trike 140"]);
  // His player takes it off the map: that animal is not wanted, and is not listed again.
  const own = h.host.pins.of(me.team)[0]!;
  expect((h.host.pins as unknown as { removeFor(c: unknown, id: number): number }).removeFor(h.client(ada)!, own.id)).toBe(0);
  look();
  look();
  expect([pins(), st.site!.finds, st.site!.spurned]).toEqual([[], [], [good.rec.pid]]);
  expect(validSite(JSON.parse(JSON.stringify(st.site)))).toBe(true);
  // That holds for him alone. A survivor of another tribe may want it, and what he could not have himself is no bar to them.
  expect(col["missed"].size).toBe(0);
  h.host.shutdown();
});

test("His stations make the ball and the narcotics of a trip in one go, and only then he sets out, with arrows dipped all at once", () => {
  const { h, me, c, at, boxes, items, production, trip, look } = collector(), { collector: col, industry } = production;
  const has = (name: string) => boxes.reduce((n, b) => n + items.inv(b).total(id(name)), items.inv(me).total(id(name)));
  const burn = (name: string) => { for (const b of boxes) items.inv(b).take(id(name), items.inv(b).total(id(name))); };
  burn("arrow_tranq");
  burn("soul_ball");
  const beast = creature(h, "trike", { x: at.x + 60, z: at.z + 5 }, 60);
  h.host.creatures.mind.stay(beast.e, h.world.tick + 3600 * TICK_RATE);
  look();
  // Nothing to dip an arrow in: he neither goes nor holds anything back for it.
  expect([col.any(c, at), col.wants(c, at)]).toEqual([false, []]);
  for (const [name, n] of [["narcoberry", 100], ["spoiled_meat", 20], ["crystal", 10], ["oil", 4], ["polymer", 8]] as const) items.mint(boxes[1]!, id(name), n);
  h.world.tick += 16 * TICK_RATE;
  const wants = col.wants(c, at);
  expect(wants.map(w => h.reg.ids[w.item])).toEqual(["core:soul_ball", "core:narcotic"]);
  expect(wants[1]!.count).toBeGreaterThanOrEqual(12);
  expect([col.any(c, at), industry.plan(c, at, true).next?.key === "tame" || industry.plan(c, at, true).stuck.has(id("soul_ball"))]).toEqual([false, true]);
  // Made: now he goes, and the mortar is none of his way.
  items.mint(boxes[1]!, id("soul_ball"), 1);
  items.mint(boxes[1]!, id("narcotic"), wants[1]!.count);
  h.world.tick += 16 * TICK_RATE;
  expect([col.any(c, at), col.wants(c, at)]).toEqual([true, []]);
  const said = trip();
  expect(`${said.at(-1)} <- ${said.join(" | ")}`).toMatch(/^done: Tamed a trike/);
  expect(said.filter(w => w.startsWith("Making") && w.includes("tranquilizer arrow")).length).toBeLessThanOrEqual(2);
  expect(has("soul_ball_full")).toBe(1);
  h.host.shutdown();
});

test("Driven from a pen with the animal awake in it, he comes back to it, puts it to sleep there and tames it", () => {
  const { h, me, c, at, st, boxes, items, production, task, trip, look } = collector();
  const beast = creature(h, "trike", { x: at.x + 60, z: at.z + 5 }, 100);
  h.host.creatures.mind.stay(beast.e, h.world.tick + 3600 * TICK_RATE);
  look();
  const half = trip(6000, words => words.startsWith("Putting the trike to sleep"));
  expect(half.at(-1)).toBe("unfinished");
  expect(st.site!.pen).toMatchObject({ tame: true, pid: beast.rec.pid });
  // His sense of danger leaves the animal in the pen out of it.
  expect(production.collector.spares(c, beast.e)).toBe(true);
  // Another order later, as after a flight: the pen still stands, and so does his trip to it.
  production.interrupt(c, task);
  const again: ProductionTask = { ...task };
  expect(production.collector.any(c, at)).toBe(true);
  const said = trip(6000, undefined, again);
  expect(`${said.at(-1)} <- ${said.join(" | ")}`).toMatch(/^done: Tamed a trike/);
  expect(said.some(w => w.startsWith("Setting out the pen"))).toBe(false);
  expect(boxes.reduce((n, b) => n + items.inv(b).total(id("soul_ball_full")), items.inv(me).total(id("soul_ball_full")))).toBe(1);
  expect(st.site!.pen).toBeUndefined();
  h.host.shutdown();
});

test("With no berries left for an animal that sleeps he goes home at once, and he sets out with some of his own and no thirst", () => {
  const { h, me, c, at, st, items, production, trip, look } = collector();
  const beast = creature(h, "parasaur", { x: at.x + 60, z: at.z + 5 }, 90);
  h.host.creatures.mind.stay(beast.e, h.world.tick + 3600 * TICK_RATE);
  look();
  const v = me.vitals!, water = v.value[V_WATER]!;
  v.value[V_WATER] = 0.3 * v.max[V_WATER]!;
  expect(production.collector.any(c, at)).toBe(false);
  v.value[V_WATER] = water;
  expect(production.collector.any(c, at)).toBe(true);
  trip(6000, words => words.startsWith("Putting the parasaur to sleep"));
  // Twice what it eats, and forty for himself: on a long way to water he once ate all he had brought.
  const bag = items.inv(me), berry = id("berry");
  expect(bag.total(berry)).toBeGreaterThanOrEqual(44);
  bag.take(berry, bag.total(berry));
  const before = h.world.tick, said = trip();
  expect(said.at(-1)).toBe("blocked: I have no berries left for it");
  expect((h.world.tick - before) / TICK_RATE).toBeLessThan(180);
  expect(st.site!.pen).toBeUndefined();
  h.host.shutdown();
});

test("A catch that a broken-off trip left in his pack he brings home first, to the vault, and his player's own animals stay where they are", () => {
  const { h, ada, me, c, at, st, boxes, items, production, task, trip, look } = collector(), { collector: col, industry } = production, full = id("soul_ball_full");
  const beast = creature(h, "parasaur", { x: at.x + 60, z: at.z + 5 }, 80);
  h.host.creatures.mind.stay(beast.e, h.world.tick + 3600 * TICK_RATE);
  look();
  // Driven off on the way home, with the animal in its ball on his hotbar.
  expect(trip(6000, words => words.startsWith("Bringing my")).at(-1)).toBe("unfinished");
  production.interrupt(c, task);
  expect([col.bringing(me), items.inv(me).total(full), st.site!.tames!.map(t => t.pid)]).toEqual([true, 1, [beast.rec.pid]]);
  // He gave it a name, and tells it.
  const { name } = st.site!.tames![0]!;
  expect([name!.length > 0, beast.rec.name]).toEqual([true, name!]);
  expect(h.say(ada, "ee dinos").join("\n")).toContain(`${name} (parasaur ${st.site!.tames![0]!.level})`);
  // The next thing he does is to bring it home, into the vault that stands there by now.
  const pilot = h.host.ee.work!.pilot, kind = id("soul_vault");
  const vault = h.host.fixtures.ensure(h.world.structs.add(kind, at.x, at.y + h.reg.halfY[kind]!, at.z + 6, 0, me.team, 2000));
  for (const tool of ["pick_metal", "hatchet_metal"]) items.mint(me, id(tool), 1);
  expect(pilot.next(c, st)).toMatchObject({ auto: "deliver", item: TAME_ITEM });
  const said = trip(3000, undefined, { ...task });
  expect(said.at(-1)).toBe("done: Brought the parasaur home");
  expect([items.inv(vault).total(full), items.inv(me).total(full), col.bringing(me)]).toEqual([1, 0, false]);
  // An animal in its ball that is not of his taming is his player's: it is no load of his, wherever it lies.
  const slot = items.inv(vault).item.indexOf(full);
  expect(items.inv(vault).refOf(slot)).toBe(beast.rec.pid);
  const moves = () => industry.plan(c, at, true).steps.filter(s => s.kind === "move" && s.item === full).length;
  expect(items.move(vault, slot, boxes[0]!, items.inv(boxes[0]!).item.indexOf(0), 1)).toBe(1);
  h.run(100);
  expect(moves()).toBe(1);
  // Age the catch out of the recent sixty, then hand the animal to another tribe.
  st.site!.tames = [];
  expect([moves(), col.balls(me, items.inv(boxes[0]!)).length]).toEqual([1, 1]);
  beast.rec.team = me.team + 1;
  expect([moves(), col.balls(me, items.inv(boxes[0]!))]).toEqual([0, []]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("One that stands with others of its kind he leaves alone, and takes the next of his list", () => {
  const { h, me, c, at, st, production, look } = collector();
  const herd = [creature(h, "trike", { x: at.x + 60, z: at.z }, 150), creature(h, "trike", { x: at.x + 75, z: at.z }, 5)], lone = creature(h, "trike", { x: at.x - 60, z: at.z }, 110);
  for (const b of [...herd, lone]) h.host.creatures.mind.stay(b.e, h.world.tick + 3600 * TICK_RATE);
  look();
  expect(st.site!.finds!.map(f => f.level)).toEqual([150, 110]);
  expect((production.collector as unknown as { choose(...a: unknown[]): { find: { pid: number } } }).choose(c, me, st.site, at).find.pid).toBe(lone.rec.pid);
  h.host.shutdown();
});

for (const [species, level] of [["trike", 150], ["tek_trike", 150], ["parasaur", 60], ["tek_parasaur", 150], ["stego", 100], ["carbonemys", 100]] as const) {
  const name = nameOf("core:" + species);
  test(`He pens a ${name} of level ${level}, puts it to sleep, feeds it, waits until it is his and brings it home in a ball`, () => {
    const { h, me, c, at, st, boxes, items, production, trip, look, pins } = collector();
    const beast = creature(h, species, { x: at.x + 60, z: at.z + 5 }, level);
    h.host.creatures.mind.stay(beast.e, h.world.tick + 3600 * TICK_RATE);
    look();
    expect(pins()).toEqual([`${name} ${level}`]);
    expect(production.collector.any(c, at)).toBe(true);
    const health = me.vitals!.at(V_HEALTH, h.world.tick), said = trip();
    // All he said is told with the end, for the day this fails.
    expect(`${said.at(-1)} <- ${said.join(" | ")}`).toMatch(new RegExp(`^done: Tamed a ${name}, level \\d+`));
    // A carbonemys he puts to sleep in the open, stepping away from it.
    const penned = species !== "carbonemys";
    const order = ["Going to tame", ...penned ? ["Placed stone"] : [], "Putting the", ...penned ? ["Taking the pen up"] : [], "Feeding the", "Watching over", `Taking my ${name}`];
    // The first time he said each, in the order he said them.
    expect([...new Set(said.flatMap(w => order.filter(words => w.startsWith(words))))]).toEqual(order);
    // It lies in its ball in a box at home, grown by its taming, and is on his list of those he has.
    expect(boxes.reduce((n, b) => n + items.inv(b).total(id("soul_ball_full")), 0)).toBe(1);
    expect(st.site!.tames).toMatchObject([{ species: "core:" + species }]);
    expect(st.site!.tames![0]!.level).toBeGreaterThan(level);
    expect([st.site!.pen, st.site!.finds, pins()]).toEqual([undefined, [], []]);
    expect(me.vitals!.at(V_HEALTH, h.world.tick)).toBeGreaterThanOrEqual(0.9 * health);
    expect(items.audit()).toEqual([]);
    h.host.shutdown();
  });
}
