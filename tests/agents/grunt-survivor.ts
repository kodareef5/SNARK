import { SNARK_CAPABILITIES, SNARK_LIMITS } from "../../agent/gateway.ts";
import { SnarkWorld } from "../../agent/grunt.ts";
import { Agent } from "../../agent/tools.ts";
import { Endpoint } from "../../grunt/endpoint.ts";
import type { Want } from "../../grunt/goals.ts";
import { memoryLink } from "../../grunt/link.ts";
import { Memory } from "../../grunt/memory.ts";
import { Runtime } from "../../grunt/runtime.ts";
import { type Clock, Session } from "../../grunt/session.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

/** A survivor on flat ground with cheats, a tribe and the given items, run by a worker. */
export async function survivor(lines: string[], plain = false) {
  const p = play(plain ? { map: writeMap(flatMap()), wild: false } : {});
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
