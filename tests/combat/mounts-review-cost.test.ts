// Review: what a tick or a setting change costs with many turrets.
import { expect, test } from "bun:test";
import { plant, turretCamp } from "../fixtures/turrets.ts";

function arming(hard: boolean): number {
  const { h, me } = turretCamp({ tribe: "Reds", rules: { bHardLimitTurretsInRange: hard } });
  for (let i = 0; i < 2000; i++) plant(h, "core:turret_auto", 20 + (i % 45) * 5, 20 + Math.floor(i / 45) * 5, me.team, 0);
  const t0 = performance.now();
  h.run(100);
  const ms = performance.now() - t0;
  expect(h.host.mounts.count).toBe(2000);
  return ms;
}

test("two thousand turrets arm in about the same time with the hard limit on", () => {
  const soft = arming(false);
  const hard = arming(true);
  console.log(`arming 2000: soft ${soft.toFixed(0)} ms, hard ${hard.toFixed(0)} ms`);
  expect(hard).toBeLessThan(Math.max(soft * 4, 500));
});

function settingChange(turrets: number): number {
  const { h, me } = turretCamp({ tribe: "Reds" });
  for (let i = 0; i < turrets; i++) plant(h, "core:turret_auto", 20 + (i % 45) * 5, 20 + Math.floor(i / 45) * 5, me.team, 0);
  h.run(1500);
  let best = Infinity;
  for (const v of ["false", "true", "false"]) {
    const t0 = performance.now();
    expect(h.host.setSetting("SurvivorsBlock", v)).toBe("");
    h.server.tick();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

test("a setting that is not the turrets' costs two thousand turrets little", () => {
  const none = settingChange(0);
  const many = settingChange(2000);
  console.log(`unrelated setting change: no turrets ${none.toFixed(1)} ms, 2000 turrets ${many.toFixed(1)} ms`);
  expect(many - none).toBeLessThan(10);
});
