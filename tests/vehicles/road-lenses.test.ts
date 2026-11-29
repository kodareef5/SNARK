import { expect, test } from "bun:test";
import { ROAD_LAMPS } from "../../content/vehicles/road-lamps.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_LAMP, FramePacket, PASS_FAR, PASS_NEAR } from "../../client/core/render/packet.ts";
import { ROAD_LENS_CARS, RoadLenses } from "../../client/core/render/road-lenses.ts";

const compact = ROAD_LAMPS["core:compact"]!;
const cam = new Camera();
cam.split = 100;
cam.update();

function transform(distance: number, approaching = false): Float64Array {
  const sign = approaching ? -1 : 1;
  return new Float64Array([sign, 0, 0, 0, 0, 1, 0, -1, 0, 0, sign, distance]);
}

function shot(distance: number, approaching: boolean, night: number, reverse: boolean, rows = 720) {
  const lenses = new RoadLenses(), packet = new FramePacket();
  lenses.add(cam, rows, transform(distance, approaching), compact, night, reverse, false, 1);
  lenses.finish();
  lenses.write(packet);
  return packet;
}

function alpha(p: FramePacket, n: number): number {
  return (p.detailWords[n * DETAIL_FLOATS + DETAIL.misc]! >>> 16) & 255;
}

test("a passing compact shows white ahead and red behind, with white in reverse", () => {
  const front = shot(12, true, 1, true), back = shot(12, false, 1, true);
  expect(front.detailCount).toBe(2);
  expect(back.detailCount).toBe(4);
  expect(front.details[2]!).toBeCloseTo(12 - compact.head[2] - .012, 3);
  const red = (p: FramePacket, n: number) => ((p.detailWords[n * DETAIL_FLOATS + DETAIL.colourA]! >>> 16) & 255) < 64;
  expect(red(front, 0)).toBe(false);
  expect([0, 1, 2, 3].filter(i => red(back, i))).toHaveLength(2);
  expect(shot(12, true, 0, false).detailCount).toBe(0);
  const parking = shot(12, false, 0, true);
  expect(parking.detailCount).toBe(2);
  expect(red(parking, 0)).toBe(false);
  expect(Math.abs(parking.details[0]!)).toBeCloseTo(compact.reverse[0], 4);
  expect(alpha(shot(12, true, .3, false), 0)).toBeLessThan(alpha(front, 0));
});

test("the lens pair turns and banks with the chassis", () => {
  const matrix = new Float64Array([0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 12]);
  const lights = new RoadLenses(), packet = new FramePacket();
  lights.add(cam, 720, matrix, compact, 1, false, false, 7);
  lights.finish();
  lights.write(packet);
  expect(packet.detailCount).toBe(2);
  expect(packet.details[0]!).toBeCloseTo(-compact.tail[1], 2);
  expect(Math.abs(packet.details[1]!)).toBeCloseTo(compact.tail[0], 3);
  expect(packet.details[DETAIL.across + 1]!).toBeGreaterThan(.1);
  expect((packet.detailWords[DETAIL.misc]! >>> 8) & 255).toBe(DETAIL_LAMP);
});

test("distant headlights merge and dim at a radius of two scene pixels", () => {
  const near = shot(80, true, 1, false, 360);
  const far = shot(400, true, 1, false, 360);
  const edge = shot(460, true, 1, false, 360);
  expect(near.detailCount).toBe(2);
  expect(far.detailCount).toBe(1);
  expect(far.details[0]!).toBeCloseTo(0);
  const radiusInPixels = far.details[DETAIL.along + 1]! / ((400 - compact.head[2]) * 2 * Math.tan(cam.fovY / 2) / 360);
  expect(Math.abs(radiusInPixels)).toBeCloseTo(2, 3);
  expect(shot(400, true, 1, false, 1440).detailCount).toBe(2);
  expect(alpha(edge, 0)).toBeGreaterThan(0);
  expect(alpha(edge, 0)).toBeLessThan(alpha(far, 0));
  expect(alpha(far, 0)).toBeLessThan(alpha(near, 0));
  expect(shot(500, true, 1, false).detailCount).toBe(0);
});

test("one batch spans both depth ranges and clips cars outside the view", () => {
  const lights = new RoadLenses(), packet = new FramePacket();
  const matrix = transform(140, true);
  lights.add(cam, 720, matrix, compact, 1, false, false, 0);
  matrix[11] = 10;
  lights.add(cam, 720, matrix, compact, 1, false, true, 1);
  matrix[3] = 80;
  lights.add(cam, 720, matrix, compact, 1, false, false, 2);
  lights.finish();
  expect(lights.passes(cam)).toBe((1 << PASS_FAR) | (1 << PASS_NEAR));
  lights.write(packet);
  expect(packet.detailCount).toBe(4);
  expect(packet.details[2]!).toBeGreaterThan(100);
  lights.begin();
  expect(lights.count).toBe(0);
});

test("crowded lens batches keep the closest cars and the viewer's vehicle", () => {
  const lights = new RoadLenses(), packet = new FramePacket();
  for (let i = ROAD_LENS_CARS; i >= 0; i--) {
    lights.add(cam, 1440, transform(15 + i), compact, 1, true, false, i);
  }
  lights.add(cam, 1440, transform(130), compact, 1, true, true, ROAD_LENS_CARS + 1);
  lights.finish();
  lights.write(packet);
  expect(packet.detailCount).toBe(4 * ROAD_LENS_CARS);
  expect(packet.details[2]!).toBeGreaterThan(120);
  expect(packet.details[4 * DETAIL_FLOATS + 2]!).toBeCloseTo(15 + ROAD_LENS_CARS - 2 + compact.tail[2] - .012, 2);
});
