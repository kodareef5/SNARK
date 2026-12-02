import { expect, test } from "bun:test";
import { BodyKeys } from "../../shared/flight/body.ts";
import { nativeSurface } from "../../shared/flight/suit-native.ts";
import { BTN_JUMP } from "../../shared/sim/character.ts";
import { castWorld, HIT_STRUCTURE, rayHit } from "../../shared/world/ray.ts";
import { DistrictCourse } from "../../tools/learn/district-course.ts";

test("district missions reuse the real map and reproduce the same seeded start", () => {
  const a = new DistrictCourse(), b = new DistrictCourse();
  a.reset("district-air", 52_000_017, .6, "dev");
  b.reset("district-air", 52_000_017, .6, "dev");
  expect(a.mapId).toBe("core:las-vegas");
  expect(a.world).toBe(b.world);
  expect(a.world.structs.count).toBeGreaterThan(0);
  expect(a.map).toBe(b.map);
  expect(a.start).toEqual(b.start);
  expect(a.goal).toEqual(b.goal);
  expect(a.body).toEqual(b.body);
  expect(a.start.y).toBeGreaterThan(nativeSurface(a.world, a.start.x, a.start.z) + 2);
});

test("a district street blocks direct flight on a real structure", () => {
  const c = new DistrictCourse();
  c.reset("district-street", 52_000_003, 1, "dev");
  const a = c.start, b = c.goal, length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length, dz = (b.z - a.z) / length;
  expect(castWorld(c.world, a.x, a.y + .8, a.z, dx, dy, dz, length, true)).toBe(HIT_STRUCTURE);
  const t = rayHit.t + 1;
  c.body.x = a.x + dx * t;
  c.body.z = a.z + dz * t;
  c.body.y = nativeSurface(c.world, c.body.x, c.body.z) + 20;
  c.body.vx = c.body.vy = c.body.vz = 0;
  c.step(new BodyKeys());
  expect(c.reason).toBe("over building");
  expect(c.clearances).toBe(0);
});

test("a Las Vegas roof delivery scores after a soft supported touchdown", () => {
  const c = new DistrictCourse(), k = new BodyKeys();
  c.reset("district-roof", 52_000_001, 1, "dev");
  expect(c.sourceRoof).toBe(false);
  expect(c.targetRoof).toBe(true);
  k.buttons = BTN_JUMP;
  c.step(k);
  expect(c.airborneTicks).toBe(1);
  Object.assign(c.body, c.goal, { y: c.goal.y + .015, vy: -1, vx: 0, vz: 0 });
  k.buttons = 0;
  for (let i = 0; i < 3; i++) c.step(k);
  expect(c.body.grounded).toBe(true);
  expect(c.success).toBe(false);
  c.step(k);
  expect(c.completedLegs).toBe(1);
  expect(c.success).toBe(true);
});
