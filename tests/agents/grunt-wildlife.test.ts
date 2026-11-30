import { expect, test } from "bun:test";
import { SNARK_CAPABILITIES, SNARK_LIMITS } from "../../agent/gateway.ts";
import { SnarkWorld } from "../../agent/grunt.ts";
import { Endpoint } from "../../grunt/endpoint.ts";
import { memoryLink } from "../../grunt/link.ts";
import { Runtime } from "../../grunt/runtime.ts";
import { type Clock, Session } from "../../grunt/session.ts";
import { wildlifeOpportunity } from "../../grunt/wildlife.ts";
import { play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

async function wildlife(gear: string[]) {
  const p = play();
  const g = flatGround(p.h, 50, 50);
  for (const line of ["enablecheats", `tp ${g.x + 25} ${g.z + 10}`, "setting TamingSpeedMultiplier 100"]) await p.typed(line);
  for (const item of ["pick 1", "hatchet 1", "bow 1", "arrow_stone 25", "berry 30", ...gear]) await p.typed(`give ${item}`);
  const world = new SnarkWorld(p.agent, "Scout");
  const ep = new Endpoint(world, { capabilities: () => world.capabilities(SNARK_CAPABILITIES), limits: SNARK_LIMITS, game: { name: "SNARK", version: "0" }, tickMs: 1000 / 60 });
  const timers = new Set<{ ms: number; next: number; fn: () => void }>();
  const clock: Clock = {
    now: () => world.t,
    every(ms, fn) {
      const timer = { ms, next: world.t + ms, fn };
      timers.add(timer);
      return () => { timers.delete(timer); };
    },
  };
  const rt = new Runtime({ session: new Session(memoryLink((send) => ep.connect(send)), clock), clock, independent: true });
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
  return { ...p, rt, run, until };
}

test("a grunt starts a tame on its own and the tribe gains the animal", async () => {
  const t = await wildlife(["club 1"]);
  const e = t.h.host.spawnCreature("core:dodo", t.s.own.x + 2, t.s.own.z + 3, 1);
  const id = `e${e}`;
  const feeding = () => t.rt.tasks.find((job) => job.skill === "tame" && job.args.target === id);
  expect(await t.until(() => feeding()?.status === "done", 30_000)).toBe(true);
  expect(feeding()).toMatchObject({ by: "worker", result: { data: { food: "berry", gave: 29 } } });
  expect(await t.until(() => t.rt.belief.things.get(id)?.disposition === "own", 120_000)).toBe(true);
  expect(wildlifeOpportunity(t.rt.belief)).toBeNull();
});

test("a grunt chooses its own hunt and brings home the actual harvest", async () => {
  const t = await wildlife([]);
  const e = t.h.host.spawnCreature("core:dodo", t.s.own.x + 2, t.s.own.z + 10, 1);
  const id = `e${e}`;
  const hunt = () => t.rt.tasks.find((job) => job.skill === "hunt" && job.args.target === id);
  expect(await t.until(() => hunt()?.status === "done", 30_000)).toBe(true);
  expect(hunt()?.by).toBe("worker");
  const loot = hunt()!.result!.data!.gained as Record<string, number>;
  expect((loot.meat ?? 0) + (loot.hide ?? 0)).toBeGreaterThan(0);
  expect(t.rt.belief.count("meat") + t.rt.belief.count("hide")).toBeGreaterThan(0);
});
