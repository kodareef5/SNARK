// grunt/worker.ts against the real server through the gateway. No model.
// The mock world differs from SNARK in item names, build rules and refusal codes, so the main flows run here too.

import { expect, test } from "bun:test";
import { SNARK_CAPABILITIES, SNARK_LIMITS } from "../../agent/gateway.ts";
import { SnarkWorld } from "../../agent/grunt.ts";
import { Agent } from "../../agent/tools.ts";
import { Endpoint } from "../../grunt/endpoint.ts";
import type { Want } from "../../grunt/goals.ts";
import { memoryLink } from "../../grunt/link.ts";
import { Memory } from "../../grunt/memory.ts";
import { Runtime } from "../../grunt/runtime.ts";
import { type Clock, Session } from "../../grunt/session.ts";
import { play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

/** A survivor on flat ground with cheats, a tribe and the given items, run by a worker. */
async function survivor(lines: string[]) {
  const p = play();
  const g = flatGround(p.h, 60, 60);
  for (const line of ["enablecheats", `tp ${g.x + 30} ${g.z + 30}`, "tribe create Foundry", ...lines]) await p.typed(line);
  // As the live gateway makes it: an agent without the console tool.
  const world = new SnarkWorld(new Agent(p.s), "Scout");
  const ep = new Endpoint(world, { capabilities: () => world.capabilities(SNARK_CAPABILITIES), limits: SNARK_LIMITS, game: { name: "SNARK", version: "0" }, tickMs: 1000 / 60 });
  const timers = new Set<{ ms: number; next: number; fn: () => void }>();
  const clock: Clock = {
    now: () => world.t,
    every(ms, fn) {
      const timer = { ms, next: world.t + ms, fn };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
  };
  const rt = new Runtime({ session: new Session(memoryLink((send) => ep.connect(send)), clock), clock, independent: true, memory: new Memory(() => world.t) });
  const run = (ms: number) => p.h.run(ms, (now) => {
    world.step(now);
    ep.afterStep();
    for (const timer of timers) if (world.t >= timer.next) {
      timer.next += timer.ms;
      timer.fn();
    }
  });
  run(500);
  await rt.connect("Scout");
  rt.run();
  const until = async (done: () => boolean, ms: number) => {
    for (let t = 0; t < ms && !done(); t += 100) {
      await new Promise((r) => setImmediate(r));
      run(100);
    }
    return done();
  };
  const set = (want: Want) => rt.worker!.set(want, "director", undefined, world.t);
  const met = () => rt.reports.filter((r) => r.kind === "goal" && r.data?.event === "met" && r.data?.from === "director");
  /** Worker body steps so far, as skill names. */
  const steps = () => rt.tasks.filter((t) => t.by === "worker" && !["craft", "level_up", "say", "pin"].includes(t.skill)).map((t) => (t.args.check ? "check" : t.skill));
  return { ...p, rt, run, until, set, met, steps };
}

test("on the real server the worker takes materials from a tribe box, builds a forge and smelts ingots", async () => {
  const t = await survivor(["addxp 200000"]);
  // A tribe storage box 4 m away holds the materials.
  const kind = t.h.reg.index.get("core:storage_box")!;
  const ref = t.h.world.structs.add(kind, t.s.own.x + 4, t.s.own.y + t.h.reg.halfY[kind]!, t.s.own.z, 0, t.s.tribe.team, 1000);
  const box = t.h.host.fixtures.ensure(ref);
  for (const [item, n] of Object.entries({ stone: 200, flint: 20, hide: 100, wood: 100, fiber: 150, thatch: 150, ore: 8 })) t.h.host.items.mint(box, t.h.reg.index.get(`core:${item}`)!, n);
  t.run(600);
  t.set({ kind: "have", items: { ingot: 2 } });
  const done = await t.until(() => t.met().length > 0, 300_000);
  const blocked = t.rt.tasks.filter((x) => x.by === "worker" && x.skill !== "craft" && (x.status === "blocked" || x.status === "failed")).map((x) => `${x.skill}: ${x.result?.summary}`);
  expect({ done, steps: t.steps(), blocked }).toMatchObject({ done: true, blocked: [] });
  expect(t.rt.belief.count("ingot")).toBeGreaterThanOrEqual(2);
  expect(t.rt.memory.all("station", "forge")).toHaveLength(1);
  expect(t.steps()).toEqual(expect.arrayContaining(["peek", "check", "loot", "build", "stash", "light"]));
});

test("on the real server a grunt opens the door of its hut to reach the box inside", async () => {
  const pieces = ["foundation", "wall", "ceiling", "door"].map((f) => `give piece_${f}_thatch 20`);
  const t = await survivor(["setstat weight 255", ...pieces, "give piece_storage_box 1", "give piece_bed 1", "give piece_campfire 1"]);
  const build = t.rt.start("build", { blueprint: "starter_base", tier: "thatch" });
  expect(await t.until(() => build.status !== "running", 300_000)).toBe(true);
  expect(build.status).toBe("done");
  const box = t.rt.belief.find((x) => x.type === "storage_box")[0]!;
  const away = t.rt.start("walk_to", { x: box.pos[0] + 12, z: box.pos[2] + 12 });
  await t.until(() => away.status !== "running", 30_000);
  const peek = t.rt.start("peek", { target: box.id });
  await t.until(() => peek.status !== "running", 60_000);
  expect(peek).toMatchObject({ status: "done" });
});

test("on the real server respawn kills the survivor where it stands", async () => {
  const t = await survivor([]);
  const r = t.rt.start("respawn", {});
  expect(await t.until(() => t.rt.reports.some((x) => x.kind === "critical" && x.text.startsWith("I died")), 10_000)).toBe(true);
  expect(r.status).toBe("done");
});
