import { expect, test } from "bun:test";
import { suitedFlyer } from "../../server/commands/flight.ts";
import { GATE_LAND, GATE_NEAR } from "../../shared/flight/course.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { lab } from "../../tools/decide/world.ts";
import { flatMap } from "../fixtures/map.ts";

function roof(w: ReturnType<typeof lab>["world"], x: number, z: number, height: number): void {
  const slab = w.reg.index.get("core:ceiling_stone")!, wall = w.reg.index.get("core:wall_stone")!;
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) w.structs.add(slab, x + 3 * i, height - w.reg.halfY[slab]!, z + 3 * j, 0, 0, 1000);
    for (const side of [-1, 1]) for (const y of height > 3 ? [1.5, height - 1.5] : [1.5]) {
      w.structs.add(wall, x + 3 * i, y, z + side * 4.5, 0, 0, 1000);
      w.structs.add(wall, x + side * 4.5, y, z + 3 * i, 16384, 0, 1000);
    }
  }
}

test("the city player clears an air target and holds on its rooftop landing", () => {
  const l = lab(flatMap(4), 234), w = l.world;
  try {
    const x = 99, z = 114, height = 4.5;
    roof(w, x, z, height);
    const e = suitedFlyer(l.host, 84, 0.01, 84, 0, false, "core:survivor"), f = l.host.flight.fly(e)!;
    w.ents.flags[e]! |= F_GROUNDED;
    f.policy = "city-player";
    f.course.add(GATE_NEAR, 84, 5.5 + f.course.h / 2, 99, 0, 1, 2, 2, 3);
    f.course.add(GATE_LAND, x, height, z, 0, 1, 2, 2, 2.75);
    for (let t = 0; t < 390 && !f.pilot.done; t++) l.tick();
    expect(f.pilot.done).toBe(true);
    expect(f.pilot.counts.gates).toBe(2);
    expect(f.pilot.counts.hits).toBe(0);
    const decisions = f.player!.decisions;
    let stayed = true;
    for (let t = 0; t < 90; t++) {
      l.tick();
      const range = Math.hypot(w.ents.x[e]! - x, w.ents.y[e]! - height, w.ents.z[e]! - z);
      stayed &&= (w.ents.flags[e]! & F_GROUNDED) !== 0 && range <= 2.75;
    }
    // Past its last gate it holds there on its own keys, never the hand pilot's look-ahead.
    expect(stayed).toBe(true);
    expect(f.player!.decisions).toBeGreaterThan(decisions);
    expect(f.pilot.counts.steps).toBe(0);
  } finally {
    l.host.shutdown();
  }
});
