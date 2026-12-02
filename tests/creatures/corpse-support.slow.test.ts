// Where a falling body goes limp, over many drops: a file of its own because each world takes seconds.
import { expect } from "bun:test";
import { kill, notch } from "../fixtures/crack-drop.ts";
import { test } from "../fixtures/needs-art.ts";

test("bodies dropped into a crack from six places across it all rest clear of its walls", () => {
  for (const x of [64.2, 64, 63.8, 64.4, 64.8, 63.4]) {
    const h = notch();
    try {
      const bodies = [kill(h, "raptor", 38, false, x), kill(h, "raptor", 52, true, x), kill(h, "parasaur", 68, false, x), kill(h, "parasaur", 90, true, x), kill(h, "dodo", 76, false, x), kill(h, "rex", 100, false, x)];
      for (let tick = 0; tick < 900; tick++) h.server.tick();
      for (const [i, b] of bodies.entries()) expect([x, i, b.fall!.still, b.fall!.ragdoll.deepest(h.world) < .03]).toEqual([x, i, true, true]);
    } finally { h.host.shutdown(); }
  }
});
