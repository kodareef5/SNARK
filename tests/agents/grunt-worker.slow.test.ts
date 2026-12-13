// grunt/worker.ts over a long run on the mock world. The fast file keeps a 2 minute case of this.

import { expect, test } from "bun:test";
import { seededField } from "../../tools/grunt/scenes.ts";
import { gruntOn } from "../fixtures/grunt.ts";

test("over 10 minutes with no model the body is idle under 2% of the time", async () => {
  const h = await gruntOn({ ...seededField(11, { boxes: true, forge: true }), me: { x: 0, z: 0 }, leveling: true }, { independent: true });
  let busy = 0, both = 0, ticks = 0;
  for (let t = 0; t < 600_000; t += 100) {
    h.run(100);
    if (t < 3000) continue;
    ticks++;
    if (h.rt.current) busy++;
    if (h.rt.current && h.rt.sideTasks.length) both++;
  }
  expect(busy / ticks).toBeGreaterThan(0.98);
  expect(both).toBeGreaterThan(0);
  // No step runs away: the repeat guard, which fires only when a step makes no progress, fires rarely.
  const repeats = h.rt.trace.of("work").filter((r) => r.event === "strike" && /times in 10 minutes/.test(String(r.why)));
  expect(repeats.length).toBeLessThan(5);
});

test("The worker builds tools, storage and a wooden home on the same foundation", async () => {
  const h = await gruntOn({ ...seededField(7, { boxes: true }), me: { x: 0, z: 0 } }, { independent: true });
  const met = (want: string) => h.rt.reports.some((r) => r.kind === "goal" && r.data?.event === "met" && r.data?.want === want);
  h.run(20 * 60_000, () => met("build home_3x3 in wood"));
  expect(met("have 1 pick, 1 hatchet")).toBe(true);
  expect(met("build first_store in wood")).toBe(true);
  expect(met("build home_3x3 in wood")).toBe(true);
  expect(h.rt.worker!.sites.home_3x3?.base).toBe(h.rt.worker!.sites.first_store?.base);
  expect(["campfire", "storage_box"].every((t) => [...h.world.things.values()].some((x) => x.type === t))).toBe(true);
  expect([...h.world.things.values()].filter((x) => x.piece?.form === "foundation" && x.piece.base === h.rt.worker!.sites.first_store?.base)).toHaveLength(9);
  expect(h.rt.worker!.list.some((c) => c.want.kind === "built" && c.want.tier === "stone")).toBe(false);
});
