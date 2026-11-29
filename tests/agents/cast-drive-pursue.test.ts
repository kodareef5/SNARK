import { expect, test } from "bun:test";
import { Driver, type CarState, type Route } from "../../server/cast/drive.ts";
import { pursueAim } from "../../server/cast/pursue.ts";
import { styleOf } from "../../server/cast/style.ts";
import type { CastPlace, CastPlayer, CastWorld } from "../../server/cast/world.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";

/** 400 m of ground; `street` says where it is road, and everything else is built over when `built`. */
function world(street: (x: number, z: number) => boolean, built: boolean): CastWorld {
  return {
    rate: 30, sizeX: 400, sizeZ: 400,
    tick: () => 0, hour: () => 12, players: (): readonly CastPlayer[] => [], places: (): readonly CastPlace[] => [], seen: () => false,
    ground: (x, z) => (x < 0 || z < 0 || x >= 400 || z >= 400 ? -1 : street(x, z) ? GROUND_CLASS.ASPHALT : GROUND_CLASS.GROUND),
    water: () => 0,
    blocked: (x, z, r = 0.35) => built && !(street(x - r, z) && street(x + r, z)) && !(street(x, z - r) && street(x, z + r)),
  };
}

const open = world(() => true, false);
/** Streets 10 m wide every 50 m each way, at 25, 75, ... 375; blocks built up between. */
const onStreet = (v: number) => (((v % 50) + 50) % 50) >= 20 && (((v % 50) + 50) % 50) <= 30;
const town = world((x, z) => onStreet(x) || onStreet(z), true);

const GOAL = { x: 0, z: 0 };
const dummy = (x: number, z: number): Route => ({ x: [x - 8, x], z: [z, z] });

function chaser(): Driver {
  const d = new Driver();
  d.style = styleOf("chase", 3);
  return d;
}

test("a chaser aims ahead of a target crossing its way, not where it is", () => {
  const d = chaser(), car: CarState = { x: 100, z: 100, yaw: 0, speed: 10 };
  d.quarry = { x: 100, z: 160, vx: 12, vz: 0 };
  pursueAim(d, open, 0, car, 100, 160, GOAL);
  // Led by its time to get there, a couple of seconds of the target's 12 m/s.
  expect(GOAL.x).toBeGreaterThan(115);
  expect(Math.abs(GOAL.z - 160)).toBeLessThan(0.01);
});

test("a chaser routes again when its target turns away", () => {
  const d = chaser(), car: CarState = { x: 200, z: 100, yaw: 0, speed: 10 };
  d.quarry = { x: 200, z: 130, vx: 0, vz: 10 };
  expect(d.turn(open, 0, car, 200, 130, () => false)).toBe("drive");
  expect(d.routes).toBe(1);
  const end = () => d.route!.x.length - 1;
  expect(d.route!.z[end()]!).toBeGreaterThan(140);
  // Both drive on, a little apart; then the target turns off to +x.
  for (let tick = 3; tick <= 9; tick += 3) {
    car.z += 1;
    d.quarry.z += 1;
    pursueAim(d, open, tick, car, d.quarry.x, d.quarry.z, GOAL);
  }
  expect(d.route).not.toBeNull();
  d.quarry = { x: d.quarry.x, z: d.quarry.z, vx: 12, vz: 0 };
  pursueAim(d, open, 12, car, d.quarry.x, d.quarry.z, GOAL);
  expect(d.route).toBeNull();
  expect(GOAL.x).toBeGreaterThan(d.quarry.x + 8);
});

test("a chaser asks for a route no more often than its rate, near or far", () => {
  for (const far of [false, true]) {
    const d = chaser(), car: CarState = { x: 200, z: 200, yaw: 0, speed: 8 };
    let drops = 0;
    // A target circling fast about it: its goal is always off the route's end.
    for (let tick = 0; tick < 30 * 10; tick += 3) {
      const a = tick / 10, r = far ? 120 : 20;
      d.quarry = { x: 200 + r * Math.sin(a), z: 200 + r * Math.cos(a), vx: 15 * Math.cos(a), vz: -15 * Math.sin(a) };
      if (!d.route) d.route = dummy(car.x, car.z + 30);
      pursueAim(d, open, tick, car, d.quarry.x, d.quarry.z, GOAL);
      if (!d.route) drops++;
    }
    // Ten seconds: at most every 0.4 s near and every second far.
    expect(drops).toBeLessThanOrEqual(far ? 11 : 26);
    expect(drops).toBeGreaterThanOrEqual(far ? 8 : 15);
  }
});

