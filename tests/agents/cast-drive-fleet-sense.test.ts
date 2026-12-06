import { expect, test } from "bun:test";
import { FleetSense, type ObstacleView } from "../../shared/driving/road-fleet-sense.ts";
import type { DrivingWorld, Mover } from "../../shared/driving/world.ts";

const ego = { x: 20, z: 10, yaw: 0, speed: 0, self: 42 };
const route = { x: [20, 20], z: [10, 55] };
const wall: ObstacleView = { builtAt: (_x, z) => z >= 13, blockedAt: () => false };
const foot = (z: number): Mover => ({ x: 20, z, vx: 0, vz: 0, r: .4, halfLength: 0, yaw: 0, car: false });
const car = (z: number): Mover => ({ ...foot(z), r: 1, halfLength: 2, car: true });

function sample(sensor: FleetSense, movers: Mover[], tick: number, grid = wall): Float32Array {
  const world: DrivingWorld = {
    rate: 30, sizeX: 100, sizeZ: 100, ground: () => 1, water: () => 0, blocked: () => false,
    movers: () => movers,
  };
  const out = new Float32Array(120);
  sensor.write(world, grid, ego, route, 1, tick, .1, 0, 1, 0, 0, out);
  return out;
}

test("physical foot sight fills delayed person slots and preserves raster clearance", () => {
  const seen = foot(18), hidden = foot(17), near = foot(8);
  const movers = [foot(22), car(24), hidden, car(23), foot(21), car(19), near, seen,
    { ...foot(15), vx: Infinity }, foot(80)];
  const rays: Mover[] = [];
  const carSight = (_x: number, _z: number, peer: Mover) => peer.car;
  const source = new FleetSense(carSight);
  const treated = new FleetSense(carSight, (x, z, peer) => {
    expect([x, z]).toEqual([ego.x, ego.z]);
    rays.push(peer);
    return peer !== hidden;
  });
  for (const tick of [3, 6, 9]) {
    const base = sample(source, movers, tick), result = sample(treated, movers, tick);
    expect(result.slice(42, 108)).toEqual(base.slice(42, 108));
    expect(result.slice(114)).toEqual(base.slice(114));
    expect(result[69]).toBe(1);
    if (tick < 9) {
      expect(result.slice(15, 42)).toEqual(new Float32Array(27));
    } else {
      expect([base[23], base[32], base[41]]).toEqual([1, 0, 0]);
      expect([result[23], result[32], result[41]]).toEqual([1, 1, 1]);
      expect([result[16], result[25], result[34]]).toEqual([-.1, .4, .55].map(Math.fround));
      expect([result[109], result[111], result[113]]).toEqual([-2/30, 8/30, 11/30].map(Math.fround));
      expect([result[43], result[52], result[61]]).toEqual([.45, .65, .7].map(Math.fround));
    }
  }
  expect(rays).toHaveLength(12);
  expect(rays).toContain(seen);
  expect(rays.every(peer => !peer.car && peer !== near && Number.isFinite(peer.vx) && peer.z < 30)).toBe(true);
  const clear = sample(treated, movers, 12, { builtAt: () => false, blockedAt: () => false });
  expect(clear[69]).toBeLessThan(1);
});

test("a physically visible foot track predicts, expires and clears on reset", () => {
  const sensor = new FleetSense(undefined, () => true);
  const walking = { ...foot(18), vx: 2 };
  sample(sensor, [walking, car(19)], 3);
  sample(sensor, [], 6);
  const first = sample(sensor, [], 9), predicted = sample(sensor, [], 12);
  expect([first[15], first[23], first[50]]).toEqual([0, 1, 0]);
  expect(predicted[15]).toBeCloseTo(-.2 / 20);
  expect(predicted[22]).toBeCloseTo(3 / 90);
  for (const tick of [96, 99, 102]) {
    const result = sample(sensor, [], tick);
    if (tick === 102) expect(result[23]).toBe(0);
  }
  sample(sensor, [walking], 105);
  sensor.reset();
  for (const tick of [108, 111, 114]) expect(sample(sensor, [], tick)[23]).toBe(0);
});

test("occlusion ages the last measured car and never reveals its hidden motion", () => {
  let clear = true;
  const sensor = new FleetSense(() => clear);
  const peer = { ...car(18), vx: 2, yaw: .4 };
  const world = {rate: 30, sizeX: 100, sizeZ: 100, ground: () => 1, water: () => 0, blocked: () => false, movers: () => [peer]};
  const out = new Float32Array(120);
  // The nearest car's slot shows this read once two more reads have passed.
  const read = (tick: number, dt: number) => {
    sensor.write(world, wall, ego, route, 1, tick, dt, 0, 1, 0, 0, out);
    for (const later of [1, 2]) sensor.write(world, wall, ego, route, 1, tick + later, 0, 0, 1, 0, 0, out);
    return out.slice(42, 51);
  };
  expect([read(3, 0)[7], out[50]]).toEqual([0, 1]);
  clear = false;
  peer.x = 25; peer.vx = -10; peer.yaw = 1.2;
  const hidden = read(9, .1);
  expect(hidden[0]).toBeCloseTo(-.2/20);
  expect(hidden[2]).toBeCloseTo(-2/20);
  expect(hidden[5]).toBeCloseTo(Math.sin(.4));
  expect(hidden[7]).toBeCloseTo((9 - 5)/90);
  expect(hidden[8]).toBe(1);
  expect(read(99, 3).every(x => x === 0)).toBe(true);
  clear = true;
  const back = read(105, .1);
  expect(back[0]).toBeCloseTo(-5/20);
  expect(back.slice(7, 9)).toEqual(Float32Array.of(0, 1));
  sensor.reset(); clear = false;
  expect(read(108, .1).every(x => x === 0)).toBe(true);
});
