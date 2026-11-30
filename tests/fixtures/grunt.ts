// Test fixture: a grunt Runtime on the mock world in one process. The runtime and memory use the world's clock.

import { memoryLink } from "../../grunt/link.ts";
import { Memory } from "../../grunt/memory.ts";
import { Runtime, type RuntimeOptions, type Task } from "../../grunt/runtime.ts";
import { type Clock, Session } from "../../grunt/session.ts";
import { GameEndpoint } from "../../tools/grunt/game.ts";
import { makeWorld, type Scene } from "../../tools/grunt/scenes.ts";

export async function gruntOn(scene: Scene, options: Partial<RuntimeOptions> = {}) {
  const world = makeWorld(scene);
  const game = new GameEndpoint(world);
  const timers: { every: number; next: number; fn: () => void; on: boolean }[] = [];
  const clock: Clock = {
    now: () => world.t,
    every: (ms, fn) => {
      const t = { every: ms, next: world.t + ms, fn, on: true };
      timers.push(t);
      return () => void (t.on = false);
    },
  };
  const session = new Session(memoryLink((send) => game.connect(send)), clock);
  const memory = options.memory ?? new Memory(() => world.t);
  const rt = new Runtime({ session, clock, memory, ...options });
  await rt.connect("Scout");
  rt.run();
  /** Steps the world for `ms`, or until `done()` returns true. */
  const run = (ms: number, done: () => boolean = () => false) => {
    const end = world.t + ms;
    while (world.t < end && !done()) {
      world.step();
      game.afterStep();
      for (const t of timers) {
        while (t.on && world.t >= t.next) {
          t.next += t.every;
          t.fn();
        }
      }
    }
  };
  /** Starts a skill and steps the world until the task ends. */
  const does = (skill: string, args: Record<string, unknown> = {}, ms = 120_000): Task => {
    const task = rt.start(skill, args);
    run(ms, () => task.status !== "running");
    return task;
  };
  return { world, game, rt, memory, run, does };
}
