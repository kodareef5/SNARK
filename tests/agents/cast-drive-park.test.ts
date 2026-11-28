// A driver with a spot takes the car in itself (server/cast/park.ts), played in the intent lab's park scenes.

import { expect, test } from "bun:test";
import { Driver, type CarState, type Turn } from "../../server/cast/drive.ts";
import { parkTurn } from "../../server/cast/park.ts";
import { BASE } from "../../server/cast/style.ts";
import type { CastWorld } from "../../server/cast/world.ts";
import { PARK_DEG, PARK_M, intentScene, playIntent } from "../../tools/decide/intents.ts";

/** A driver that keeps where its car was each turn. */
class Watched extends Driver {
  readonly seen: { x: number; z: number; yaw: number }[] = [];
  override turn(w: CastWorld, tick: number, car: CarState, tx: number, tz: number, ahead: (car: CarState) => boolean, cruise?: number): Turn {
    this.seen.push({ x: car.x, z: car.z, yaw: car.yaw });
    return super.turn(w, tick, car, tx, tz, ahead, cruise);
  }
}

/** Plays park scene `seed`: its counts, and the most the car's middle went past the spot the way it goes in, while lined up with it. */
function park(seed: number) {
  const s = intentScene("park", seed), driver = new Watched();
  const d = playIntent(s, { driver: () => driver }).drive, sp = s.spot!;
  const fx = Math.sin(sp.yaw), fz = Math.cos(sp.yaw), way = sp.back ? -1 : 1;
  let over = 0;
  for (const c of driver.seen) {
    const dx = c.x - sp.x, dz = c.z - sp.z, across = Math.abs(dx * fz - dz * fx), turned = Math.abs(Math.atan2(Math.sin(c.yaw - sp.yaw), Math.cos(c.yaw - sp.yaw)));
    if (across < 0.6 && turned < 0.45) over = Math.max(over, way * (dx * fx + dz * fz));
  }
  return { s, d, over };
}

test("a car parks forwards in a bay between parked cars, touching nothing", () => {
  const { s, d, over } = park(18);
  expect(s.fact).toContain("bay");
  expect(s.spot!.back).toBe(false);
  expect(d.ok).toBe(true);
  expect(d.own.placeErr!).toBeLessThanOrEqual(PARK_M);
  expect(d.own.headErr!).toBeLessThanOrEqual(PARK_DEG);
  expect(d.sides[0]!.contacts).toBe(0);
  expect(over).toBeLessThan(0.1);
});

test("a car backs into a kerb gap and stops on the spot, touching nothing", () => {
  const { s, d, over } = park(14);
  expect(s.fact).toContain("parallel");
  expect(s.spot!.back).toBe(true);
  expect(d.ok).toBe(true);
  expect(d.own.placeErr!).toBeLessThanOrEqual(PARK_M);
  expect(d.own.headErr!).toBeLessThanOrEqual(PARK_DEG);
  expect(d.sides[0]!.contacts).toBe(0);
  expect(over).toBeLessThan(0.35);
});

test("a car backs into a bay and stops on the spot, touching nothing", () => {
  const { s, d, over } = park(5);
  expect(s.fact).toContain("bay");
  expect(s.spot!.back).toBe(true);
  expect(d.ok).toBe(true);
  expect(d.sides[0]!.contacts).toBe(0);
  expect(over).toBeLessThan(0.1);
});

test("a driver far from its spot leaves the way there to the ordinary route", () => {
  const d = new Driver();
  d.style = BASE.park;
  d.spot = { x: 200, z: 200, yaw: 0, back: false };
  const w = { rate: 30, sizeX: 400, sizeZ: 400, blocked: () => false, ground: () => 1, water: () => 0 } as unknown as CastWorld;
  expect(parkTurn(d, w, 0, { x: 100, z: 100, yaw: 0, speed: 5 })).toBeNull();
});
