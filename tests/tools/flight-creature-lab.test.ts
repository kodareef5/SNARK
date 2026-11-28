// The creature lab (tools/flight/creature-lab.ts) and the way a flyer's course is found (shared/flight/creature-route.ts):
// scenes drawn alike from a seed, a play that ends the same twice, a place to land on a roof and none on a tree's crown
// or the sea, and a way over or round what stands only where the straight way is not clear.

import { expect, test } from "bun:test";
import { Course, GATE_LAND, GATE_PASS } from "../../shared/flight/course.ts";
import { clearWay, flightRoute, flyTo, landing, type Landing } from "../../shared/flight/creature-route.ts";
import { flatMap } from "../fixtures/map.ts";
import { lab } from "../../tools/decide/world.ts";
import { CREATURE_LAB } from "../../tools/flight/creature-lab.ts";
import { CREATURE_FAMILIES, creatureScene } from "../../tools/flight/creature-scenes.ts";

const R = 0.75, H = 2.06;

test("every family draws the same scene twice from a seed, and another from another", () => {
  for (const f of CREATURE_FAMILIES) {
    expect(JSON.stringify(creatureScene(f, 3))).toBe(JSON.stringify(creatureScene(f, 3)));
    expect(JSON.stringify(creatureScene(f, 3))).not.toBe(JSON.stringify(creatureScene(f, 4)));
  }
});

test("a landing on a ledge plays the same twice and comes down on it untouched", () => {
  const a = CREATURE_LAB.play("ledge", 2, "pilot"), b = CREATURE_LAB.play("ledge", 2, "pilot");
  expect([a.arrived, a.contacts, a.faults.includes("no way")]).toEqual([true, 0, false]);
  expect(b.hash).toBe(a.hash);
});

test("a place to land is found on a roof, and none on a tree's crown or out at sea", () => {
  const l = lab(flatMap(2, { seaLevel: 1, heights: seaHalf() }), 1);
  const w = l.world, out: Landing = { land: false, x: 0, y: 0, z: 0 };
  const block = w.reg.index.get("core:block")!;
  for (let i = 0; i < 9; i++) w.structs.add(block, 30 + 2 * (i % 3), 3, 30 + 2 * Math.floor(i / 3), 0, 0, 10000);
  expect(landing(w, 32, 32, 2, R, H, out)).toMatchObject({ land: true, y: 4 });
  expect(landing(w, 100, 100, 2, R, H, out).land).toBe(false);
  const ground = landing(w, 80, 40, 2, R, H, out);
  expect([ground.land, Math.abs(ground.y - 2) < 0.01]).toEqual([true, true]);
  l.host.shutdown();
  // A wood thick enough that a point is found under a crown.
  const wd = lab(flatMap(2, { nodes: [{ seed: 3, perChunk: 40, kinds: [["core:banyan", 1]], allowCell: 0, allow: null }] }), 1);
  let crowns = 0;
  for (let x = 20; x < 108 && crowns === 0; x += 1.5) {
    for (let z = 20; z < 108 && crowns === 0; z += 1.5) {
      const at = landing(wd.world, x, z, 0.5, R, H, out);
      if (!at.land && at.y > 2) crowns++;
    }
  }
  expect(crowns).toBe(1);
  wd.host.shutdown();
});

/** Ground at 2 m on the west half and sea 4 m deep on the east, for a map of 2 chunks a side. */
function seaHalf(): Uint16Array {
  const side = 65, heights = new Uint16Array(side * side);
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) heights[j * side + i] = Math.round(((i * 2 < 90 ? 2 : -3) + 32) * 256);
  return heights;
}

test("a way is found over a wall or round its end only where the straight way is not clear", () => {
  const l = lab(flatMap(4), 1), w = l.world, wall = w.reg.index.get("core:wall")!;
  const way: number[] = [];
  expect(flightRoute(w, 60, 0, 40, 60, 0, 120, R, H, way)).toBe(0);
  // A wall 12 m high and 30 m across the way: over it or round its end.
  for (let i = 0; i < 10; i++) for (let k = 0; k < 4; k++) w.structs.add(wall, 45 + 3 * i, 1.5 + 3 * k, 80, 0, 0, 10000);
  const n = flightRoute(w, 60, 0, 40, 60, 0, 120, R, H, way);
  expect(n).toBeGreaterThan(0);
  let x = 60, y = H / 2, z = 40;
  for (let i = 0; i < n; i++) {
    expect(clearWay(w, x, y, z, way[3 * i]!, way[3 * i + 1]!, way[3 * i + 2]!, R, H)).toBe(true);
    x = way[3 * i]!;
    y = way[3 * i + 1]!;
    z = way[3 * i + 2]!;
  }
  const c = new Course();
  expect(flyTo(c, w, 60, 0, 40, 60, 120, 2, R, H)).toBe(true);
  expect([c.kind[0], c.kind[c.n - 1], c.n]).toEqual([GATE_PASS, GATE_LAND, n + 1]);
  l.host.shutdown();
});
