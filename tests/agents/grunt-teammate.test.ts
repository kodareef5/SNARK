// Grunt as a teammate on a real server, in process, with the rules alone and no model: it joins its owner's tribe by
// itself and turns a stranger's down, finds its owner on the map out of sight, hands its owner what it gathered, and
// goes to a pin and to a place said in the map screen's numbers.

import { expect, test } from "bun:test";
import { Endpoint } from "../../grunt/endpoint.ts";
import { memoryLink } from "../../grunt/link.ts";
import type { HarvestFind } from "../../grunt/skills.ts";
import { Runtime } from "../../grunt/runtime.ts";
import { type Clock, Session } from "../../grunt/session.ts";
import { SNARK_CAPABILITIES, SNARK_LIMITS } from "../../agent/gateway.ts";
import { SnarkWorld } from "../../agent/grunt.ts";
import type { Answer } from "../../agent/mcp.ts";
import { Agent } from "../../agent/tools.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { nodesOf, standFacing } from "../fixtures/gather.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";

async function team(settings: string[] = []) {
  const config = loadConfig({ gus: ["[ServerSettings]", ...settings].join("\n"), game: "" }).rules;
  const h = new Harness({}, 1, 60, { dev: true, config });
  const g = flatGround(h, 40, 80);
  const s = h.join("Scout", {}, { manual: true });
  const world = new SnarkWorld(new Agent(s), "Scout");
  const endpoint = (world: SnarkWorld) => new Endpoint(world, { capabilities: () => world.capabilities(SNARK_CAPABILITIES), limits: SNARK_LIMITS, game: { name: "SNARK", version: "0" }, tickMs: 1000 / 60 });
  const ep = endpoint(world);
  const mako = new Agent(h.join("Mako", {}, { manual: true }), { console: true });
  const makoWorld = new SnarkWorld(mako, "Mako");
  const makoEndpoint = endpoint(makoWorld);
  const nico = new Agent(h.join("Nico", {}, { manual: true }), { console: true });
  const timers: { every: number; next: number; fn: () => void; on: boolean }[] = [];
  let now = 0;
  const clock: Clock = {
    now: () => now,
    every: (ms, fn) => {
      const t = { every: ms, next: now + ms, fn, on: true };
      timers.push(t);
      return () => void (t.on = false);
    },
  };
  const run = (ms: number) =>
    h.run(ms, (t) => {
      world.step(t), ep.afterStep(), makoWorld.step(t), makoEndpoint.afterStep(), nico.tick(t);
      now = world.t;
      for (const tm of timers) {
        while (tm.on && now >= tm.next) {
          tm.next += tm.every;
          tm.fn();
        }
      }
    });
  /** Runs the world until `done` holds or `ms` pass, a slice at a time, letting promises settle between. */
  const until = async (done: () => boolean, ms: number): Promise<boolean> => {
    for (let t = 0; t < ms && !done(); t += 100) {
      await new Promise((r) => setImmediate(r));
      run(100);
    }
    return done();
  };
  const call = async (agent: Agent, tool: string, args: Record<string, unknown>): Promise<Answer> => {
    let out: Answer | undefined;
    void agent.call(tool, args)!.then((a) => (out = a));
    await until(() => out !== undefined, 30_000);
    return out!;
  };
  const typed = (agent: Agent, line: string) => call(agent, "console", { line });
  run(800);
  for (const a of [mako, nico]) await typed(a, "enablecheats");
  h.say(s, "enablecheats");
  h.say(s, `tp ${g.x + 20} ${g.z + 10}`);
  await typed(mako, `tp ${g.x + 22} ${g.z + 10}`);
  await typed(nico, `tp ${g.x + 18} ${g.z + 10}`);
  run(500);
  const connect = async (name: string, endpoint: Endpoint, owners: string[]) => {
    const session = new Session(memoryLink((send) => endpoint.connect(send)), clock);
    const rt = new Runtime({ session, clock, owners, seed: 5 });
    await rt.connect(name);
    rt.run();
    return rt;
  };
  const rt = await connect("Scout", ep, ["Mako"]);
  const lead = () => connect("Mako", makoEndpoint, []);
  run(600);
  return { h, g, s, rt, mako, nico, run, until, call, typed, lead };
}

