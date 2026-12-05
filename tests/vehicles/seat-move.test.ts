import { expect, test } from "bun:test";
import { NO_CLIPS, Pose } from "../../shared/anim/clip.ts";
import { B_FOOT_L, B_FOOT_R, B_FINGERS_L, B_FINGERS_R, B_HAND_L, B_HAND_R, B_HEAD, B_PROP_L, B_PROP_R, B_LOWER_ARM_L, B_LOWER_ARM_R, B_LOWER_LEG_L, B_LOWER_LEG_R, B_TOE_L, B_TOE_R, B_UPPER_LEG_L, B_UPPER_LEG_R, B_UPPER_ARM_L, B_UPPER_ARM_R, B_UPPER_CHEST, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { createOccupantSeat, OccupantBody, occupantSeat, seatBody } from "../../shared/anim/occupant.ts";
import { AnimState, HumanAnim, humanPose } from "../../shared/anim/pose.ts";
import { JACK_FREE, JACK_HAUL, JACK_HELD, JACK_WIND, JACKED_OUT, packJackSettle, packSeatMove } from "../../shared/anim/reactions.ts";
import { doorHandle, doorStand, jackStyle, seatRecoil, seatMovePlace } from "../../shared/anim/seat-move.ts";
import { boneToModel, Solved, solve } from "../../shared/anim/skeleton.ts";
import { atDoor, DOOR_SLOT, seatIndexOf, type Seat } from "../../shared/sim/seats.ts";
import { HEAD_MARGIN, headClearance, seatFit } from "../../shared/anim/seat-fit.ts";
import { validateVehicleDefinition } from "../../shared/sim/vehicle-checks.ts";
import { vehiclePoint } from "../../shared/sim/vehicle-frame.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry(), compact = reg.vehicle[reg.index.get("core:compact")!]!, driver = compact.seats.find(s => s.driver)!;
const carrier = { x: 12, y: 1, z: 12, yaw: .5, pitch: .1, roll: -.1 };
const body = new OccupantBody(), anim = new HumanAnim(NO_CLIPS);

test("each seat pin lands at the fully fitted body's origin", () => {
  const seat = createOccupantSeat(), st = new AnimState(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const rotation = new Float64Array(4), full = new Float64Array(3), pin = new Float64Array(3);
  const tilted = { ...carrier, steering: .4 };
  for (const [def, word, age] of [
    [driver, 0, 0], [compact.seats[1]!, 0, 5], [driver, packSeatMove(JACK_WIND, 10, 30, .5, -.25), 2],
    [driver, packSeatMove(JACK_HELD, 10, 30), 3], [driver, packSeatMove(JACK_HAUL, 10, 22), 18],
    [driver, packSeatMove(JACKED_OUT, 10, 9), 4], [driver, packJackSettle(10, 4), 3],
  ] as const) {
    occupantSeat(compact, def, tilted, .8, seat);
    st.react = word;
    st.pitch = -7;
    seatBody(anim, st, 10 + age, seat, HUMAN.rest, null, pose, solved, rotation, full);
    seatBody(anim, st, 10 + age, seat, HUMAN.rest, null, pose, solved, rotation, pin, undefined, true);
    expect(pin).toEqual(full);
  }
});

test("an unchanged driver reuses the roof fit and a new look refits it", () => {
  let reads = 0;
  const room = driver.room!;
  const def = { ...driver, room: { ...room, get roof() { reads++; return room.roof; } } };
  const seat = createOccupantSeat(), st = new AnimState(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const turn = new Float64Array(4), pin = new Float64Array(3), full = new Float64Array(3);
  function check(yaw: number, steering: number, pitch: number, x: number): number {
    occupantSeat(compact, def, { ...carrier, steering, pitch, x }, yaw, seat);
    seatBody(anim, st, 10, seat, HUMAN.rest, null, pose, solved, turn, full);
    reads = 0;
    seatBody(anim, st, 10, seat, HUMAN.rest, null, pose, solved, turn, pin, undefined, true);
    expect(pin).toEqual(full);
    return reads;
  }
  expect(check(.5, 0, 0, 12)).toBeGreaterThan(0);
  expect(check(.5, 0, 0, 14)).toBe(0);
  expect(check(.85, 0, 0, 14)).toBeGreaterThan(0);
  check(.85, .4, -.2, 16);
  expect(check(.85, .4, -.2, 16)).toBe(0);
});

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
    const seat = driverOn(side);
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

test("an interrupted haul starts at its drawn pose and slides straight to the seat", () => {
  const start = 247, ordinary = packSeatMove(JACK_HAUL, start, 22), seat = driverOn(1);
  for (const age of [0, 4, 9, 16, 20, 21]) {
    const now = start + age, recovery = packJackSettle(now, age);
    const began = joints(seat, ordinary, now), seated = joints(seat, 0, now + 5);
    expect(joints(seat, recovery, now)).toEqual(began);
    const hip = (a: Float64Array, b: Float64Array) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    let remaining = hip(began, seated);
    for (const dt of [1, 2.5, 4, 5]) {
      const points = joints(seat, recovery, now + dt), distance = hip(points, seated);
      expect(distance).toBeLessThanOrEqual(remaining + .00001);
      remaining = distance;
    }
    expect(joints(seat, recovery, now + 5)).toEqual(seated);
  }
});

test("a long pull holds its last grab across the clock wrap", () => {
  const first = packSeatMove(JACK_WIND, 12, 300, .5, -.25), held = packSeatMove(JACK_WIND, 138, 0);
  const stand = doorStand(compact, driver);
  expect(seatMovePlace(compact, driver, first, 12)[0]).toBe(stand[0]! + .5);
  expect(seatMovePlace(compact, driver, first, 20)).toEqual(seatMovePlace(compact, driver, packSeatMove(JACK_WIND, 12, 300), 20));
  expect(largestStep(joints(driver, first, 137), joints(driver, held, 138))).toBeLessThan(.06);
  expect(largestStep(joints(driver, held, 138), joints(driver, held, 394))).toBe(0);
});

test("a car door names its seat and leaves the impale slot free", () => {
  expect([1, 16, DOOR_SLOT, DOOR_SLOT + 15, 0, 17, 255].map(seatIndexOf)).toEqual([0, 15, 0, 15, -1, -1, -1]);
  expect([1, 16, DOOR_SLOT, DOOR_SLOT + 15, 255].map(atDoor)).toEqual([false, false, true, true, false]);
});

function driverOn(side: number): Seat {
  const seat = compact.seats.find(s => s.entry[0] * side > 0)!;
  return { ...seat, driver: true };
}

const levelCar = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
function at(seat: Seat, word: number, tick: number, def = compact) {
  const mount = createOccupantSeat(), st = new AnimState();
  occupantSeat(def, seat, levelCar, 0, mount);
  st.react = word;
  body.vehicle(anim, st, tick, mount, HUMAN.rest);
}

function touch(bone: number, x = 0, y = 0, z = 0): number[] {
  const p = [0, 0, 0];
  boneToModel(body.solved, bone, x, y, z, p);
  return p.map((value, axis) => value + body.frame[axis]!);
}

function distance(a: number[], b: number[]): number {
  return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
}

function crownEdge(side: number): number {
  const i = B_HEAD * 3;
  return Math.min(...[HUMAN.capA, HUMAN.capB].map(cap =>
    side * touch(B_HEAD, cap[i]!, cap[i + 1]!, cap[i + 2]!)[0]! - HUMAN.capR[B_HEAD]!));
}

test("the thief grips through the opening and turns to send the driver rearward", () => {
  const sedan = reg.vehicle[reg.index.get("core:patrol_sedan")!]!;
  const wind = packSeatMove(JACK_WIND, 0, 30), held = packSeatMove(JACK_HELD, 0, 30);
  const haul = packSeatMove(JACK_HAUL, 30, 22), out = packSeatMove(JACKED_OUT, 30, 9);
  for (const [def, seat] of [[compact, driverOn(1)], [compact, driverOn(-1)], [sedan, sedan.seats[0]!]] as const) {
    const side = Math.sign(seat.entry[0]), rail = def.spec.halfWidth;
    for (const tick of [24, 29, 30, 32, 34]) {
      at(seat, tick < 30 ? held : out, tick, def);
      const head = touch(B_HEAD), grip = touch(B_UPPER_CHEST, side * .10, .06, .08);
      at(seat, tick < 30 ? wind : haul, tick, def);
      expect(side * touch(B_HEAD)[0]!).toBeGreaterThan(rail - .07);
      if (tick <= 30) expect(head[2]! - touch(B_HEAD)[2]!).toBeGreaterThan(.20);
      expect(distance(touch(side > 0 ? B_PROP_L : B_PROP_R), grip)).toBeLessThan(.045);
    }
    at(seat, out, 38, def);
    expect(crownEdge(side)).toBeGreaterThan(rail);
    const driverZ = touch(B_HEAD)[2]!;
    at(seat, haul, 38, def);
    expect(side * body.anchor[0]!).toBeGreaterThan(rail + .45);
    expect(touch(B_HEAD)[2]! - driverZ).toBeGreaterThan(.65);
    expect(touch(B_UPPER_CHEST, 0, 0, 1)[2]! - touch(B_UPPER_CHEST)[2]!).toBeLessThan(-.6);
  }
});

test("the near hand takes the handle and both palms face the clothing they grip", () => {
  const wind = packSeatMove(JACK_WIND, 0, 30), held = packSeatMove(JACK_HELD, 0, 30);
  const haul = packSeatMove(JACK_HAUL, 30, 22), out = packSeatMove(JACKED_OUT, 30, 9);
  const left: number[][] = [];
  for (const side of [1, -1]) {
    const seat = driverOn(side), near = side > 0 ? B_HAND_L : B_HAND_R, far = side > 0 ? B_HAND_R : B_HAND_L;
    for (const tick of [4, 5, 6, 8, 9]) {
      at(seat, wind, tick);
      const handle = [0, 0, 0];
      doorHandle(compact, seat, tick / compact.doors[seat.door!]!.openTicks, handle);
      expect(distance(touch(near), handle)).toBeLessThan(.03);
    }
    for (const tick of [24, 27, 29, 30, 32, 34]) {
      at(seat, tick < 30 ? held : out, tick);
      const chest = touch(B_UPPER_CHEST, side * .10, .06, .08), jacket = touch(B_UPPER_CHEST, side * .05, .06, 0);
      const sleeve = touch(side > 0 ? B_UPPER_ARM_L : B_UPPER_ARM_R, side * .055, -.008, -.016);
      at(seat, tick < 30 ? wind : haul, tick);
      for (const [hand, inside] of [[near, jacket], [far, sleeve]] as const) {
        const p = touch(hand === B_HAND_L ? B_PROP_L : B_PROP_R), back = touch(hand, 0, 1, 0), wrist = touch(hand);
        if (hand === near) expect(distance(p, chest)).toBeLessThan(.04);
        else expect(distance(p, sleeve)).toBeCloseTo(.055, 2);
        const reach = distance(inside, p);
        const facing = p.reduce((sum, v, k) => sum + (v - inside[k]!) * (back[k]! - wrist[k]!), 0) / reach;
        expect(facing).toBeGreaterThan(.75);
        if (side > 0) left.push(p);
        else expect(distance([-p[0]!, p[1]!, p[2]!], left.shift()!)).toBeLessThan(.005);
      }
    }
  }
});

test("the elbows drop at the grab and the fingers follow the forearms through release", () => {
  const haul = packSeatMove(JACK_HAUL, 30, 22);
  for (const side of [1, -1]) {
    const seat = driverOn(side);
    for (let age = 0; age <= 8; age += .5) {
      at(seat, haul, 30 + age);
      for (const [shoulder, elbow, wrist, fingers] of [[B_UPPER_ARM_L, B_LOWER_ARM_L, B_HAND_L, B_FINGERS_L],
        [B_UPPER_ARM_R, B_LOWER_ARM_R, B_HAND_R, B_FINGERS_R]] as const) {
        const e = touch(elbow), w = touch(wrist), k = touch(fingers);
        if (age <= 4) expect(e[1]!).toBeLessThan(touch(shoulder)[1]!);
        const along = w.reduce((sum, v, a) => sum + (v - e[a]!) * (k[a]! - v), 0);
        expect(along / (distance(e, w) * distance(k, w))).toBeGreaterThan(.44);
        const back = touch(wrist, 0, 1, 0), sleeve = touch(elbow, 0, 1, 0);
        const roll = back.reduce((sum, v, a) => sum + (v - w[a]!) * (sleeve[a]! - e[a]!), 0);
        expect(roll).toBeGreaterThan(.40);
      }
    }
  }
});

test("the driver and thief have room for both thighs through the pull", () => {
  const haul = packSeatMove(JACK_HAUL, 0, 22), out = packSeatMove(JACKED_OUT, 0, 9);
  function thighs(): number[][] {
    return [B_UPPER_LEG_L, B_UPPER_LEG_R].flatMap(bone => {
      const at = bone * 3, a = HUMAN.capA, b = HUMAN.capB;
      return [0, .25, .5, .75, 1].map(t => {
        const axis = (i: number) => a[at + i]! + (b[at + i]! - a[at + i]!) * t;
        return touch(bone, axis(0), axis(1), axis(2));
      });
    });
  }
  const width = HUMAN.capR[B_UPPER_LEG_L]! * 2;
  for (const side of [1, -1]) {
    const seat = driverOn(side);
    for (const tick of [1, 2, 3, 4, 5.5, 6, 7]) {
      at(seat, out, tick);
      const driverLegs = thighs();
      at(seat, haul, tick);
      const thiefLegs = thighs();
      const closest = Math.min(...driverLegs.flatMap(a => thiefLegs.map(b => distance(a, b))));
      expect(closest).toBeGreaterThan(width);
    }
  }
});

test("a slow pull catches the handle while the door is still opening", () => {
  const wind = packSeatMove(JACK_WIND, 250, 300);
  const handle = [0, 0, 0], open = compact.doors[driver.door!]!.openTicks;
  for (const age of [open - 1, open, open + 2]) {
    at(driver, wind, 250 + age);
    doorHandle(compact, driver, age / open, handle);
    expect(distance(touch(B_HAND_L), handle)).toBeLessThan(.03);
  }
});

test("each wrist meets the compact and patrol door levers as they swing", () => {
  const sedan = reg.vehicle[reg.index.get("core:patrol_sedan")!]!, wind = packSeatMove(JACK_WIND, 0, 30);
  for (const [def, x, y, z] of [[compact, .8345, .750, -.555], [sedan, .97755, .909, -.034]] as const) {
    for (const side of [1, -1]) {
      const seat = { ...def.seats[side > 0 ? 0 : 1]!, driver: true }, door = def.doors[seat.door!]!;
      expect(door.handle).toEqual([side * x, y, z]);
      const [hx, , hz] = door.hinge!, wrist = side > 0 ? B_HAND_L : B_HAND_R;
      for (const tick of [4, 5, 6, 8, 9]) {
        const angle = door.open! * Math.min(1, tick / door.openTicks), dx = side * x - hx, dz = z - hz;
        const lever = [hx + dx * Math.cos(angle) + dz * Math.sin(angle), y, hz - dx * Math.sin(angle) + dz * Math.cos(angle)];
        at(seat, wind, tick, def);
        expect(distance(touch(wrist), lever)).toBeLessThan(.03);
        const outside = (bone: number) => {
          const p = touch(bone);
          return side * ((p[0]! - lever[0]!) * Math.cos(angle) - (p[2]! - lever[2]!) * Math.sin(angle));
        };
        expect(outside(side > 0 ? B_LOWER_ARM_L : B_LOWER_ARM_R)).toBeGreaterThan(.15);
        expect(outside(side > 0 ? B_UPPER_ARM_L : B_UPPER_ARM_R)).toBeGreaterThan(.20);
        expect(outside(B_HEAD)).toBeGreaterThan(.08);
      }
    }
  }
  const fastback = reg.vehicle[reg.index.get("core:fastback")!]!;
  expect(fastback.doors[0]!.handle).toBeUndefined();
});

test("the head clears the roof and the haul returns exactly to the fitted seat", () => {
  const haul = packSeatMove(JACK_HAUL, 30, 22);
  for (const side of [1,-1]) {
    const seat = driverOn(side);
    for (let tick = 30; tick <= 51; tick += .25) {
      at(seat, haul, tick);
      const drop = seat.anchor[1] - body.anchor[1]!;
      const clearance = headClearance(body.solved, null, seat.room!, drop, seatFit.side, seatFit.ahead);
      if (crownEdge(side) <= compact.spec.halfWidth) expect(clearance).toBeGreaterThan(HEAD_MARGIN - .00001);
      if (tick === 38) expect(clearance).toBeLessThan(0);
    }
    const placed = body.frame.slice(), last = body.pose.rot.slice(), joints = body.solved.pos.slice();
    at(seat, 0, 52);
    expect(body.frame).toEqual(placed);
    expect(body.pose.rot).toEqual(last);
    expect(body.solved.pos).toEqual(joints);
  }
});

test("the driver leads with the hips and ducks clear of the rail on either side", () => {
  const held = packSeatMove(JACK_HELD, 0, 30), out = packSeatMove(JACKED_OUT, 30, 9);
  for (const side of [1, -1]) {
    const seat = driverOn(side), room = seat.room!;
    const clearance = () => headClearance(body.solved, null, room, seat.anchor[1] - body.anchor[1]!, seatFit.side, seatFit.ahead);
    for (const t of [0, 2, 4, 6, 8, 29]) {
      at(seat, held, t);
      expect(clearance()).toBeGreaterThan(HEAD_MARGIN - .00001);
    }
    let lastInside = -1;
    for (let t = 0; t <= 8; t += .25) {
      at(seat, out, 30 + t);
      if (crownEdge(side) <= compact.spec.halfWidth) {
        expect(clearance()).toBeGreaterThan(HEAD_MARGIN - .00001);
        lastInside = t;
      }
      if (t === 4) expect(side * (body.anchor[0]! - touch(B_HEAD)[0]!)).toBeGreaterThan(.20);
    }
    expect(lastInside).toBeGreaterThan(5);
    expect(lastInside).toBeLessThan(8);
    expect(body.anchor[1]).toBeCloseTo(seatMovePlace(compact, seat, out, 38)[1]!, 5);
    expect(clearance()).toBeLessThan(0);
  }
});

test("the thief braces on the pavement while the other foot steps over the sill", () => {
  const haul = packSeatMove(JACK_HAUL, 30, 22);
  for (const side of [1, -1]) {
    const seat = driverOn(side), lead = side > 0 ? B_TOE_L : B_TOE_R, back = side > 0 ? B_TOE_R : B_TOE_L;
    for (const length of [6, 30]) {
      const wind = packSeatMove(JACK_WIND, 0, length, side * .25, -.125);
      for (const t of [0, .10, .20, .32, .48, .66, .82, 1]) {
        at(seat, wind, t * (length - 1));
        expect(Math.min(touch(lead)[1]!, touch(back)[1]!)).toBeGreaterThanOrEqual(0);
      }
    }
    at(seat, haul, 30);
    const planted = touch(back);
    for (let t = 0; t <= 9; t++) {
      at(seat, haul, 30 + t);
      expect(touch(lead)[1]).toBeGreaterThanOrEqual(0);
      const toe = touch(back);
      expect(toe[1]).toBeGreaterThanOrEqual(0);
      expect(toe[1]).toBeLessThan(.025);
      expect(distance(toe, planted)).toBeLessThan(.02);
    }
    at(seat, haul, 34);
    expect(touch(lead)[1]).toBeGreaterThan(.075);
    at(seat, haul, 42);
    expect(touch(lead)[1]).toBeGreaterThan(.35);
  }
});

test("a thigh and shin stretched by the survivor's look bend to clear the pavement", () => {
  const mount = createOccupantSeat(), st = new AnimState(), drawn = new Solved(HUMAN_BONES);
  const pose = new Pose(HUMAN_BONES), rotation = new Float64Array(4), origin = new Float64Array(3);
  const scale = new Float32Array(HUMAN_BONES * 3).fill(1);
  for (const bone of [B_UPPER_LEG_L, B_UPPER_LEG_R, B_LOWER_LEG_L, B_LOWER_LEG_R, B_FOOT_L, B_FOOT_R]) scale[bone * 3 + 1] = 1.12;
  occupantSeat(compact, driver, levelCar, 0, mount);
  st.react = packSeatMove(JACK_HAUL, 0, 22);
  for (const tick of [0, 3, 6, 9]) {
    seatBody(anim, st, tick, mount, HUMAN.rest, scale, pose, drawn, rotation, origin);
    for (const toe of [B_TOE_L, B_TOE_R]) expect(origin[1]! + drawn.pos[toe * 3 + 1]!).toBeGreaterThanOrEqual(0);
  }
});

test("the drawn pull and the shot use the same solved joints and origin", () => {
  const mount = createOccupantSeat(), st = new AnimState(), drawn = new Solved(HUMAN_BONES);
  const pose = new Pose(HUMAN_BONES), rotation = new Float64Array(4), origin = new Float64Array(3);
  occupantSeat(compact, driver, carrier, 1.2, mount);
  for (const [word, tick] of [[packSeatMove(JACK_WIND, 4, 30), 19.5], [packSeatMove(JACK_HAUL, 34, 22), 46.25]]) {
    st.react = word!;
    body.vehicle(anim, st, tick!, mount, HUMAN.rest);
    seatBody(anim, st, tick!, mount, HUMAN.rest, null, pose, drawn, rotation, origin);
    expect(drawn.pos).toEqual(body.solved.pos);
    expect(origin).toEqual(body.frame.slice(0, 3));
  }
});

test("a low swinging door takes the pull and its closed handle comes from content", () => {
  const door = { ...compact.doors[0]!, handle: [.88,.89,.08] as const };
  const def = { ...compact, doors: [door, compact.doors[1]!] };
  expect(jackStyle(def, driver)).toBe(true);
  expect(jackStyle(def, compact.seats[1]!)).toBe(false);
  expect(jackStyle(def, { ...driver, anchor: [0,1,0] })).toBe(false);
  expect(jackStyle(def, { ...driver, door: undefined })).toBe(false);
  const at = [0,0,0];
  doorHandle(def, driver, 0, at);
  expect(distance(at, [...door.handle])).toBeLessThan(.00001);
  expect(() => validateVehicleDefinition({ ...def, doors: [{ ...door, handle: [Infinity,0,0] }] })).toThrow("invalid vehicle door");
});
