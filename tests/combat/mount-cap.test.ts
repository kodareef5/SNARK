// The cast cap: no more than TurretCastsPerTick casts a tick. A shot that does not fit waits a tick and is never lost,
// the turrets take turns, and shots at survivors go before shots at a herd brought as a decoy.
import { expect, test } from "bun:test";
import { creature, survivor } from "../kit/kit.ts";
import { fired, plant, turretCamp, type Turret } from "../fixtures/turrets.ts";

const TICKS = 300;

test("a cast cap makes shots wait, never drops them, and shares them fairly", () => {
  const { h, me, at } = turretCamp({ tribe: "Reds", rules: { TurretCastsPerTick: 2 } });
  const bob = survivor(h, "bob", { at: { x: at.x + 30, z: at.z }, tribe: "Blues", god: true });
  const line: Turret[] = [];
  for (let i = 0; i < 12; i++) line.push(plant(h, "core:turret_auto", at.x + 20 + (i % 4) * 3, at.z - 6 + Math.floor(i / 4) * 6, me.team, 2000));
  h.run(1000);
  const m = h.host.mounts;
  const [casts, shots, slipped] = [m.casts, m.shots, m.slipped];
  const before = line.map((t) => fired(h, t, 2000));
  h.run((TICKS * 1000) / 30);
  const each = line.map((t, k) => fired(h, t, 2000) - before[k]!);
  // Twelve want a shot every 10.5 ticks, 1.14 a tick: under a cap of 2 they all fit.
  expect(m.casts - casts).toBeLessThanOrEqual(2 * TICKS);
  expect(m.shots - shots).toBeGreaterThan(TICKS);
  expect(Math.min(...each)).toBeGreaterThan(0.8 * Math.max(...each));
  expect(m.slipped - slipped).toBe(0);
  void bob;
});

test("over the cap the turrets take turns and every shot due is fired late", () => {
  const { h, me, at } = turretCamp({ tribe: "Reds", rules: { TurretCastsPerTick: 2, DinoTurretDamageMultiplier: 0 } });
  const herd = [0, 1, 2, 3, 4, 5].map((k) => creature(h, "trike", { x: at.x + 30 + (k % 3) * 6, z: at.z + 20 + Math.floor(k / 3) * 6 }));
  const bob = survivor(h, "bob", { at: { x: at.x - 30, z: at.z }, tribe: "Blues", god: true });
  const decoys: Turret[] = [], guards: Turret[] = [];
  // A ring round the herd, so no turret stands in another's way.
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    decoys.push(plant(h, "core:turret_auto", at.x + 36 + Math.sin(a) * 22, at.z + 23 + Math.cos(a) * 22, me.team, 2000));
  }
  for (let i = 0; i < 2; i++) guards.push(plant(h, "core:turret_auto", at.x - 22, at.z - 3 + i * 6, me.team, 2000));
  h.run(100);
  for (const t of decoys) h.host.mounts.set(t.id, { mode: "wild" });
  for (const t of guards) h.host.mounts.set(t.id, { mode: "survivors" });
  h.run(1000);
  const m = h.host.mounts;
  const [casts, shots, slipped] = [m.casts, m.shots, m.slipped];
  const was = [...decoys, ...guards].map((t) => fired(h, t, 2000));
  h.run((TICKS * 1000) / 30);
  const now = [...decoys, ...guards].map((t, k) => fired(h, t, 2000) - was[k]!);
  const atHerd = now.slice(0, 40), atBob = now.slice(40);
  // The cap was used to the full, by shots and by the looks taken at picks, and shots waited.
  expect(m.casts - casts).toBeLessThanOrEqual(2 * TICKS);
  expect(m.casts - casts).toBeGreaterThan(1.95 * TICKS);
  expect(m.shots - shots).toBeGreaterThan(1.3 * TICKS);
  expect(m.slipped - slipped).toBeGreaterThan(0);
  // The guards on bob fired on their time: a shot each 10.5 ticks.
  for (const n of atBob) expect(n).toBeGreaterThanOrEqual(Math.floor(TICKS / 10.5) - 1);
  // The decoys shared what was left.
  const sum = atHerd.reduce((a, b) => a + b, 0);
  expect(sum).toBeGreaterThan(TICKS);
  expect(Math.min(...atHerd)).toBeGreaterThan(0.5 * (sum / atHerd.length));
  void herd;
  void bob;
});