test("two Grunts form a tribe, decline a stranger and find each other on the map", async () => {
  const t = await team();
  await t.typed(t.nico, "tribe create Wolves");
  await t.typed(t.nico, "tribe invite Scout");
  expect(await t.until(() => t.rt.trace.of("team").length > 0, 5000)).toBe(true);
  expect(t.rt.trace.of("team").at(-1)).toMatchObject({ by: "Nico", yes: false });
  await t.until(() => !t.s.tribe.invite, 5000);
  expect(t.s.tribe.name).toBe("");

  const lead = await t.lead();
  const act = async (args: Record<string, unknown>, director = lead) => {
    const job = director.start("team", args);
    expect(await t.until(() => job.status !== "running", 10_000)).toBe(true);
    return job.result;
  };
  expect(await act({ op: "create", name: "Reef" })).toMatchObject({ status: "done", summary: expect.stringContaining("Reef") });
  expect(await act({ op: "invite", who: "Nobody" })).toMatchObject({ status: "blocked", summary: expect.stringContaining("Nobody") });
  await t.typed(t.mako, `tp ${t.g.x + 20} ${t.g.z + 32}`);
  expect(await act({ op: "invite", who: "Scout" })).toMatchObject({ status: "blocked", summary: expect.stringContaining("too far away") });
  await t.typed(t.mako, `tp ${t.g.x + 22} ${t.g.z + 10}`);
  expect(await act({ op: "invite", who: "Scout" })).toMatchObject({ status: "done", summary: expect.stringContaining("Scout") });
  expect(await t.until(() => t.rt.belief.self?.team?.name === "Reef", 10_000)).toBe(true);
  expect(t.rt.trace.of("team").at(-1)).toMatchObject({ by: "Mako", yes: true });
  expect(t.rt.summary()).toMatchObject({ team: { name: "Reef" }, owner: { name: "Mako", seen: "in sight" } });

  expect(await act({ op: "invite", who: "Nico" }, t.rt)).toMatchObject({ status: "blocked", summary: expect.stringContaining("owner may invite") });

  // Mako goes 60 m off, out of the survivor's view of players (tp is instant): the map shows the mate, and walk_to owner goes there.
  await t.typed(t.mako, `tp ${t.g.x + 20} ${t.g.z + 72}`);
  expect(await t.until(() => (t.rt.summary().owner as { distance?: string } | undefined)?.distance !== undefined && t.rt.belief.owner()!.pos[2] < -t.g.z - 50, 15_000)).toBe(true);
  const go = t.rt.start("walk_to", { to: "owner" });
  expect(await t.until(() => go.status !== "running", 90_000)).toBe(true);
  expect(go.status).toBe("done");
  expect(Math.hypot(t.s.own.x - t.mako.session.own.x, t.s.own.z - t.mako.session.own.z)).toBeLessThan(6);
});

test("too heavy to walk, give leaves some on the ground, says where, and brings the rest", async () => {
  const t = await team();
  await t.typed(t.mako, `tp ${t.g.x + 20} ${t.g.z + 40}`);
  t.h.say(t.s, "give wood 30");
  t.h.say(t.s, "give stone 260");
  expect(await t.until(() => !!t.rt.belief.self?.status.includes("overloaded"), 10_000)).toBe(true);
  const gave = t.rt.start("give", {});
  expect(await t.until(() => gave.status !== "running", 90_000)).toBe(true);
  expect(gave.status).toBe("done");
  expect(gave.result!.summary).toMatch(/I had to leave on the ground at .* to be able to walk/);
  expect(Math.hypot(t.s.own.x - t.mako.session.own.x, t.s.own.z - t.mako.session.own.z)).toBeLessThan(6);
});

