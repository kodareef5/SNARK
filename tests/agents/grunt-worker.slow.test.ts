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
