import { expect } from "bun:test";
import { breachAimTrial } from "../../tools/shark/aim.ts";
import { breachNetworkTrial } from "../../tools/shark/breach.ts";
import { artTest } from "../fixtures/needs-art.ts";

artTest("rewound shots meet the shark and rider a delayed observer sees", () => {
  const m = breachAimTrial("var/shark/breach");
  expect(m.trunk).toBeLessThan(.08);
  expect(m.head).toBeLessThan(.15);
  expect(m.agreed / m.rays).toBeGreaterThanOrEqual(.99);
  expect(m.sameZone / m.rays).toBeGreaterThanOrEqual(.99);
  expect(m.hits).toBeGreaterThan(1000);
  expect(m.heads).toBeGreaterThan(100);
  expect(m.misses).toBeGreaterThan(1000);
  const air = m.rows.filter(r => r.phase === "air");
  expect(air.length).toBeGreaterThan(8);
  const hits = air.reduce((sum, r) => sum + r.hits, 0);
  expect(air.reduce((sum, r) => sum + r.disagree + r.zones, 0) / hits).toBeLessThan(.01);
}, 120000);

artTest("a rider predicts both water entries and impacts over a jittery link", () => {
  const course = breachNetworkTrial(120);
  for (const entry of [course.clean, course.flop]) {
    expect(entry.pulseTicks.length).toBeGreaterThanOrEqual(3);
    expect(entry.corrections).toBe(0);
  }
  for (const strike of [course.bridge, course.hull]) {
    expect(strike.down && !strike.seated).toBe(true);
    expect(strike.corrections).toBeLessThanOrEqual(1);
  }
});