test("give puts what it gathered at its owner's feet, and it goes to a pin and to a place in the map's numbers", async () => {
  const t = await team();
  t.h.say(t.s, "give wood 30");
  t.h.say(t.s, "give stone 12");
  t.h.say(t.s, "give hatchet 1");
  t.run(800);
  const gave = t.rt.start("give", {});
  expect(await t.until(() => gave.status !== "running", 30_000)).toBe(true);
  expect(gave.status).toBe("done");
  expect(gave.result?.data?.given).toEqual({ wood: 30, stone: 12 });
  // The hatchet is gear, and stays.
  expect(t.s.inventory!.total(t.h.reg.index.get("core:hatchet")!)).toBe(1);
  const bags = ((await t.call(t.mako, "observe", { radius: 8 })).box as unknown[][] | undefined) ?? [];
  expect(bags.length).toBeGreaterThan(0);

  // A pin the owner drops: travel to it.
  await t.typed(t.mako, "tribe create Reef");
  await t.typed(t.mako, "tribe invite Scout");
  await t.until(() => t.rt.belief.self?.team?.name === "Reef", 10_000);
  const dropped = await t.call(t.mako, "pin", { kind: "resource", x: t.g.x + 10, z: t.g.z + 50, label: "rocks" });
  expect(dropped.state).toBe("done");
  expect(await t.until(() => t.rt.belief.marks.length > 0, 15_000)).toBe(true);
  const mark = t.rt.belief.marks[0]!;
  expect(t.rt.summary().pins).toMatchObject([{ id: mark.id, kind: "resource", label: "rocks", by: "Mako" }]);
  const there = t.rt.start("travel", { pin: mark.id });
  expect(await t.until(() => there.status !== "running", 90_000)).toBe(true);
  expect(Math.hypot(t.s.own.x - (t.g.x + 10), t.s.own.z - (t.g.z + 50))).toBeLessThan(5);

  // A place as the map screen gives it: back near the start.
  const ref = t.rt.belief.reference!;
  const want = { x: -(t.g.x + 25), z: -(t.g.z + 15) };
  const a = (want.z - ref.origin[1]) / ref.unit, b = (want.x - ref.origin[0]) / ref.unit;
  const back = t.rt.start("walk_to", { map: [Math.round(a * 10) / 10, Math.round(b * 10) / 10] });
  expect(await t.until(() => back.status !== "running", 90_000)).toBe(true);
  expect(back.status).toBe("done");
  expect(Math.hypot(t.s.own.x - (t.g.x + 25), t.s.own.z - (t.g.z + 15))).toBeLessThan(8);
});

test("a grunt sees its earned points and can spend one to carry a heavier load", async () => {
  const t = await team();
  const spend = async (stat: string) => {
    const task = t.rt.start("level_up", { stat });
    expect(await t.until(() => task.status !== "running", 3000)).toBe(true);
    return task.result!;
  };
  expect(t.rt.summary().progression).toMatchObject({ level: 1, stat_points: 0 });
  expect(t.rt.belief.levelStats).toContain("weight");
  expect(t.rt.belief.levelStats).not.toContain("torpidity");
  expect((await spend("weight")).summary).toMatch(/no level points/);

  t.h.say(t.s, "addxp 5");
  t.run(300);
  const { level, xp, statPoints, engramPoints } = t.s.progress;
  expect(statPoints).toBe(1);
  expect(t.rt.summary().progression).toMatchObject({ level, xp, stat_points: statPoints, engram_points: engramPoints });
  expect((await spend("torpidity")).status).toBe("blocked");
  expect(t.s.progress.statPoints).toBe(statPoints);

  const [empty, before] = t.rt.belief.self!.vitals.weight!;
  const stone = t.s.registry.index.get("core:stone")!;
  t.h.say(t.s, `give stone ${Math.ceil((before + 1 - empty) / t.s.registry.weight[stone]!)}`);
  expect(await t.until(() => t.rt.belief.self!.status.includes("overloaded"), 3000)).toBe(true);
  const loaded = t.rt.belief.self!.vitals.weight![0];
  expect(await spend("weight")).toMatchObject({ status: "done", data: { raised: "weight" } });
  expect(await t.until(() => t.rt.belief.self?.stat_points === 0, 3000)).toBe(true);
  const weight = t.rt.belief.self!.vitals.weight!;
  expect(weight[0]).toBe(loaded);
  expect(weight[1]).toBeGreaterThan(loaded);
  expect(t.rt.belief.self!.status).not.toContain("overloaded");
  t.run(1200);
  expect(t.rt.belief.inventory?.weight).toEqual(weight);
  expect(t.rt.summary().progression).toMatchObject({ stat_points: 0, engram_points: engramPoints });
  expect((await spend("health")).summary).toMatch(/no level points/);
});

test("a 50x rock harvest keeps the requested materials and earlier supplies", async () => {
  const t = await team(["HarvestAmountMultiplier=50", "ItemStackSizeMultiplier=10"]);
  const rock = nodesOf(t.h, "core:rock", t.s.own.x, t.s.own.z)
    .find((r) => standFacing(t.h, t.s, t.h.pilots[0]!, r, 2));
  expect(rock).toBeDefined();
  t.h.say(t.s, "give wood 70");
  t.h.say(t.s, "give pick 1");
  t.h.say(t.s, "give stone 24");
  t.run(1500);
  const task = t.rt.start("gather", { items: { flint: 1, stone: 16 } });
  expect(await t.until(() => task.status !== "running", 45_000)).toBe(true);
  expect(task.result).toMatchObject({ status: "done" });
  expect(t.h.world.nodeField!.standing(rock!.chunk, rock!.index)).toBe(rock!.kind);
  expect(t.rt.belief.count("wood")).toBe(70);
  expect(t.rt.belief.count("pick")).toBe(1);
  expect(t.rt.belief.count("stone")).toBeGreaterThanOrEqual(24);
  expect(t.rt.belief.count("flint")).toBeGreaterThanOrEqual(1);
  expect(t.rt.belief.self!.status).not.toContain("overloaded");
  expect(t.rt.reports.some((r) => r.kind === "note" && r.data?.left)).toBe(true);
  expect(task.progress.rock).toMatchObject({ targets: 0, touched: [`n${rock!.chunk}.${rock!.index}`] });
  const stone = (task.result!.data!.finds as HarvestFind[]).find((f) => f.item === "stone")!;
  expect(stone.carrying).toBe(t.rt.belief.count("stone"));
  expect(stone.source).toMatchObject({ id: `n${rock!.chunk}.${rock!.index}`, name: "rock", map: expect.any(String) });
  expect(stone.last_drop?.count).toBeGreaterThan(0);
});

