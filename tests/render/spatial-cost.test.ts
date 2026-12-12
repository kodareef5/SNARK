import { expect, test } from "bun:test";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { CELL_LIMIT, SpatialCost, heaviest } from "../../client/core/render/spatial-cost.ts";
import { nodeWorld, WOOD } from "../fixtures/nodeworld.ts";

test("the heaviest view can straddle north and grows with the field of view", () => {
  const sectors = Float64Array.of(3, 1, 1, 1, 1, 2, 4, 5);
  expect(heaviest(sectors, 0, Math.PI / 4)).toBe(9);
  expect(heaviest(sectors, 0, Math.PI / 2)).toBe(12);
  expect(heaviest(sectors, 0, 2 * Math.PI)).toBe(18);
});

test("the cost counts populated cells in parts and turns reuse the estimate", () => {
  const w = nodeWorld({ chunksX: 9, chunksZ: 9, kinds: [WOOD], perChunk: 48, tier: tierOf("high"), height: 90 });
  w.stand(288, 288);
  w.look(288, 22, 288, 0);
  w.frame();
  const cost = new SpatialCost();
  const farNodes = { nodes: w.source, held: (c: number) => w.field.isLoaded(c), changes: w.changes, gone: (c: number) => w.gone.get(c) };
  const world = { dims: w.dims, nodes: w.field.store, hf: w.hf, farNodes };
  const update = () => cost.update(w.cam, w.scene.assets, world, w.scene.batches);
  update();
  expect(cost.ready).toBe(false);
  expect(cost.scanned).toBe(CELL_LIMIT);
  for (let k = 0; k < 10 && !cost.ready; k++) {
    update();
    expect(cost.scanned).toBeLessThanOrEqual(CELL_LIMIT);
  }
  expect(cost.ready).toBe(true);
  expect(cost.cells).toBeGreaterThan(CELL_LIMIT);
  expect(cost.base).toBeGreaterThan(0);
  expect(cost.double).toBeGreaterThan(cost.base);
  expect(cost.full).toBeGreaterThanOrEqual(cost.double);
  const full = cost.full;
  w.cam.yaw += Math.PI;
  update();
  expect([cost.scanned, cost.full]).toEqual([0, full]);
  w.tell(40, [0, 1, 2]);
  update();
  expect(cost.ready).toBe(false);
});
