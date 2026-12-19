// Trap and arrows (server/ee/trap.ts): he pens what gives keratin and fights back, shoots it from outside the pen,
// takes the body apart and takes the pen up again.

import { expect, test } from "bun:test";
import { draw } from "../../server/ee/blueprints.ts";
import { EE } from "../../server/ee/ee.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import type { EntityRecord } from "../../server/records.ts";
import { STAT_HEALTH, STAT_WEIGHT } from "../../server/survival.ts";
import { validSite } from "../../server/ee/homestead.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { compile } from "../../shared/autopilot/layout.ts";
import { pen } from "../../shared/autopilot/projects.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { JET_CUIRASS } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { camp, creature, id, pos, restart, survivor, until } from "../kit/kit.ts";
import type { Harness } from "../fixtures/net.ts";

/** A finished home on open ground with a smithy and the goods a crossbow, arrows and a pen take, and him beside it. */
function hunter(save = false) {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 }, save });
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
  // A grown survivor's back: a pen in stone weighs 144.
  for (let i = 0; i < 40; i++) h.host.progression.spend(me, STAT_WEIGHT);
  me.engrams.push(...["template_hammer", "crossbow", "arrow_stone", "piece_foundation_stone", "piece_fence_foundation_stone", "piece_half_wall_stone", "piece_railing_stone"].map(name => id("engram-" + name)));
  const stock = (rec: EntityRecord, goods: Record<string, number>) => {
    for (const [name, n] of Object.entries(goods)) items.mint(rec, id(name), n);
  };
  stock(boxes[0]!, { stone: 2400, wood: 1600, thatch: 900 });
  stock(boxes[1]!, { fiber: 700, flint: 120, ingot: 40, hide: 20 });
  stock(me, { hatchet_metal: 1 });
  const task: ProductionTask = { mode: "works", item: id("keratin"), amount: 12, plan: 0, autopilot: true, approved: "menu", home: st.home, stores: st.boxes, anchor: { x: at.x, z: at.z } };
  return { h, ada, me, c, at, st, boxes, items, production, task, hunt: hunting(h, ada, task) };
}

/** His trip, a step at a time, as his own work runs it: a walk by the walker, and time for his hands and his arrows. */
function hunting(h: Harness, ada: ClientSession, task: ProductionTask) {
  const c = h.client(ada)!, { led } = h.host, production = h.host.ee.work!.production;
  return (most = 4000, until_ = (_: string) => false): string[] => {
    const said: string[] = [];
    for (let i = 0; i < most && !until_(said.at(-1) ?? ""); i++) {
      // His work holds the lead all through: his aim and his trigger are the lead's.
      if (!led.has(c)) expect(led.take(c)).toBe("");
      const step = production.next(c, task);
      if (said[said.length - 1] !== step.words.replace(/\d+/g, "#")) said.push(step.words.replace(/\d+/g, "#"));
      if (step.kind === "done" || step.kind === "blocked") return [...said, step.kind];
      if (step.kind === "go") {
        expect(led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, fly: step.fly !== false, ...(step.pad === false && { pad: false }) })).toBe("");
        until(h, () => led.progress(c) === null, 90);
      } else if (step.kind === "wait") h.run(step.wake !== undefined ? Math.max(33, (step.wake - h.world.tick) * 1000 / TICK_RATE) : 150);
      else throw new Error(`${step.kind}: ${step.words} (after ${said.slice(-4).join(" | ")})`);
    }
    return [...said, "unfinished"];
  };
}

/** How many pieces of a pen stand in the world. */
function pieces(h: Harness): number {
  const kinds = ["foundation_stone", "fence_foundation_stone", "railing_stone"].map(name => id(name));
  let n = 0;
  for (const t of h.world.structs.chunks) for (let s = 0; t && s < t.high; s++) if (kinds.includes(t.kind[s]!)) n++;
  return n;
}

test("A pen draws as a plan the game takes on open ground: footings first, a low wall on each", () => {
  const { h, me, at, production } = hunter();
  for (const [cells, wall] of [[3, "half_wall"], [2, "railing"]] as const) {
    const project = pen(cells, wall), laid = compile(project.layout);
    expect(laid.problems).toEqual([]);
    // One foundation by its corner begins the plan: the game fills a new frame from nothing else.
    expect([laid.counts.foundation, laid.counts.fence_foundation, laid.counts[wall]]).toEqual([1, 4 * cells, 4 * cells]);
    const d = draw(h.reg, project);
    expect(d.placed.n).toBe(8 * cells + 1);
    // Every piece of it is judged fine where the ground is open, forty metres from his house.
    expect(production.projects.groundAt(me, d, at.x + 40, at.z + 10)).toBeDefined();
  }
  // One and the same pen is drawn once.
  expect(pen(3, "half_wall")).toBe(pen(3, "half_wall"));
  h.host.shutdown();
});