test("stone gathering reports ore at its source and can return for a pick load", async () => {
  const t = await team(["HarvestAmountMultiplier=50", "ItemStackSizeMultiplier=10"]);
  const vein = nodesOf(t.h, "core:metal_rock", t.s.own.x, t.s.own.z)
    .find((r) => standFacing(t.h, t.s, t.h.pilots[0]!, r, 2));
  expect(vein).toBeDefined();
  t.h.say(t.s, "give pick 1");
  t.run(1500);
  const stone = t.rt.start("gather", { items: { stone: 1 } });
  expect(await t.until(() => stone.status !== "running", 30_000)).toBe(true);
  expect(stone.status).toBe("done");
  const ore = (stone.result!.data!.finds as HarvestFind[]).find((f) => f.item === "ore")!;
  expect(ore.source).toMatchObject({ id: `n${vein!.chunk}.${vein!.index}`, name: "metal_rock" });
  expect(typeof ore.source.map).toBe("string");
  expect(ore.source.x).toBe(-Math.round(vein!.x));
  expect(ore.source.z).toBe(-Math.round(vein!.z));
  expect(ore.carrying).toBe(t.rt.belief.count("ore"));
  expect(ore.last_drop?.count).toBeGreaterThan(0);
  expect(ore.gathered).toBe(ore.carrying + ore.last_drop!.count);
  expect(Math.hypot(ore.source.x - ore.last_drop!.x, ore.source.z - ore.last_drop!.z)).toBeGreaterThan(0.5);
  expect(stone.result?.summary).toContain(`metal_rock at map ${ore.source.map}`);
  expect(stone.result?.summary).toContain(`Last dropped ${ore.last_drop!.count} ore at map ${ore.last_drop!.map}`);
  const requested = t.rt.start("gather", { items: { ore: ore.carrying + 1 } });
  expect(await t.until(() => requested.status !== "running", 30_000)).toBe(true);
  expect(requested.status).toBe("done");
  const carried = t.rt.belief.count("ore");
  expect(carried).toBeGreaterThan(ore.carrying);
  const harvest = t.rt.start("harvest", { target: ore.source.id, until: { ore: carried + 1 } });
  expect(await t.until(() => harvest.status !== "running", 30_000)).toBe(true);
  expect(harvest.result).toMatchObject({ status: "done", data: { finds: expect.arrayContaining([
    expect.objectContaining({ item: "ore", carrying: t.rt.belief.count("ore") }),
  ]) } });
});

test("an overloaded courier keeps the requested part of a stack for its owner", async () => {
  const t = await team(["ItemStackSizeMultiplier=10"]);
  await t.typed(t.mako, `tp ${t.g.x + 20} ${t.g.z + 40}`);
  t.h.say(t.s, "give stone 260");
  t.h.say(t.s, "give pick 1");
  expect(await t.until(() => !!t.rt.belief.self?.status.includes("overloaded"), 10_000)).toBe(true);
  const task = t.rt.start("give", { items: { stone: 16 } });
  expect(await t.until(() => task.status !== "running", 60_000)).toBe(true);
  expect(task.result).toMatchObject({ status: "done", data: { given: { stone: 16 }, left: { stone: 244 } } });
  expect(t.rt.belief.count("pick")).toBe(1);
});

