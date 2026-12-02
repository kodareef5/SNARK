import { expect, test } from "bun:test";
import { SNARK_CAPABILITIES, SNARK_LIMITS } from "../../agent/gateway.ts";
import { SnarkWorld } from "../../agent/grunt.ts";
import { Agent } from "../../agent/tools.ts";
import { Endpoint } from "../../grunt/endpoint.ts";
import { memoryLink } from "../../grunt/link.ts";
import type { Action } from "../../grunt/protocol.ts";
import { Runtime } from "../../grunt/runtime.ts";
import { type Clock, Session } from "../../grunt/session.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";

/** Scout and its owner on level ground, with a `vehicle` parked ahead or, with none, Scout in the whole flight suit. */
async function trip(vehicle?: "compact" | "helicopter") {
  const h = new Harness({}, 1, 60, { dev: true });
  const g = flatGround(h, 40, 80);
  const s = h.join("Scout", {}, { manual: true });
  const owner = h.join("Mako");
  const x = g.x + 20, z = g.z;
  const agent = new Agent(s);
  const world = new SnarkWorld(agent, "Scout");
  const ep = new Endpoint(world, { capabilities: () => SNARK_CAPABILITIES, limits: SNARK_LIMITS, game: { name: "SNARK", version: "0" }, tickMs: 1000 / 60 });
  const timers: { next: number; ms: number; fn: () => void }[] = [];
  const clock: Clock = {
    now: () => world.t,
    every(ms, fn) {
      const t = { next: world.t + ms, ms, fn };
      timers.push(t);
      return () => { timers.splice(timers.indexOf(t), 1); };
    },
  };
  const run = (ms: number) => h.run(ms, (now) => {
    world.step(now);
    ep.afterStep();
    for (const t of timers) if (world.t >= t.next) {
      t.next += t.ms;
      t.fn();
    }
  });
  const until = async (check: () => boolean, ms: number) => {
    for (let dt = 0; dt < ms && !check(); dt += 100) {
      await new Promise((resolve) => setImmediate(resolve));
      run(100);
    }
    return check();
  };
  run(500);
  for (const who of [s, owner]) h.say(who, "enablecheats");
  h.say(s, `tp ${x} ${z + 4}`);
  h.say(owner, `tp ${x + 8} ${z + 35}`);
  const e = vehicle ? h.host.spawnVehicle(`core:${vehicle}`, x, z + 12, 0, 0) : -1;
  if (!vehicle) h.say(s, "armor meridian");
  run(500);
  const session = new Session(memoryLink((send) => ep.connect(send)), clock);
  const rt = new Runtime({ session, clock, owners: ["Mako"], lively: false });
  await rt.connect("Scout");
  rt.run();
  const acts = () => rt.trace.of("act").flatMap((r) => r.actions as Action[]);
  return { h, s, g, owner, x, z, agent, rt, e, ride: `e${e}`, run, until, acts };
}

test("Grunt chooses a car, drives to its destination and can cancel the next trip", async () => {
  const t = await trip("compact");
  const dest = { x: -t.x, z: -(t.z + 68) };
  const travel = t.rt.start("travel", dest);
  expect(await t.until(() => travel.status !== "running", 90_000)).toBe(true);
  expect(travel.result).toMatchObject({ status: "done", data: { way: `ride:${t.ride}` } });
  expect(t.acts()).toContainEqual({ control: "assist", kind: "pilot", target: t.ride, destination: [dest.x, dest.z], within: 3 });
  const ents = t.h.world.ents;
  expect(Math.hypot(ents.x[t.e]! + dest.x, ents.z[t.e]! + dest.z)).toBeLessThan(4);
  expect(t.rt.belief.self).toMatchObject({ mount: t.ride, steering: true, on: "vehicle" });
  expect(t.rt.belief.things.get(t.ride)?.tags).toContain("pilot");
  const back = t.rt.start("walk_to", { x: -t.x, z: -(t.z + 12) });
  expect(await t.until(() => t.agent.controller.busy === "go_to", 1000)).toBe(true);
  t.rt.cancel(back.id);
  expect(t.agent.controller.busy).toBeNull();
  t.run(200);
  expect(t.rt.trace.of("outcome")).toContainEqual(expect.objectContaining({ status: "interrupted", by: "stop" }));
});

test("Grunt flies to a moving survivor and lands its helicopter", async () => {
  const t = await trip("helicopter");
  expect(t.rt.belief.things.get(t.ride)?.tags).toContain("flyer");
  const travel = t.rt.start("travel", { to: "owner", by: t.ride });
  expect(await t.until(() => t.agent.controller.busy === "go_to", 30_000)).toBe(true);
  t.h.say(t.owner, `tp ${t.x - 5} ${t.z + 68}`);
  expect(await t.until(() => travel.status !== "running", 120_000)).toBe(true);
  expect(travel.result).toMatchObject({ status: "done", data: { way: `ride:${t.ride}` } });
  expect(t.acts()).toContainEqual(expect.objectContaining({ kind: "pilot", destination: t.rt.belief.owner()?.id }));
  expect(t.rt.trace.of("outcome")).toContainEqual(expect.objectContaining({ status: "completed", detail: expect.objectContaining({ landed: true, result: "arrived" }) }));
  const ents = t.h.world.ents;
  const distance = Math.hypot(ents.x[t.e]! - (t.x - 5), ents.z[t.e]! - (t.z + 68));
  expect(distance).toBeGreaterThan(4);
  expect(distance).toBeLessThan(12);
});

test("Grunt in a tek suit flies there by the trained flyer, sending the place with its height", async () => {
  const t = await trip();
  const dest = { x: -t.x, z: -(t.z + 68) };
  const travel = t.rt.start("travel", { ...dest });
  let top = 0, spent = 0;
  const watched = (): boolean => {
    top = Math.max(top, t.s.own.y - t.g.y);
    spent = Math.max(spent, t.s.own.jetSpent);
    return travel.status !== "running";
  };
  expect(await t.until(watched, 60_000)).toBe(true);
  expect(travel.result).toMatchObject({ status: "done", data: { way: "suit" } });
  const sent = t.acts().find((a) => a.control === "assist" && a.kind === "pilot") as { destination?: unknown } | undefined;
  expect(sent?.destination).toEqual([dest.x, expect.any(Number), dest.z]);
  expect(top).toBeGreaterThan(1.5);
  expect(spent).toBeGreaterThan(0);
  expect(Math.hypot(t.s.own.x + dest.x, t.s.own.z + dest.z)).toBeLessThan(4);
});