test("He pens a trike, shoots it from outside, takes its keratin and takes the pen up again", () => {
  const { h, ada, me, c, at, boxes, items, production, task, hunt } = hunter();
  const trike = creature(h, "trike", { x: at.x + 60, z: at.z + 5 });
  h.host.creatures.mind.stay(trike.e, h.world.tick + 3600 * TICK_RATE);
  expect(production.trap.any(c, at)).toBe(true);
  const health = me.vitals!.at(V_HEALTH, h.world.tick);
  const said = hunt();
  // What he said on the way is told with the end, for the day this fails.
  expect(`${said[said.length - 1]}: ${said.join(" | ")}`).toMatch(/^done: /);
  expect(said.join(" | ")).toContain("Shooting the trike");
  // It is dead, he is unhurt, and the keratin is his.
  const lives = h.host.records.byPid.get(trike.rec.pid);
  expect(!lives || !!lives.corpse || !!lives.dead).toBe(true);
  // In this order: the pen, the arrows, the pen again while it can be lifted whole, the body, and home.
  const order = ["Set out the pen", "Placed stone", "Shooting the trike", "Taking the pen up", "Taking keratin from the trike", "Coming home from the hunt", "Brought # keratin home"];
  const turn = order.map(words => said.findIndex(w => w.startsWith(words)));
  expect(turn.every((i, k) => i >= 0 && (k === 0 || i > turn[k - 1]!))).toBe(true);
  expect(me.vitals!.at(V_HEALTH, h.world.tick)).toBeGreaterThanOrEqual(health);
  expect(task.made).toBeGreaterThan(0);
  expect(items.inv(me).total(id("keratin"))).toBe(task.made!);
  // The pen is up again: no piece of it stands. What the game let him lift whole is put away in his boxes for the next
  // hunt, and what had stood too long for that came down for half its stone, wood and thatch.
  expect(pieces(h)).toBe(0);
  const stored = (name: string) => boxes.reduce((n, r) => n + items.inv(r).total(id(name)), 0), carried = (name: string) => items.inv(me).total(id(name));
  expect(stored("piece_railing_stone")).toBeGreaterThan(0);
  expect(["piece_foundation_stone", "piece_fence_foundation_stone", "piece_railing_stone"].map(carried)).toEqual([0, 0, 0]);
  // He is home.
  expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z)).toBeLessThan(8);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("His crossbow breaks with the trike penned: he mends it with what he carries, and shoots on", () => {
  const { h, at, me, items, task, hunt } = hunter();
  const trike = creature(h, "trike", { x: at.x + 60, z: at.z + 5 }), inv = items.inv(me), crossbow = id("crossbow");
  h.host.creatures.mind.stay(trike.e, h.world.tick + 3600 * TICK_RATE);
  hunt(4000, words => words.startsWith("Shooting the trike"));
  const bow = inv.item.indexOf(crossbow);
  expect([bow >= inv.hotbar, inv.dur[bow]! > 0]).toEqual([true, true]);
  inv.dur[bow] = 0;
  inv.touch(bow);
  const said = hunt();
  expect(`${said[said.length - 1]}: ${said.join(" | ")}`).toMatch(/^done: /);
  const order = ["My crossbow is broken", "Mended ", "Shooting the trike", "Taking keratin from the trike"].map(words => said.findIndex(w => w.startsWith(words)));
  // It is mended where he stands, out of his pack, and he does not shoot before it is.
  expect(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1]!))).toBe(true);
  expect(said.slice(0, order[2]).some(w => w.startsWith("Going to large"))).toBe(false);
  // The one he had, and no second.
  expect([inv.total(crossbow), task.made! > 0, items.audit()]).toEqual([1, true, []]);
  h.host.shutdown();
});

