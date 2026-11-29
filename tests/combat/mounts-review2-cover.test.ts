// Review 2: cover. A raider seen to be hidden once, and rockets the turrets cannot see.
import { expect, test } from "bun:test";
import { writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { id, look, put, record, survivor, until, yard } from "../kit/kit.ts";
import { plant, turret, turretCamp } from "../fixtures/turrets.ts";

test("a raider who steps out of cover is fired on within a second", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", place: yard(), rules: { TurretDamageMultiplier: 0.01 } });
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z + 12 }, tribe: "Blues", god: true });
  const m = h.host.mounts;
  turret(h, ada, 0, 2);
  put(h, ada, { x: at.x - 100, z: at.z - 100 });
  h.run(3000);
  expect(m.shots).toBe(0);
  // The turret has just looked for him and found the wall in the way; he steps into the open.
  const casts = m.casts;
  expect(until(h, () => m.casts > casts, 10)).toBe(true);
  put(h, bob, { x: at.x + 12, z: at.z + 12 });
  const out = h.world.tick;
  expect(until(h, () => m.shots > 0, 10)).toBe(true);
  console.log(`first shot ${h.world.tick - out} ticks after he stepped out`);
  expect(h.world.tick - out).toBeLessThanOrEqual(30);
});

const X = 128, Z = 128;
/** The field with a wall 33 m long and 3 m high across the way north, 6 m off. */
function longWall() {
  const statics: MapStatic[] = [];
  for (let x = -15; x <= 15; x += 3) statics.push({ kind: "core:wall", x: X + x, y: 1.5, z: Z + 6, yaw: 0 });
  return { map: writeMap(flatMap(4, { id: "test:longwall", statics })), at: () => ({ x: X, z: Z }) };
}

/** Shots a base of 24 turrets south of the wall fires in five seconds at a raider in the open, while another behind the wall fires a rocket away each half second or not. */
function base(rockets: boolean): number {
  const { h, ada, me } = turretCamp({ tribe: "Reds", place: longWall(), rules: { TurretDamageMultiplier: 0.001 } });
  put(h, ada, { x: X - 100, z: Z - 100 });
  for (let i = 0; i < 24; i++) plant(h, "core:turret_auto", X - 11 + (i % 12) * 2, Z + 2 + Math.floor(i / 12) * 2, me.team, 2000);
  h.run(500);
  survivor(h, "a", { at: { x: X + 12, z: Z - 12 }, tribe: "Blues", god: true });
  const b = survivor(h, "b", { at: { x: X, z: Z + 9 }, tribe: "Greens", god: true });
  look(h, b, { x: X, y: 1.6, z: Z + 200 });
  h.run(2000);
  const m = h.host.mounts, shots = m.shots, p = h.host.projectiles;
  for (let k = 0; k < 10; k++) {
    if (rockets) p.launch(h.client(b)!, record(h, b), id("rocket_launcher"), 0, id("rocket"), 1);
    h.run(500);
  }
  return m.shots - shots;
}

test("rockets the turrets cannot see do not silence their fire on a raider in the open", () => {
  const quiet = base(false), loud = base(true);
  console.log(`shots in five seconds: ${quiet} with no rockets, ${loud} with a hidden rocket each half second`);
  expect(quiet).toBeGreaterThan(200);
  expect(loud).toBeGreaterThan(quiet * 0.8);
});
