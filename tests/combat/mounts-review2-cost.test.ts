// Review 2: what one turret taken down costs a base of two thousand under the hard limit.
import { expect, test } from "bun:test";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { STRUCT_DEMOLISH } from "../../shared/world/upkeep.ts";
import { look, send } from "../kit/kit.ts";
import type { Harness } from "../fixtures/net.ts";
import { plant, turretCamp } from "../fixtures/turrets.ts";

/** The mounts' time each tick from now, in ms. */
function timed(h: Harness): number[] {
  const m = h.host.mounts, step = m.step.bind(m), out: number[] = [];
  m.step = (tick: number) => {
    const t = performance.now();
    step(tick);
    out.push(performance.now() - t);
  };
  return out;
}

/** How many of the oldest turrets are taken down, one at a time. A busy machine can stall one of them, not all. */
const TAKEN = 5;

/** The mounts' worst tick after ada demolishes one of the oldest of 2,005 turrets: the least of `TAKEN` goes. */
function demolish(hard: boolean): number {
  const { h, ada, me, at } = turretCamp({ tribe: "Reds", rules: { bHardLimitTurretsInRange: hard } });
  // They stand in an arc 3 m from ada, each in her reach.
  const spots = Array.from({ length: TAKEN }, (_, i) => ({ x: at.x + 3 * Math.sin((i - 2) * 0.6), z: at.z + 3 * Math.cos((i - 2) * 0.6) }));
  const oldest = spots.map((p) => plant(h, "core:turret_auto", p.x, p.z, me.team, 0));
  for (let i = 0; i < 2000; i++) plant(h, "core:turret_auto", at.x - 110 + (i % 45) * 5, at.z + 10 + Math.floor(i / 45) * 5, me.team, 0);
  h.run(2000);
  const times = timed(h);
  let least = Infinity;
  for (const [i, t] of oldest.entries()) {
    const { x, z } = spots[i]!;
    look(h, ada, { x, y: h.world.hf.heightAt(x, z) + 0.5, z });
    times.length = 0;
    expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(t.ref), w.u8(STRUCT_DEMOLISH)))).toBe(RESULT_OK);
    h.run(500);
    least = Math.min(least, Math.max(...times));
  }
  expect(h.host.mounts.count).toBe(2000);
  return least;
}

test("one turret demolished costs a base of 2,000 under the hard limit under 2 ms more", () => {
  const soft = demolish(false), hard = demolish(true);
  console.log(`worst mounts tick after a demolish: soft limit ${soft.toFixed(2)} ms, hard limit ${hard.toFixed(2)} ms`);
  expect(hard).toBeLessThan(soft + 2);
});
