// The grunt gateway's team and map marks on a real server, in process: an invitation heard and taken up by control, the
// tribe in the self channel, a mate's place and the team's marks on the map, and the map screen's references.

import { expect, test } from "bun:test";
import { Endpoint } from "../../grunt/endpoint.ts";
import type { Action, GameEvent, GameMessage, Observation, Outcome } from "../../grunt/protocol.ts";
import { SNARK_CAPABILITIES, SNARK_LIMITS } from "../../agent/gateway.ts";
import { SnarkWorld } from "../../agent/grunt.ts";
import { Agent } from "../../agent/tools.ts";
import { Harness } from "../fixtures/net.ts";

test("the self channel weighs what is carried, and says overloaded once the server holds the survivor rooted", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const s = h.join("Scout", {}, { manual: true });
  const world = new SnarkWorld(new Agent(s), "Scout");
  const run = (ms: number) => h.run(ms, (now) => world.step(now));
  run(800);
  h.say(s, "enablecheats");
  h.say(s, "give stone 20");
  run(800);
  const light = world.selfChannel();
  expect(light.vitals.weight![0]).toBeGreaterThan(0);
  expect(light.vitals.weight![0] / light.vitals.weight![1]).toBeLessThan(1);
  expect(light.status).toEqual([]);
  h.say(s, "give stone 2000");
  run(1500);
  const heavy = world.selfChannel();
  expect(heavy.status).toEqual(["overloaded"]);
  expect(heavy.vitals.weight![0] / heavy.vitals.weight![1]).toBeGreaterThanOrEqual(1);
});

test("a tribe's invitation is heard and taken up, and the team, a mate and the team's marks are on the map", async () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const s = h.join("Scout", {}, { manual: true });
  const world = new SnarkWorld(new Agent(s), "Scout");
  const owner = new Agent(h.join("Mako", {}, { manual: true }), { console: true });
  const ep = new Endpoint(world, { capabilities: () => SNARK_CAPABILITIES, limits: SNARK_LIMITS, game: { name: "SNARK", version: "0" }, tickMs: 1000 / 60 });
  const got: GameMessage[] = [];
  const conn = ep.connect((m) => void got.push(m));
  let n = 0;
  const send = (m: object) => conn.receive(JSON.stringify({ grunt: 0, ...m }));
  const run = (ms: number) => h.run(ms, (now) => (world.step(now), owner.tick(now), ep.afterStep(), send({ type: "ping" })));
  const wait = async <T>(get: () => T | undefined, ms = 30_000): Promise<T | undefined> => {
    for (let t = 0; t < ms; t += 50) {
      const v = get();
      if (v !== undefined) return v;
      await new Promise((r) => setImmediate(r));
      run(50);
    }
    return get();
  };
  const act = (...actions: Action[]) => {
    const command = `c${++n}`;
    send({ type: "act", command, basis: 0, actions });
    return wait(() => got.find((m): m is Outcome => m.type === "outcome" && m.command === command));
  };
  const typed = async (line: string) => {
    let out: unknown;
    void owner.call("console", { line })!.then((a) => (out = a));
    await wait(() => out);
  };
  const observe = (channels: object) => {
    send({ type: "observe", id: `o${++n}`, channels });
    return (got.at(-1) as Observation).channels;
  };
  run(1000);
  send({ type: "hello", id: "h", versions: [0], client: { name: "test", version: "0" }, auth: { method: "name", name: "Scout" } });
  send({ type: "subscribe", id: "s", channels: {}, events: ["team_invite"] });
  run(200);

  const before = observe({ self: {}, map: {} });
  expect(before.self!.team).toEqual({ name: null, members: [] });
  // The map screen's two numbers lead back to where the survivor stands, to the tenth of a unit they are given in.
  const ref = before.map!.reference!;
  const [a, b] = before.self!.map_ref!.split(" ").map(Number);
  expect(ref.axes).toEqual(["south", "east"]);
  expect(Math.abs(ref.origin[0] + b! * ref.unit - before.self!.pos[0])).toBeLessThanOrEqual(ref.unit / 20 + 0.01);
  expect(Math.abs(ref.origin[1] + a! * ref.unit - before.self!.pos[2])).toBeLessThanOrEqual(ref.unit / 20 + 0.01);

  await typed("tribe create Reef");
  await typed("tribe invite Scout");
  const invite = await wait(() => got.find((m): m is GameEvent => m.type === "event" && m.kind === "team_invite"));
  expect(invite!.data).toMatchObject({ team: "Reef", by: "Mako" });
  expect(observe({ self: {} }).self!.team!.invite).toEqual({ team: "Reef", by: "Mako" });
  expect(await act({ control: "team", op: "accept" })).toMatchObject({ status: "completed" });
  run(500);
  const team = observe({ self: {} }).self!.team!;
  expect(team.name).toBe("Reef");
  expect(team.members.map((m) => `${m.name}${m.leader ? "*" : ""}`).sort()).toEqual(["Mako*", "Scout"]);

  // The mate's place, once a second, anywhere on the map; and a mark put for the team, then taken away.
  const mates = await wait(() => observe({ map: {} }).map!.mates?.[0]);
  const me = observe({ self: {} }).self!;
  expect(Math.hypot(mates![0] - -owner.session.own.x, mates![1] - -owner.session.own.z)).toBeLessThan(2);
  expect(Math.hypot(mates![0] - me.pos[0], mates![1] - me.pos[2])).toBeLessThan(10);
  expect(await act({ control: "mark", op: "add", kind: "resource", at: [me.pos[0] + 10, me.pos[2]], label: "palms" })).toMatchObject({ status: "completed" });
  const marks = observe({ map: {} }).map!.marks!;
  expect(marks).toMatchObject([{ kind: "resource", label: "palms", by: "Scout", mine: true, shared: true }]);
  expect(marks[0]!.x).toBeCloseTo(me.pos[0] + 10, 0);
  expect(await act({ control: "mark", op: "remove", id: marks[0]!.id })).toMatchObject({ status: "completed" });
  expect(observe({ map: {} }).map!.marks).toEqual([]);
});
