// Review 2: creatures whose shape the turret's aim does not fit.
import { expect, test } from "bun:test";
import { creature, pos, put } from "../kit/kit.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

/** Shots and hits of a turret on a wild creature of `species` standing 15 m off, over four seconds. */
function onWild(species: string): { shots: number; hits: number; y: number } {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretDamageMultiplier: 0.001 } });
  const b = creature(h, species, { x: at.x + 14, z: at.z + 6 }, 100);
  const m = h.host.mounts, shots = m.shots, hits = m.hits;
  turret(h, ada, 0, 3);
  put(h, ada, { x: at.x - 100, z: at.z - 100 });
  h.run(4000);
  return { shots: m.shots - shots, hits: m.hits - hits, y: pos(h, b.e).y };
}

test("control: a turret's rounds strike a wild rex in reach", () => {
  const r = onWild("rex");
  expect(r.shots).toBeGreaterThan(5);
  expect(r.hits).toBeGreaterThan(r.shots / 2);
});

test("a turret's rounds strike a wild brachio in reach", () => {
  const r = onWild("brachio");
  console.log(`brachio: ${r.hits} of ${r.shots}`);
  expect(r.shots).toBeGreaterThan(5);
  expect(r.hits).toBeGreaterThan(r.shots / 2);
});

test("a turret's rounds strike a wild spino in reach", () => {
  const r = onWild("spino");
  console.log(`spino: ${r.hits} of ${r.shots}`);
  expect(r.shots).toBeGreaterThan(5);
  expect(r.hits).toBeGreaterThan(r.shots / 2);
});

test("a turret's rounds strike a wild pteranodon in flight", () => {
  const r = onWild("pteranodon");
  console.log(`pteranodon at ${r.y.toFixed(1)} m: ${r.hits} of ${r.shots}`);
  expect(r.y).toBeGreaterThan(3);
  expect(r.shots).toBeGreaterThan(5);
  expect(r.hits).toBeGreaterThan(r.shots / 2);
});
