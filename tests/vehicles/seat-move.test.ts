import { expect, test } from "bun:test";
import { NO_CLIPS, Pose } from "../../shared/anim/clip.ts";
import { HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { createOccupantSeat, OccupantBody, occupantSeat } from "../../shared/anim/occupant.ts";
import { AnimState, HumanAnim, humanPose } from "../../shared/anim/pose.ts";
import { JACK_FREE, JACK_HAUL, JACK_HELD, JACK_WIND, JACKED_OUT, packSeatMove } from "../../shared/anim/reactions.ts";
import { doorStand, seatRecoil, seatMovePlace } from "../../shared/anim/seat-move.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { atDoor, DOOR_SLOT, seatIndexOf, type Seat } from "../../shared/sim/seats.ts";
import { vehiclePoint } from "../../shared/sim/vehicle-frame.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry(), compact = reg.vehicle[reg.index.get("core:compact")!]!, driver = compact.seats.find(s => s.driver)!;
const carrier = { x: 12, y: 1, z: 12, yaw: .5, pitch: .1, roll: -.1 };
const body = new OccupantBody(), anim = new HumanAnim(NO_CLIPS);

function joints(seat: Seat, word: number, tick: number, yaw = carrier.yaw): Float64Array {
  const mount = createOccupantSeat(), state = new AnimState(), points = new Float64Array(HUMAN_BONES * 3);
  occupantSeat(compact, seat, carrier, yaw, mount);
  state.react = word;
  body.vehicle(anim, state, tick, mount, HUMAN.rest);
  const frame = body.frame, local = body.solved.pos;
  for (let i = 0; i < points.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const row = 3 + axis * 3;
      points[i + axis] = frame[axis]! + frame[row]! * local[i]! + frame[row + 1]! * local[i + 1]! + frame[row + 2]! * local[i + 2]!;
    }
  }
  return points;
}

function standing(seat: Seat, across: number, along: number, yaw: number): Float64Array {
  const point = new Float64Array(3), stand = doorStand(compact, seat, .4, undefined, carrier);
  stand[0]! += across; stand[2]! += along;
  vehiclePoint(carrier, stand, point);
  const walker = { x: point[0]!, y: point[1]!, z: point[2]!, yaw, pitch: 0, roll: 0 }, pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  humanPose(anim, new AnimState(), 249, pose);
  solve(HUMAN, pose, solved);
  const points = new Float64Array(HUMAN_BONES * 3);
  for (let i = 0; i < points.length; i += 3) {
    vehiclePoint(walker, solved.pos.subarray(i, i + 3), point);
    points.set(point, i);
  }
  return points;
}

function largestStep(a: Float64Array, b: Float64Array): number {
  let largest = 0;
  for (let i = 0; i < a.length; i += 3) largest = Math.max(largest, Math.hypot(a[i]! - b[i]!, a[i + 1]! - b[i + 1]!, a[i + 2]! - b[i + 2]!));
  return largest;
}

test("the pull's joints meet at each change of move on either side", () => {
  const wind = packSeatMove(JACK_WIND, 250, 30, .5, -.25), held = packSeatMove(JACK_HELD, 250, 30);
  const out = packSeatMove(JACKED_OUT, 280, 9), haul = packSeatMove(JACK_HAUL, 280, 22);
  const free = packSeatMove(JACK_FREE, 253, 8, seatRecoil(held, 253)), again = packSeatMove(JACK_HELD, 256, 30, seatRecoil(free, 256));
  for (const side of [1, -1]) {
    const seat: Seat = { ...driver, entry: [side * Math.abs(driver.entry[0]), driver.entry[1], driver.entry[2]],
      anchor: [side * Math.abs(driver.anchor[0]), driver.anchor[1], driver.anchor[2]] };
    const yaw = carrier.yaw + side * 1.9;
    expect(largestStep(standing(seat, .5, -.25, yaw), joints(seat, wind, 250, yaw))).toBeLessThan(.06);
    expect(largestStep(joints(seat, 0, 249), joints(seat, held, 250))).toBeLessThan(.06);
    expect(largestStep(joints(seat, held, 279), joints(seat, out, 280))).toBeLessThan(.06);
    expect(largestStep(joints(seat, wind, 279), joints(seat, haul, 280))).toBeLessThan(.06);
    expect(largestStep(joints(seat, haul, 301), joints(seat, 0, 302))).toBeLessThan(.06);
    expect(largestStep(joints(seat, held, 253), joints(seat, free, 253))).toBeLessThan(.06);
    expect(largestStep(joints(seat, free, 256), joints(seat, again, 256))).toBeLessThan(.06);
    expect(largestStep(joints(seat, free, 260), joints(seat, 0, 261))).toBeLessThan(.06);
    expect(seatMovePlace(compact, seat, out, 289)[0]! * side).toBeGreaterThanOrEqual(compact.spec.halfWidth + .5);
  }
});

test("a long pull holds its last grab across the clock wrap", () => {
  const first = packSeatMove(JACK_WIND, 12, 300, .5, -.25), held = packSeatMove(JACK_WIND, 138, 0);
  const stand = doorStand(compact, driver);
  expect(seatMovePlace(compact, driver, first, 12)[0]).toBe(stand[0]! + .5);
  expect(seatMovePlace(compact, driver, first, 20)[0]).toBe(stand[0]);
  expect(largestStep(joints(driver, first, 137), joints(driver, held, 138))).toBeLessThan(.06);
  expect(largestStep(joints(driver, held, 138), joints(driver, held, 394))).toBe(0);
});

test("a car door names its seat and leaves the impale slot free", () => {
  expect([1, 16, DOOR_SLOT, DOOR_SLOT + 15, 0, 17, 255].map(seatIndexOf)).toEqual([0, 15, 0, 15, -1, -1, -1]);
  expect([1, 16, DOOR_SLOT, DOOR_SLOT + 15, 255].map(atDoor)).toEqual([false, false, true, true, false]);
});