test("a chaser's goal lies just short of a target standing still", () => {
  const d = chaser(), car: CarState = { x: 100, z: 100, yaw: 0, speed: 6 };
  d.quarry = { x: 100, z: 140, vx: 0, vz: 0 };
  pursueAim(d, open, 0, car, 100, 140, GOAL);
  expect(GOAL.z).toBeLessThan(140);
  expect(GOAL.z).toBeGreaterThan(135);
});

test("a chaser brakes to its target's pace once near, and not while far", () => {
  for (const [ahead, brakes] of [[9, true], [60, false]] as const) {
    const d = chaser(), car: CarState = { x: 200, z: 100, yaw: 0, speed: 20, along: 20 };
    d.quarry = { x: 200, z: 100 + ahead, vx: 0, vz: 8 };
    d.turn(open, 0, car, 200, 100 + ahead, () => false);
    // The route is made on the first turn; the next turn reads it with the cap.
    d.turn(open, 3, car, 200, 100 + ahead, () => false);
    expect(d.moveZ < 0).toBe(brakes);
  }
});

function runner(): Driver {
  const d = new Driver();
  d.style = styleOf("getaway", 5);
  return d;
}

const away = (g: { x: number; z: number }, car: CarState, px: number, pz: number) => (g.x - car.x) * (car.x - px) + (g.z - car.z) * (car.z - pz);

test("a getaway driver's goal lies on the road, far off and away from its pursuer", () => {
  const d = runner(), car: CarState = { x: 225, z: 125, yaw: 0, speed: 12 };
  d.quarry = { x: 225, z: 85, vx: 0, vz: 12 };
  pursueAim(d, town, 0, car, car.x, car.z, GOAL);
  expect(town.ground(GOAL.x, GOAL.z)).toBe(GROUND_CLASS.ASPHALT);
  expect(town.blocked(GOAL.x, GOAL.z, 1.2)).toBe(false);
  expect(Math.hypot(GOAL.x - car.x, GOAL.z - car.z)).toBeGreaterThan(90);
  expect(away(GOAL, car, 225, 85)).toBeGreaterThan(0);
});

test("a getaway driver picks again when its pursuer comes round in front", () => {
  const d = runner(), car: CarState = { x: 225, z: 125, yaw: 0, speed: 12 };
  d.quarry = { x: 225, z: 85, vx: 0, vz: 12 };
  pursueAim(d, town, 0, car, car.x, car.z, GOAL);
  const first = { ...GOAL };
  d.route = dummy(first.x, first.z);
  // The pursuer has cut through to between it and that goal.
  const px = car.x + (first.x - car.x) * 0.3, pz = car.z + (first.z - car.z) * 0.3;
  d.quarry = { x: px, z: pz, vx: 0, vz: 0 };
  pursueAim(d, town, 60, car, car.x, car.z, GOAL);
  expect(d.route).toBeNull();
  expect(Math.hypot(GOAL.x - first.x, GOAL.z - first.z)).toBeGreaterThan(20);
  expect(away(GOAL, car, px, pz)).toBeGreaterThan(0);
  expect(town.ground(GOAL.x, GOAL.z)).toBe(GROUND_CLASS.ASPHALT);
});

test("a getaway driver keeps its goal while the pursuer stays behind", () => {
  const d = runner(), car: CarState = { x: 225, z: 125, yaw: 0, speed: 12 };
  d.quarry = { x: 225, z: 85, vx: 0, vz: 12 };
  pursueAim(d, town, 0, car, car.x, car.z, GOAL);
  const first = { ...GOAL };
  d.route = dummy(first.x, first.z);
  pursueAim(d, town, 60, car, car.x, car.z, GOAL);
  expect(d.route).not.toBeNull();
  expect(GOAL).toEqual(first);
});
