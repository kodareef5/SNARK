// Two agents in one world: one founds a tribe and invites the other face to face, who sees the invitation and joins.

import { expect, test } from "bun:test";
import type { Answer } from "../../agent/mcp.ts";
import { Agent } from "../../agent/tools.ts";
import { play } from "../fixtures/agent.ts";

test("tribe founds a tribe, invites face to face, and the one invited sees it in status, joins and leaves", async () => {
  const p = play({}, { console: true }, "Mako");
  const s = p.h.join("Ana", {}, { manual: true });
  const ana = new Agent(s, {});
  const both = (ms: number): void => p.h.run(ms, (now) => (p.agent.tick(now), ana.tick(now)));
  both(1000);
  /** A call to either agent, the world running for both until it answers. */
  const call = async (agent: Agent, tool: string, args: Record<string, unknown> = {}): Promise<Answer> => {
    let out: Answer | undefined;
    void agent.call(tool, args)!.then((a) => (out = a));
    for (let t = 0; out === undefined && t < 20000; t += 50) {
      await new Promise((r) => setImmediate(r));
      if (out === undefined) both(50);
    }
    return out!;
  };
  expect(Math.hypot(p.s.own.x - s.own.x, p.s.own.z - s.own.z)).toBeLessThan(8);

  expect(await call(ana, "tribe")).toMatchObject({ state: "done", tribe: { name: null } });
  expect(await call(p.agent, "tribe", { do: "create", name: "Reef" })).toMatchObject({ state: "done", tribe: { name: "Reef", rank: "owner", members: ["Mako (owner)"] } });
  expect(await call(p.agent, "tribe", { do: "invite", who: "Nobody" })).toMatchObject({ state: "blocked", reason: 'nobody called "Nobody" is here' });
  expect(await call(p.agent, "tribe", { do: "invite", who: "Ana" })).toMatchObject({ state: "done", said: "You invited Ana." });
  expect((await call(ana, "status")).tribe).toEqual({ name: null, invited: "Mako invites you to join Reef: tribe accept or decline" });
  expect(await call(ana, "tribe", { do: "accept" })).toMatchObject({ state: "done", tribe: { name: "Reef", rank: "member" } });
  expect(((await call(ana, "status")).tribe as { members: string[] }).members.sort()).toEqual(["Ana", "Mako (owner)"]);
  expect(await call(ana, "tribe", { do: "accept" })).toMatchObject({ state: "blocked" });
  expect(await call(ana, "tribe", { do: "leave" })).toMatchObject({ state: "done", tribe: { name: null } });
  expect(await call(ana, "tribe", { do: "rename" })).toMatchObject({ state: "refused" });
});