test("one grunt gives 500 fiber and its teammate collects the delivered stack", async () => {
  const t = await team(["ItemStackSizeMultiplier=10"]);
  const receiver = await t.lead();
  t.h.say(t.s, "give fiber 500");
  expect(await t.until(() => t.rt.belief.count("fiber") === 500, 5000)).toBe(true);
  const gave = t.rt.start("give", { items: { fiber: 500 } });
  expect(await t.until(() => gave.status !== "running", 25_000)).toBe(true);
  expect(gave.result).toMatchObject({ status: "done", data: { given: { fiber: 500 } } });
  const near = () => receiver.belief.find((e) => e.kind === "container" && e.type === "bag");
  expect(await t.until(() => near().length > 0, 5000)).toBe(true);
  const target = near()[0]!.id;
  const wrong = receiver.start("loot", { target, items: ["stone"] });
  expect(await t.until(() => wrong.status !== "running", 30_000)).toBe(true);
  expect(wrong.result).toMatchObject({ status: "blocked", data: { got: {}, reason: "empty" } });
  const got = receiver.start("loot", { target, items: ["fiber"] });
  expect(await t.until(() => got.status !== "running", 30_000)).toBe(true);
  expect(got.result).toMatchObject({ status: "done", data: { got: { fiber: 500 } } });
  const fiber = t.h.reg.index.get("core:fiber")!;
  expect(t.s.inventory!.total(fiber)).toBe(0);
  expect(t.mako.session.inventory!.total(fiber)).toBe(500);
});

test("a stranded grunt can put down bulk supplies and keep its tools", async () => {
  const t = await team(["ItemStackSizeMultiplier=10"]);
  t.h.say(t.s, "give stone 300");
  t.h.say(t.s, "give pick 1");
  expect(await t.until(() => !!t.rt.belief.self?.status.includes("overloaded"), 5000)).toBe(true);
  const task = t.rt.start("unload");
  expect(await t.until(() => task.status !== "running", 5000)).toBe(true);
  expect(task.result).toMatchObject({ status: "done", data: { left: { stone: 292 } } });
  expect(t.rt.belief.count("pick")).toBe(1);
  expect(t.rt.belief.count("stone")).toBe(8);
});

test("a grunt stocks its low box and keeps its cargo when a box is locked", async () => {
  const t = await team();
  const { h, s, rt } = t;
  const box = h.reg.index.get("core:storage_box")!;
  const wood = h.reg.index.get("core:wood")!;
  const place = (owner: number, dz: number) =>
    h.world.structs.add(box, s.own.x, s.own.y + h.reg.halfY[box]!, s.own.z + dz, 0, owner, 500);
  const ours = place(s.tribe.team, 2);
  const theirs = place(t.nico.session.tribe.team, -4);
  const mine = h.host.fixtures.ensure(ours);
  const locked = h.host.fixtures.ensure(theirs);
  locked.lock = 1;
  const stash = async (ref: number) => {
    h.say(s, "give wood 5");
    expect(await t.until(() => rt.belief.count("wood") === 5 && rt.belief.things.has(`s${ref}`), 4000)).toBe(true);
    const task = rt.start("stash", { to: `s${ref}`, items: ["wood"] });
    expect(await t.until(() => task.status !== "running", 20_000)).toBe(true);
    return task.result;
  };
  expect(await stash(ours)).toMatchObject({ status: "done", data: { moved: { wood: 5 } } });
  expect(h.host.items.inv(mine).total(wood)).toBe(5);
  expect(await stash(theirs)).toMatchObject({ status: "blocked" });
  expect(h.host.items.inv(locked).total(wood)).toBe(0);
  expect(s.inventory!.total(wood)).toBe(5);
});

test("an overloaded grunt can stock a box beside it and reports a distant box", async () => {
  const t = await team();
  const { h, s, rt } = t;
  const box = h.reg.index.get("core:storage_box")!;
  const stone = h.reg.index.get("core:stone")!;
  const place = (dz: number) => h.world.structs.add(box, s.own.x, s.own.y + h.reg.halfY[box]!, s.own.z + dz, 0, s.tribe.team, 500);
  const near = place(2), far = place(10);
  const fixture = h.host.fixtures.ensure(near);
  h.say(s, "give stone 260");
  expect(await t.until(() => !!rt.belief.self?.status.includes("overloaded") && rt.belief.things.has(`s${far}`), 5000)).toBe(true);
  const distant = rt.start("stash", { to: `s${far}`, items: ["stone"] });
  expect(await t.until(() => distant.status !== "running", 1000)).toBe(true);
  expect(distant.result).toMatchObject({ status: "blocked", data: { reason: "weight" } });
  const unload = rt.start("stash", { to: `s${near}`, items: ["stone"] });
  expect(await t.until(() => unload.status !== "running", 10_000)).toBe(true);
  expect(unload.result).toMatchObject({ status: "done", data: { moved: { stone: 260 } } });
  expect(h.host.items.inv(fixture).total(stone)).toBe(260);
});
