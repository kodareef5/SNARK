import { expect, test } from "bun:test";
import { Hauls } from "../../server/ee/haul.ts";
import { Activity } from "../../server/ee/activity.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { camp } from "../kit/kit.ts";

test("a failed station approach gets one detour, then a cooldown on only that load", () => {
  const { h, ada } = camp(), c = h.client(ada)!;
  const task: ProductionTask = { mode: "works", item: 5, amount: 30, plan: 0 };
  const routes = new Hauls();
  routes.track(task, 0, 10, 20, 5, 30, { kind: "go", x: 8, y: 0, z: 8, reach: 5, words: "Loading" });
  const retry = routes.failed(c, task, 60, 5, 5);
  expect(retry?.walk?.pad).toBe(false);
  expect(retry?.walk?.x).not.toBe(8);
  expect(routes.failed(c, task, 150, 5, 5)?.walk).toBeUndefined();
  expect(routes.available(c, 180, 10, 20, 5)).toBe(false);
  expect(routes.available(c, 180, 11, 20, 5)).toBe(true);
  expect(routes.available(c, 180, 10, 20, 6)).toBe(true);
  expect(routes.available(c, 150 + 120 * TICK_RATE, 10, 20, 5)).toBe(true);
  h.host.shutdown();
});

test("an interruption and return to the existing build leave no unassigned minutes in the ledger", () => {
  const { h, ada } = camp(), c = h.client(ada)!, lines: string[] = [];
  const a = new Activity({ world: h.world, records: h.host.records, say: line => lines.push(line) });
  a.enter(c);
  a.begin(c, "wood");
  h.world.tick += 100 * TICK_RATE;
  a.begin(c, "drink");
  h.world.tick += 15 * TICK_RATE;
  a.end(c);
  a.resume(c, "wood");
  h.world.tick += 185 * TICK_RATE;
  a.sample(c, h.world.tick, "craft", "");
  const ledger = lines.find(l => l.includes("event=ledger"))!;
  expect(ledger).toContain("build_s=285");
  expect(ledger).toContain("upkeep_s=15 idle_s=0");
  h.host.shutdown();
});

test("the scouting allowance survives interruptions and renews each hour", () => {
  const { h, ada } = camp(), c = h.client(ada)!;
  const activity = new Activity({ world: h.world, records: h.host.records });
  activity.enter(c);
  activity.begin(c, "scout");
  for (let i = 1; i <= 300; i++) {
    if (i === 150) {
      activity.end(c, "", "paused");
      h.world.tick += 50 * TICK_RATE;
      activity.resume(c, "scout");
    }
    h.world.tick += TICK_RATE;
    activity.sample(c, h.world.tick, "trip", "");
    expect(activity.searchSpent(c)).toBe(i === 300);
  }
  h.world.tick += 3250 * TICK_RATE;
  expect(activity.searchSpent(c)).toBe(false);
  h.host.shutdown();
});
