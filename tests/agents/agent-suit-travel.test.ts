import { expect, test } from "bun:test";
import { play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

test("suit travel needs a charged chestpiece and lands the survivor at the goal", async () => {
  const p = play();
  const g = flatGround(p.h, 30, 65);
  const x = g.x + 15;
  const z = g.z + 55;
  await p.typed("enablecheats");
  await p.typed(`tp ${x} ${g.z + 5}`);
  expect(await p.call("go_to", { x, z, suit: true })).toMatchObject({ state: "refused" });
  await p.typed("armor meridian");
  p.run(300);
  expect(p.agent.canPilotSuit()).toBe(true);
  const flight = p.call("go_to", { x, z, suit: true, within: 3, wait_s: 50 });
  let top = p.s.own.y;
  for (let i = 0; i < 500 && p.agent.controller.busy; i++) {
    p.run(100);
    top = Math.max(top, p.s.own.y);
  }
  expect(await flight).toMatchObject({ state: "done", landed: true });
  expect(top - g.y).toBeGreaterThan(1.5);
  expect(Math.hypot(p.s.own.x - x, p.s.own.z - z)).toBeLessThan(3.5);
  expect(p.s.own.grounded).toBe(true);
});
