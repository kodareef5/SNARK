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

async function wildlife() {
  const p = play();
  const g = flatGround(p.h, 50, 50);
  for (const line of ["enablecheats", `tp ${g.x + 25} ${g.z + 10}`, "setting TamingSpeedMultiplier 100"]) await p.typed(line);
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
  const rt = new Runtime({ session: new Session(memoryLink((send) => ep.connect(send)), clock), clock });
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

test("a grunt feeds wild prey and the tribe gains a tame while the grunt works", async () => {
  const t = await wildlife();
  t.h.say(t.s, "give berry 30");
  t.h.say(t.s, "give club 1");
  t.h.say(t.s, "give hatchet 1");
  const e = t.h.host.spawnCreature("core:dodo", t.s.own.x + 2, t.s.own.z + 3, 1);
  const id = `e${e}`;
  t.run(800);
  expect(wildlifeOpportunity(t.rt.belief)).toEqual({ skill: "tame", args: { target: id } });
  const feeding = t.rt.start("tame", { target: id });
  expect(await t.until(() => feeding.status !== "running", 90_000)).toBe(true);
  expect(feeding.result).toMatchObject({ status: "done", data: { food: "berry", gave: 29 } });
  const scout = t.rt.start("pin", { kind: "go", label: "Taming dodo" });
  expect(await t.until(() => scout.status === "done", 5000)).toBe(true);
  expect(await t.until(() => t.rt.belief.things.get(id)?.disposition === "own", 120_000)).toBe(true);
  expect(wildlifeOpportunity(t.rt.belief)).toBeNull();
  expect(t.rt.start("hunt", { target: id }).status).toBe("blocked");
  expect(t.rt.start("tame", { target: id }).status).toBe("blocked");
});

test("a grunt hunts wild prey and brings home the actual harvest", async () => {
  const t = await wildlife();
  t.h.say(t.s, "kit bow");
  t.h.say(t.s, "give hatchet 1");
  const e = t.h.host.spawnCreature("core:dodo", t.s.own.x + 2, t.s.own.z + 10, 1);
  const id = `e${e}`;
  t.run(800);
  expect(wildlifeOpportunity(t.rt.belief)).toEqual({ skill: "hunt", args: { target: id } });
  const hunting = t.rt.start("hunt", { target: id });
  expect(await t.until(() => hunting.status !== "running", 120_000)).toBe(true);
  expect(hunting.result).toMatchObject({ status: "done" });
  const loot = hunting.result!.data!.gained as Record<string, number>;
  expect((loot.meat ?? 0) + (loot.hide ?? 0)).toBeGreaterThan(0);
  expect(t.rt.belief.count("meat") + t.rt.belief.count("hide")).toBeGreaterThan(0);
});
