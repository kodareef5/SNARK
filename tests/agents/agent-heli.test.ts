// The agent flies a helicopter through a pilot's keys: up off the ground, across, and down onto the place.

import { expect, test } from "bun:test";
import { play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

test("go_to flies a helicopter 60 m and sets it down there, or holds it in a hover with land false", async () => {
  const p = play();
  const g = flatGround(p.h, 40, 80);
  await p.typed("enablecheats");
  await p.typed(`tp ${g.x + 20} ${g.z + 4}`);
  const heli = p.h.host.spawnVehicle("core:helicopter", g.x + 20, g.z + 12, 0, 0);
  p.run(500);
  const id = `e${heli}`;
  expect(await p.call("mount", { id })).toMatchObject({ state: "done", steering: true });
  const ents = p.h.world.ents;
  const to = { x: g.x + 20, z: g.z + 72 };
  const flown = await p.call("go_to", { ...to, wait_s: 50 }, 120000);
  const at = () => Math.hypot(ents.x[heli]! - to.x, ents.z[heli]! - to.z);
  expect(flown).toMatchObject({ state: "done", landed: true });
  expect(at()).toBeLessThan(8);

  const hover = { x: g.x + 20, z: g.z + 30 };
  const held = await p.call("go_to", { ...hover, land: false, wait_s: 50 }, 120000);
  expect(held).toMatchObject({ state: "done", hovering: true });
  expect(ents.y[heli]! - p.h.world.hf.heightAt(hover.x, hover.z)).toBeGreaterThan(5);
});