test("With a broken crossbow on his hotbar and a sound one in his pack, it is the sound one he takes in hand", () => {
  const { h, c, me, items, production } = hunter(), inv = items.inv(me), crossbow = id("crossbow"), { projects } = production;
  items.mint(me, crossbow, 1);
  expect([projects.hold(c, me, crossbow), inv.item[inv.hotbar + me.held]]).toEqual([true, crossbow]);
  inv.dur[inv.hotbar + me.held] = 0;
  inv.touch(inv.hotbar + me.held);
  // None that shoots: he does not take the broken one in hand for it.
  expect(projects.hold(c, me, crossbow)).toBe(false);
  items.mint(me, crossbow, 1);
  expect([projects.hold(c, me, crossbow), inv.item[inv.hotbar + me.held], inv.dur[inv.hotbar + me.held]! > 0]).toEqual([true, crossbow, true]);
  expect([inv.total(crossbow), items.audit()]).toEqual([2, []]);
  h.host.shutdown();
});

test("A pen that stands when the server restarts is in his mind after it: he comes back to it and takes it up", () => {
  const { h, st, at, c, task, hunt } = hunter(true);
  const trike = creature(h, "trike", { x: at.x + 60, z: at.z + 5 });
  h.host.creatures.mind.stay(trike.e, h.world.tick + 3600 * TICK_RATE);
  hunt(4000, said => said.startsWith("Shooting the trike"));
  expect(pieces(h)).toBe(25);
  // The pen is kept with his home, and its pieces are counted apart from what he builds to last.
  expect(st.site!.pen).toMatchObject({ species: "core:trike", pid: trike.rec.pid });
  expect(validSite(JSON.parse(JSON.stringify(st.site)))).toBe(true);
  expect(validSite({ ...JSON.parse(JSON.stringify(st.site)), pen: { species: 4 } })).toBe(false);
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false }), now = again.client(back)!;
    expect(pieces(again)).toBe(25);
    expect(again.host.ee.state(now)!.site!.pen?.w.fr).toBe(st.site!.pen!.w.fr);
    expect(again.host.ee.work!.production.trap.any(now, at)).toBe(true);
    const said = hunting(again, back, { ...task, made: 0 })();
    expect(`${said[said.length - 1]}: ${said.slice(-10).join(" | ")}`).toMatch(/^(done|blocked): /);
    // Whether the trike was still in it or not, nothing of the pen is left, and nothing of it in his mind.
    expect(pieces(again)).toBe(0);
    expect(again.host.ee.state(now)!.site!.pen).toBeUndefined();
    expect(again.host.items.audit()).toEqual([]);
  } finally {
    again.host.shutdown();
  }
  void c;
});

test("With a full hotbar he puts the second of two bows in his pack, and goes with the crossbow in hand", () => {
  const { h, c, me, items, production } = hunter(), inv = items.inv(me), bar = Array.from({ length: 10 }, (_, i) => inv.hotbar + i);
  // What one home's hunter carried on sixty-eight flights to a trike, of which he shot none.
  const names = ["hatchet", "pick", "bow", "bow", "rifle", "template_hammer", "pick_metal", "shotgun", "hatchet_metal", "bola"];
  for (const s of bar) if (!inv.item[s]) {
    const name = names.find(n => bar.filter(b => inv.item[b] === id(n)).length < names.filter(k => k === n).length)!;
    inv.item[s] = id(name);
    inv.count[s] = 1;
    inv.dur[s] = items.maxDur(id(name), 0);
    inv.touch(s);
  }
  items.mint(me, id("crossbow"), 1);
  expect([bar.every(s => inv.item[s]), bar.some(s => inv.item[s] === id("crossbow"))]).toEqual([true, false]);
  expect(production.projects.hold(c, me, id("crossbow"))).toBe(true);
  expect([inv.item[inv.hotbar + me.held], bar.filter(s => inv.item[s] === id("bow")).length, inv.total(id("bow"))]).toEqual([id("crossbow"), 1, 2]);
  h.host.shutdown();
});

test("One that has its tail to him he walks round to the front of, and does not shoot in the shell", () => {
  const { h, c, at, items, task, hunt } = hunter();
  const turtle = creature(h, "carbonemys", { x: at.x + 50, z: at.z + 10 }), { ents } = h.world;
  // It faces away from his house, and does not stir until it is struck.
  ents.yaw[turtle.e] = Math.round(Math.atan2(50, 10) / (2 * Math.PI) * 65536) & 0xffff;
  h.host.creatures.mind.stay(turtle.e, h.world.tick + 3600 * TICK_RATE);
  const health = turtle.rec.vitals!.max[V_HEALTH]! / 1e6;
  const said = hunt();
  expect(`${said[said.length - 1]}: ${said.slice(-12).join(" | ")}`).toMatch(/^done: /);
  expect(task.made).toBeGreaterThan(0);
  // Into the shell an arrow takes four: at that he would have spent them all and not have had it.
  const shot = 40 - items.inv(h.host.records.byPid.get(c.pid)!).total(id("arrow_stone"));
  expect(shot).toBeLessThan(3 * health / 95);
  h.host.shutdown();
});

