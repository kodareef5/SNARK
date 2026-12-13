import { expect, test } from "bun:test";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { CELL_LIMIT, SpatialCost, heaviest } from "../../client/core/render/spatial-cost.ts";
import { FrameBudget } from "../../client/core/render/budget.ts";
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
  cost.refused = full;
  w.cam.yaw += Math.PI;
  update();
  expect([cost.scanned, cost.full, cost.refused]).toEqual([0, full, full]);
  w.cam.x += 5;
  update();
  for (let k = 0; k < 10 && cost.scanned === CELL_LIMIT; k++) update();
  expect(cost.refused).toBe(0);
  w.tell(40, [0, 1, 2]);
  update();
  expect(cost.ready).toBe(false);
});

test("a jump spends no old bonus, and turning keeps the local plan", () => {
  const w = nodeWorld({ chunksX: 12, chunksZ: 5, kinds: [WOOD], perChunk: 6, tier: tierOf("high") });
  const b = w.scene.budget;
  w.stand(160, 160);
  w.look(160, 22, 160, 0);
  w.frame();
  w.frame();
  expect(b.cost?.ready).toBe(true);
  b.squeeze = -2;
  w.cam.yaw += Math.PI;
  w.frame();
  expect([b.applied, b.cost?.scanned]).toEqual([-2, 0]);
  expect(b.cost?.arrived).toBe(-Infinity);
  w.stand(640, 160);
  w.look(640, 22, 160, Math.PI);
  w.frame();
  expect([b.applied, b.cost?.ready]).toEqual([0, false]);
  expect(b.cost?.arrived).toBe(w.scene.now);
  w.frame();
  expect(b.cost?.ready).toBe(true);
  w.cam.zoom = 2;
  b.squeeze = -1;
  w.frame();
  expect([b.applied, b.cost?.ready]).toEqual([0, false]);
  b.planning = false;
  b.squeeze = -2;
  w.frame();
  expect(b.applied).toBe(-2);
});

test("missing ground and motion limit bonuses without undoing pressure", () => {
  const w = nodeWorld({ chunksX: 5, chunksZ: 5, kinds: [WOOD], perChunk: 5, tier: tierOf("high") });
  w.stand(160, 160);
  w.look(160, 22, 160, 0);
  w.frame();
  w.frame();
  const b = w.scene.budget;
  expect(b.least).toBe(-2);
  w.cam.x++;
  b.squeeze = -2;
  w.frame();
  expect(b.applied).toBe(0);
  w.hf.exact[12] = 0;
  b.squeeze = 1.5;
  w.frame();
  expect([b.applied, b.cost?.ready]).toEqual([1.5, false]);
  b.held = true;
  b.squeeze = -1;
  w.frame();
  expect(b.applied).toBe(-1);
  b.on = false;
  w.frame();
  expect(b.applied).toBe(0);
});

test("a jump thins crowns immediately and releases only the transient pressure", () => {
  const b = new FrameBudget(), tier = tierOf("high");
  b.cost = new SpatialCost();
  b.cost.arrived = 100;
  const spend = (at: number, crowns: number) => {
    b.begin(tier, 0);
    b.crowns = crowns;
    b.end(at, crowns, 1);
  };
  spend(200, tier.budget.triangles + 1);
  const pressure = b.squeeze;
  expect(pressure).toBeGreaterThan(0);
  for (let i = 0; i < 60; i++) spend(300 + 17 * i, 1);
  expect(b.squeeze).toBeLessThan(pressure);
  spend(1500, tier.budget.triangles + 1);
  const lasting = b.squeeze;
  for (let i = 0; i < 60; i++) spend(1600 + 17 * i, 1);
  expect(b.squeeze).toBe(lasting);
});

test("a tree fade spends both levels only against the full frame", () => {
  const b = new FrameBudget(), tier = tierOf("high");
  const fade = (total: number) => {
    b.begin(tier);
    b.nodes = 500000;
    b.crowns = 400000;
    b.fading = 100000;
    b.end(0, total, 10);
  };
  b.squeeze = -0.5;
  fade(tier.budget.spendTo! + 50000);
  expect(b.squeeze).toBe(-0.5);
  fade(tier.budget.triangles + 50000);
  expect(b.squeeze).toBeGreaterThan(-0.5);
});

test("a rejected upgrade waits for enough room even after the timer", () => {
  const b = new FrameBudget(), tier = tierOf("high");
  b.cost = new SpatialCost();
  b.cost.ready = true;
  let now = 0;
  const frame = (nodes: number, available: number) => {
    b.begin(tier);
    b.nodes = nodes;
    b.crowns = nodes * 0.8;
    b.end(now += 20, tier.budget.spendTo! - available + nodes, 10);
  };
  b.squeeze = -0.02;
  frame(120000, 100000);
  expect(b.squeeze).toBe(0);
  now += 10000;
  for (let i = 0; i < 60; i++) frame(60000, 100000);
  frame(60000, 160000);
  frame(60000, 100000);
  expect(b.squeeze).toBe(0);
  for (let i = 0; i < 60; i++) frame(60000, 160000);
  expect(b.squeeze).toBeLessThan(0);
});
