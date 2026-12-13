import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { Progress } from "../../shared/autopilot/index.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { woods } from "../fixtures/wood-run.ts";
import { camp, id } from "../kit/kit.ts";

function loaded() {
  const { h, ada, me } = camp({ items: { pick: 1, hatchet: 1, stone: 250 } });
  const c = h.client(ada)!, st = me.own(EE), { pilot } = h.host.ee.work!;
  const next = () => {
    const order = pilot.next(c, st);
    if (!order || order === "thinking") throw new Error("No starter job");
    expect(order.auto).toBe("wood");
    return order;
  };
  return { h, c, st, pilot, next };
}

test("A full pack without storage retries the first house at bounded intervals", () => {
  const { h, c, st, pilot, next } = loaded();
  try {
    for (const seconds of [4, 8, 16, 16, 16, 16, 16, 16, 16]) {
      const order = next();
      pilot.finish(c, st, order, "No legal floor here");
      expect(pilot.next(c, st)).toBeUndefined();
      h.world.tick += seconds * TICK_RATE - 1;
      expect(pilot.next(c, st)).toBeUndefined();
      h.world.tick++;
    }
    expect(next().mode).toBe("settle");
  } finally {
    h.host.shutdown();
  }
});

test("An idle retry respects changed permissions and an outstanding proposal", () => {
  const { h, c, st, pilot, next } = loaded();
  try {
    const order = next();
    pilot.finish(c, st, order);
    h.world.tick += 5 * TICK_RATE;
    st.policy = { ...EE_DEFAULTS, build: false };
    expect(pilot.next(c, st)).toBeUndefined();
    st.policy.build = true;
    st.proposal = { order, add: false, ids: [], words: "Approve", resume: true };
    expect(pilot.next(c, st)).toBeUndefined();
    delete st.proposal;
    expect(next().mode).toBe("settle");
  } finally {
    h.host.shutdown();
  }
});

test("An open supply run beats an early retry of the first house", () => {
  const { h, c, st, box } = woods({ off: 8, items: { pick: 1, hatchet: 1 }, rules: { ItemStackSizeMultiplier: 10 } });
  try {
    const { pilot } = h.host.ee.work!;
    for (const name of ["wood", "thatch", "stone", "flint"]) h.host.items.mint(box, id(name), 1000);
    const first = pilot.next(c, st);
    if (!first || first === "thinking") throw new Error("No starter job");
    expect(first.auto).toBe("wood");
    pilot.finish(c, st, first, "No legal floor here");
    h.world.tick += 10 * TICK_RATE;
    expect(pilot.next(c, st)).toMatchObject({ auto: "stock-fiber" });
  } finally {
    h.host.shutdown();
  }
});

test("An early retry shares a cooldown and keeps the ordinary bar until a gain", () => {
  const log = new Progress();
  log.strike("wood", 0, "blocked");
  log.strike("stone", 0, "blocked");
  expect(log.start("wood", 4000, 1)).toBe(false);
  expect(log.start("wood", 4000, 1, true)).toBe(true);
  expect(log.start("stone", 4000, 1, true)).toBe(false);
  log.strike("wood", 4000, "blocked");
  expect(log.retryWeight("wood", 12000)).toBeLessThan(log.retryWeight("stone", 12000));
  expect(log.start("wood", 12000, 1, true)).toBe(true);
  expect(log.barred("wood", 12000)).toBe(true);
  expect(log.settle("wood", 13000, 1, 0, "")).toBe(true);
  expect(log.start("wood", 13000, 1)).toBe(true);
});

test("Repeated starts still throttle a job without locking out a later retry", () => {
  const log = new Progress();
  for (let start = 0; start < 8; start++) expect(log.start("empty", 0, 1)).toBe(true);
  expect(log.start("empty", 0, 1)).toBe(false);
  expect(log.start("empty", 0, 1, true)).toBe(false);
  expect(log.start("empty", 4000, 1, true)).toBe(true);
  expect(log.start("empty", 4000, 1, true)).toBe(false);
});
