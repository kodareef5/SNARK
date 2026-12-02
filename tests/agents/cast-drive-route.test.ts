import { expect, test } from "bun:test";
import { Driver, arcClear, backSteer, route, type CarState, type PassLeg } from "../../server/cast/drive.ts";
import type { CastPlace, CastPlayer, CastWorld } from "../../server/cast/world.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";

/** Asphalt everywhere on 256 m, with walls where `walls` says: boxes, x0, z0, x1, z1. */
function world(walls: [number, number, number, number][] = []): CastWorld & { asked: number } {
  const inWall = (x: number, z: number, r: number) => walls.some(([x0, z0, x1, z1]) => x >= x0 - r && x <= x1 + r && z >= z0 - r && z <= z1 + r);
  const w = {
    rate: 30, sizeX: 256, sizeZ: 256, asked: 0,
    tick: () => 0, hour: () => 12, players: (): readonly CastPlayer[] => [], places: (): readonly CastPlace[] => [], seen: () => false,
    ground: (x: number, z: number) => (x < 0 || z < 0 || x >= 256 || z >= 256 ? -1 : GROUND_CLASS.ASPHALT),
    water: () => 0,
    blocked: (x: number, z: number, r = 0.35) => {
      w.asked++;
      return inWall(x, z, r);
    },
  };
  return w;
}

const passes = (r: { x: number[]; z: number[] }, x: number, z: number, near: number) => r.x.some((rx, i) => Math.hypot(rx - x, r.z[i]! - z) < near);

test("a route reaches a goal beside a wall a car's cell does not fit at", () => {
  // A street 8 m wide between walls at z 156 and 164; the goal sits 1.2 m from the far wall.
  const w = world([[0, 0, 256, 156], [0, 164, 256, 256]]);
  const r = route(w, 30, 158.5, 220, 162.8);
  expect(r).not.toBeNull();
  expect(r!.x.at(-1)).toBe(220);
  expect(r!.z.at(-1)).toBe(162.8);
});

test("a route keeps out of a place a car was stopped at", () => {
  const w = world();
  const straight = route(w, 40, 128, 200, 128)!;
  expect(passes(straight, 120, 128, 3)).toBe(true);
  const round = route(w, 40, 128, 200, 128, [{ x: 120, z: 128, r: 6 }])!;
  expect(passes(round, 120, 128, 5.9)).toBe(false);
});

test("a driver waits longer each time before asking again for a route that is not there", () => {
  // The goal is walled in on every side.
  const w = world([[150, 100, 151, 160], [190, 100, 191, 160], [150, 100, 191, 101], [150, 159, 191, 160]]);
  const d = new Driver(), car: CarState = { x: 40, z: 128, yaw: 0, speed: 0 };
  const turns: number[] = [];
  let coasted = 0;
  for (let tick = 0; tick < 30 * 20; tick += 3) {
    const before = d.routes;
    // It coasts ("drive") while its search runs in slices, and has no route ("none") once the search is over.
    const turn = d.turn(w, tick, car, 170, 130, () => false);
    expect(["none", "drive"]).toContain(turn);
    if (turn === "drive") coasted++;
    if (d.routes > before) turns.push(tick);
  }
  expect(coasted).toBeGreaterThan(0);
  expect(coasted).toBeLessThan(60);
  // Asked at once, then 2, 4 and 8 seconds after each search ends: four searches in twenty seconds, not one every turn.
  expect(turns.length).toBe(4);
  expect(turns[1]! - turns[0]!).toBeGreaterThanOrEqual(60);
  expect(turns[2]! - turns[1]!).toBeGreaterThanOrEqual(120);
});

test("a stuck car backs off toward the side with room behind it", () => {
  // Facing +z; a wall behind and to its left (+x side of a car facing +z is its left).
  const w = world([[101, 90, 110, 99]]);
  const car: CarState = { x: 100, z: 103, yaw: 0, speed: 0 };
  expect(arcClear(w, car, 0, -1, 3.5)).toBeLessThan(3.5);
  const s = backSteer(w, car, 110, 110);
  expect(arcClear(w, car, s, -1, 3.5)).toBeGreaterThan(arcClear(w, car, 0, -1, 3.5));
});

test("a route keeps a wide car out of a street only a compact fits down", () => {
  // A street 9 m wide from x 60 to 200; ground open at both ends.
  const w = world([[60, 0, 200, 123.5], [60, 132.5, 200, 256]]);
  expect(route(w, 40, 128, 220, 128)).not.toBeNull();
  const wide = { halfWidth: 2.2, halfLength: 4, wheelbase: 5, maxSteer: 0.5 };
  const r = route(w, 40, 128, 220, 128, [], wide);
  expect(r === null || r.z.every((z, i) => r.x[i]! < 60 || r.x[i]! > 200 || z < 123.5 || z > 132.5)).toBe(true);
});

test("a driver's detour keeps every leg clear and refuses a guarded destination", () => {
  const w = world(), d = new Driver();
  const pass: PassLeg = (x, z, tx, tz) => {
    const dx = tx - x, dz = tz - z;
    const t = Math.max(0, Math.min(1, ((124 - x) * dx + (134 - z) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x + t * dx - 124, z + t * dz - 134) >= 25;
  };
  d.pass = pass;
  const car = { x: 40, z: 128, yaw: Math.PI / 2, speed: 0 };
  for (let tick = 0; tick < 300 && !d.route; tick++) d.turn(w, tick, car, 200, 128, () => false);
  expect(d.route).not.toBeNull();
  const r = d.route!;
  for (let i = 1; i < r.x.length; i++) expect(pass(r.x[i - 1]!, r.z[i - 1]!, r.x[i]!, r.z[i]!)).toBe(true);
  expect(r.x.at(-1)).toBe(200);
  d.reset();
  d.avoid.push({ x: 55, z: 110, r: 2 });
  for (let tick = 301; tick < 400; tick++) d.turn(w, tick, car, 124, 134, () => false);
  expect(d.route).toBeNull();
});

test("a driver's policy presses the keys along the driver's own route, and says when it is there", () => {
  const w = world(), d = new Driver(), car: CarState = { x: 40, z: 128, yaw: Math.PI / 2, speed: 0 };
  const seen: number[] = [];
  d.policy = (_w, _tick, c, r, next) => {
    seen.push(r.x.length);
    const done = Math.hypot(r.x[r.x.length - 1]! - c.x, r.z[r.z.length - 1]! - c.z) < 2;
    return { moveX: 12, moveZ: done ? 0 : 99, handbrake: done, next, done, want: 9 };
  };
  // The turn its search ends in drives on at once, by the policy's keys.
  let turn = d.turn(w, 0, car, 200, 128, () => false), tick = 0;
  while (!d.route && tick < 300) turn = d.turn(w, (tick += 3), car, 200, 128, () => false);
  const route = d.route!;
  expect([turn, d.moveX, d.moveZ, d.handbrake]).toEqual(["drive", 12, 99, false]);
  expect(seen).toEqual([route.x.length]);
  Object.assign(car, { x: route.x.at(-1)!, z: route.z.at(-1)! });
  expect(d.turn(w, tick + 3, car, 200, 128, () => false)).toBe("done");
});