test("A carbonemys he shoots in the open, stepping away when it comes near, with no pen", () => {
  const { h, me, c, at, items, task, hunt, production } = hunter();
  const turtle = creature(h, "carbonemys", { x: at.x + 50, z: at.z + 10 });
  expect(production.trap.any(c, at)).toBe(true);
  const most = me.vitals!.max[V_HEALTH]!;
  const said = hunt();
  expect(`${said[said.length - 1]}: ${said.slice(-12).join(" | ")}`).toMatch(/^done: /);
  const lives = h.host.records.byPid.get(turtle.rec.pid);
  expect(!lives || !!lives.corpse || !!lives.dead).toBe(true);
  expect(said).toContain("Going after a carbonemys");
  expect(said).toContain("Stepping away from the carbonemys");
  expect(said.some(w => /\bpen\b/.test(w))).toBe(false);
  expect(task.made).toBeGreaterThan(0);
  // It hardly reached him: it walks at two metres a second, and he does not let it come near.
  expect(me.vitals!.at(V_HEALTH, h.world.tick)).toBeGreaterThan(0.8 * most);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("He crafts a gun and shells at home before hunting", () => {
  // Miami, 2026-12-19: no shells at home, so never the gun. The one lone trike in reach for a pen stood by a rex, the
  // stegos only the gun takes went unlooked at, and the house waited on paste for eight hours.
  const { h, me, c, at, boxes, items, production, task, hunt } = hunter();
  const { mind } = h.host.creatures, still = h.world.tick + 3600 * TICK_RATE;
  for (let i = 0; i < 20; i++) h.host.progression.spend(me, STAT_HEALTH);
  h.host.survival.add(me, V_HEALTH, 1e4);
  h.world.structs.add(id("mortar"), at.x - 2, at.y + h.reg.halfY[id("mortar")]!, at.z + 4, 0, me.team, 1000);
  me.engrams.push(...["shotgun", "round_shotgun", "round_pistol", "gunpowder", "sparkpowder"].map(name => id("engram-" + name)));
  for (const [name, n] of [["ingot", 260], ["flint", 500], ["charcoal", 400], ["hide", 60]] as const) expect(items.mint(boxes[1]!, id(name), n)).toBe(n);
  const stego = creature(h, "stego", { x: at.x + 60, z: at.z + 5 });
  mind.stay(stego.e, still);
  const has = (name: string) => [me, ...boxes].reduce((n, r) => n + items.inv(r).total(id(name)), 0);
  expect([has("shotgun"), has("round_shotgun")]).toEqual([0, 0]);
  expect(production.trap.any(c, at)).toBe(true);
  task.amount = 5;
  const said = hunt(8000);
  expect(`${said[said.length - 1]}: ${said.slice(-14).join(" | ")}`).toMatch(/^done: /);
  const down = (pid: number) => { const r = h.host.records.byPid.get(pid); return !r || !!r.corpse || !!r.dead; };
  expect(down(stego.rec.pid)).toBe(true);
  expect(said).toContain("Shooting the stego · # left");
  expect(has("shotgun")).toBe(1);
  expect(said.filter(w => /\bpen\b|fence|railing/.test(w))).toEqual([]);
  expect(task.made).toBeGreaterThan(5);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A flight suit extends his range for known prey and never shortens it", () => {
  const { h, c, at, st, production } = hunter();
  const trike = creature(h, "trike", { x: at.x + 60, z: at.z + 5 });
  h.host.creatures.mind.stay(trike.e, h.world.tick + 3600 * TICK_RATE);
  // What he found is kept for twenty seconds: each question here is asked after that.
  const any = () => {
    h.world.tick += 21 * TICK_RATE;
    return production.trap.any(c, at);
  };
  // On foot he goes PreyFarMetres from home and no farther: the trike at 60 m is none of his.
  h.host.tune.read("PreyFarMetres=40\nPreyFlyMetres=200\n");
  expect(any()).toBe(false);
  // With the cuirass on him the suit flies him, and he goes PreyFlyMetres.
  h.world.ents.jetGear[c.ent] = JET_CUIRASS;
  expect(any()).toBe(true);
  // A suit his player forbids him flies him nowhere.
  st.policy = { ...EE_DEFAULTS, suit: false };
  expect(any()).toBe(false);
  st.policy = { ...EE_DEFAULTS };
  // A file that sets the flying reach under the walking one takes nothing from him: flying he goes no less far than on foot.
  h.host.tune.read("PreyFarMetres=100\nPreyFlyMetres=20\n");
  expect(any()).toBe(true);
  h.host.shutdown();
});

test("He plans without a gun when he cannot learn its engrams", () => {
  const { h, me, c, at, production } = hunter();
  me.own(EE).engram = "ask";
  const stego = creature(h, "stego", { x: at.x + 60, z: at.z + 5 });
  h.host.creatures.mind.stay(stego.e, h.world.tick + 3600 * TICK_RATE);
  // A stego is for the gun alone: with neither the gun nor the knowing of it, there is nothing for him to hunt.
  expect(production.trap.any(c, at)).toBe(false);
  h.host.shutdown();
});

test("With a shotgun he hunts in the open, the stego before the nearer trike, and goes home when the next is further than home", () => {
  const { h, ada, me, c, at, boxes, items, production, task, hunt } = hunter();
  const { mind } = h.host.creatures, still = h.world.tick + 3600 * TICK_RATE;
  for (let i = 0; i < 20; i++) h.host.progression.spend(me, STAT_HEALTH);
  h.host.survival.add(me, V_HEALTH, 1e4);
  items.mint(boxes[1]!, id("shotgun"), 1);
  items.mint(boxes[1]!, id("round_shotgun"), 50);
  const trike = creature(h, "trike", { x: at.x - 45, z: at.z + 5 }), stego = creature(h, "stego", { x: at.x + 60, z: at.z + 5 });
  for (const t of [trike, stego]) mind.stay(t.e, still);
  expect(production.trap.any(c, at)).toBe(true);
  // What he is short of the stego gives by itself. He would go on to the trike for more.
  task.amount = 5;
  const said = hunt();
  expect(`${said[said.length - 1]}: ${said.slice(-14).join(" | ")}`).toMatch(/^done: /);
  const down = (pid: number) => { const r = h.host.records.byPid.get(pid); return !r || !!r.corpse || !!r.dead; };
  expect([down(stego.rec.pid), down(trike.rec.pid)]).toEqual([true, false]);
  expect(said).toContain("Shooting the stego · # left");
  // No pen was made, carried or laid, and he did not back away.
  expect(said.filter(w => /\bpen\b|fence|railing|Stepping/.test(w))).toEqual([]);
  expect(task.made).toBeGreaterThan(5);
  expect(Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z)).toBeLessThan(8);
  expect(me.vitals!.at(V_HEALTH, h.world.tick)).toBeGreaterThan(0.5 * me.vitals!.max[V_HEALTH]!);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("Short of more than one gives, he goes from one trike to the next, and leaves two that stand together", () => {
  const { h, at, c, items, task, hunt, production } = hunter();
  const { mind } = h.host.creatures, still = h.world.tick + 3600 * TICK_RATE;
  // Two side by side, whose calls reach each other: the nearest of all, and no game for him.
  const pair = [creature(h, "trike", { x: at.x + 35, z: at.z - 20 }), creature(h, "trike", { x: at.x + 43, z: at.z - 20 })];
  for (const t of pair) mind.stay(t.e, still);
  expect(production.trap.any(c, at)).toBe(false);
  const lone = [creature(h, "trike", { x: at.x - 50, z: at.z + 10 }), creature(h, "trike", { x: at.x + 5, z: at.z + 70 })];
  for (const t of lone) mind.stay(t.e, still);
  h.world.tick += 21 * TICK_RATE;
  expect(production.trap.any(c, at)).toBe(true);
  task.amount = 5000;
  const said = hunt(9000);
  expect(`${said[said.length - 1]}: ${said.slice(-12).join(" | ")}`).toMatch(/^done: /);
  // Both of the lone ones are down in one trip: he set out once, and came home once.
  const down = (pid: number) => { const r = h.host.records.byPid.get(pid); return !r || !!r.corpse || !!r.dead; };
  expect([...lone, ...pair].map(t => down(t.rec.pid))).toEqual([true, true, false, false]);
  expect([said.filter(w => w === "Set out the pen").length, said.filter(w => w === "Coming home from the hunt").length]).toEqual([2, 1]);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});
