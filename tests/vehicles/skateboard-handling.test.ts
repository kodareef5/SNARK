import { expect, test } from "bun:test";
import { skatePiece } from "../../content/skate-park.ts";
import { curbReturnKind, returnMiddle } from "../../content/curbs.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { BOARD } from "../../content/vehicles/skateboard.ts";
import { hitKind } from "../../shared/world/bends.ts";
import { Body, BTN_CROUCH, BTN_JUMP, BTN_MOD, BTN_PRONE, BTN_RELOAD, BTN_SPRINT } from "../../shared/sim/character.ts";
import { BAIL, FLIP, GRAB, GRIND, LANDING_TICKS, MANUAL, OLLIE, PUSH, ROLL, SLIDE, SkateState, packSkateWord, readSkate, readSkateMotion, sameSkate, skateWordMotion, writeSkate, type SkateMotionState } from "../../shared/sim/skate-state.ts";
import { GRADE_CLEAN, GRADE_SLOPPY, T_HEELFLIP, T_KICKFLIP, T_MELON, T_MANUAL, T_REVERT, entryTrick } from "../../shared/sim/skate-tricks.ts";
import { PUSH_TICKS, PUSH_TOUCH, pushToeOff } from "../../shared/sim/skate-stroke.ts";
import { stepVehicleBody, vehicleStep } from "../../shared/sim/vehicle-body.ts";
import { flatWorld, type TestWorld } from "../fixtures/world.ts";

const step = (w: TestWorld, b: Body, x: number, z: number, keys: number) => stepVehicleBody(w, b, x, z, keys, BOARD);
const rolling = (speed: number) => Object.assign(new Body(), { x: 34, z: 20, grounded: true, vz: speed });
/** Holds the pop for `hold` ticks, then lets go. */
function pop(w: TestWorld, b: Body, hold = 1, keys = 0) {
  for (let i = 0; i < hold; i++) step(w, b, 0, 0, BTN_JUMP | keys);
  step(w, b, 0, 0, keys);
}
function land(w: TestWorld, b: Body, keys = 0) {
  for (let i = 0; i < 60 && !b.grounded; i++) step(w, b, 0, 0, keys);
}
const lineOf = (b: Body) => Array.from(b.skate!.line.subarray(0, b.skate!.count), entryTrick);

test("a descending rider catches either direction and grinds across the kerb seam", () => {
  const w = flatWorld();
  const kind = w.kind(hitKind(false, 2, 8));
  for (const x of [32, 40]) w.structs.add(kind, x, .075, 40, 0, 0, 16000);
  for (const dir of [-1, 1]) {
    const b = new Body();
    Object.assign(b, { vehicle: true, grounded: false, vy: -1, x: 36 - dir*2, y: .25, z: 38.77, vx: dir*6, vehicleYaw: dir*Math.PI/2 });
    for (let t = 0; t < 20; t++) {
      step(w, b, 0, 0, BTN_SPRINT);
      expect(b.skate!.move).toBe(GRIND);
      expect(b.z).toBeCloseTo(39, 3);
    }
    expect((b.x - 36)*dir).toBeGreaterThan(0);
    expect(b.skate!.chain).toBe(1);
    const edgeScore = b.skate!.points;
    for (let t = 0; t < 90; t++) step(w, b, 0, 0, BTN_SPRINT);
    expect(b.skate!.move).not.toBe(GRIND);
    expect((b.x-36)*dir).toBeGreaterThan(8);
    expect(b.skate!.bank).toBeGreaterThan(edgeScore);
  }
});

test("holding the pop longer jumps higher, and a tap still pops", () => {
  const heights = [1, 6, 12].map((hold) => {
    const w = flatWorld(), b = rolling(5);
    step(w, b, 0, 0, 0);
    const floor = b.y;
    let top = 0;
    for (let i = 0; i < hold; i++) step(w, b, 0, 0, BTN_JUMP);
    expect(b.grounded).toBe(true);
    step(w, b, 0, 0, 0);
    expect(b.skate!.move).toBe(OLLIE);
    for (let i = 0; i < 60 && !b.grounded; i++) { step(w, b, 0, 0, 0); top = Math.max(top, b.y - floor); }
    expect(b.skate!.move).toBe(ROLL);
    return top;
  });
  expect(heights[0]).toBeGreaterThan(.45); expect(heights[0]).toBeLessThan(.6);
  expect(heights[1]).toBeGreaterThan(heights[0]! + .15);
  expect(heights[2]).toBeGreaterThan(1); expect(heights[2]).toBeLessThan(1.2);
});

test("a kickflip lands, banks once rolling, and a plain ollie scores nothing", () => {
  const w = flatWorld(), b = rolling(5);
  pop(w, b, 4);
  land(w, b);
  for (let i = 0; i < 30; i++) step(w, b, 0, 0, 0);
  expect(b.skate!.bank).toBe(0);
  pop(w, b, 4);
  step(w, b, 0, 0, BTN_RELOAD);
  expect(b.skate!.move).toBe(FLIP);
  expect(b.skate!.trick).toBe(T_KICKFLIP);
  land(w, b);
  expect(lineOf(b)).toEqual([T_KICKFLIP]);
  for (let i = 0; i < 30; i++) step(w, b, 0, 0, 0);
  expect(b.skate!.bank).toBe(100);
  expect(b.skate!.count).toBe(0);
});

test("a rider can pop off a grind, flip, catch the kerb again and bank the linked line", () => {
  const w = flatWorld(), b = new Body(), kind = w.kind(hitKind(false, 2, 8));
  for (const x of [32, 40, 48, 56]) w.structs.add(kind, x, .075, 40, 0, 0, 16000);
  Object.assign(b, { x: 32, y: .25, z: 38.8, grounded: false, vy: -1, vx: 6.5, vehicleYaw: Math.PI/2 });
  step(w, b, 0, 0, BTN_SPRINT);
  expect(b.skate!.move).toBe(GRIND);
  pop(w, b, 3, BTN_SPRINT);
  step(w, b, 0, 0, BTN_RELOAD | BTN_SPRINT);
  expect(b.skate!.move).toBe(FLIP);
  let caught = false;
  for (let i = 0; i < 40 && !caught; i++) { step(w, b, 0, 0, BTN_SPRINT); caught = b.skate!.move === GRIND; }
  expect(caught).toBe(true);
  expect(b.skate!.chain).toBe(2);
  for (let i = 0; i < 40; i++) step(w, b, 0, 0, 0);
  expect(b.skate!.bank).toBeGreaterThan(400);
});

test("the grind follows the curved corner through its lowered pedestrian crossing", () => {
  const w = flatWorld(), b = new Body(), [mx, my, mz] = returnMiddle(6);
  w.structs.add(w.kind(curbReturnKind(6)), 40+mx, my, 40+mz, 0, 0, 16000);
  Object.assign(b, { x: 45.8, y: .25, z: 39.96, grounded: false, vy: -1, vx: -5, vehicleYaw: -Math.PI/2 });
  let low = 1;
  for (let i = 0; i < 50; i++) {
    step(w, b, 0, 0, BTN_SPRINT);
    expect(b.skate!.move).toBe(GRIND);
    low = Math.min(low, b.y);
  }
  expect(low).toBeLessThan(.06);
  expect(b.vz).toBeGreaterThan(3);
  expect(b.skate!.chain).toBe(1);
});

test("a rider can pivot away from a wall from a dead stop", () => {
  const w = flatWorld(), b = new Body();
  w.structs.add(w.kind("core:wall"), 40, 1.5, 40, 0, 0, 1000);
  Object.assign(b, { x: 40, z: 39.45, y: .002, grounded: true });
  for (let tick = 0; tick < 150; tick++) step(w, b, 127, 127, 0);
  expect(Math.hypot(b.x - 40, b.z - 39.45)).toBeGreaterThan(2);
  expect(Math.hypot(b.vx, b.vz)).toBeGreaterThan(3);
});

test("flat ollies score nothing and a repeated flip pays less each time without raising the multiplier", () => {
  const w = flatWorld(), b = rolling(5);
  for (let i = 0; i < 6; i++) { pop(w, b, 2); land(w, b); }
  expect(b.skate!.points).toBe(0);
  expect(b.skate!.chain).toBe(0);
  for (let i = 0; i < 5; i++) { pop(w, b, 4); step(w, b, 0, 0, BTN_RELOAD); land(w, b); }
  expect(b.skate!.points).toBe(100 + 75 + 50 + 25 + 10);
  expect(b.skate!.chain).toBe(1);
});

test("a kerb needs an aerial catch and pays by distance while balanced", () => {
  const w = flatWorld(), kind = w.kind(hitKind(false, 2, 8));
  for (let x = 28; x <= 84; x += 8) w.structs.add(kind, x, .075, 40, 0, 0, 16000);
  function rider(speed: number, ground: boolean) {
    return Object.assign(new Body(), { x: 30, z: 38.72, y: ground ? .002 : .25,
      grounded: ground, vx: speed, vy: ground ? 0 : -1, vehicleYaw: Math.PI / 2 });
  }
  const ground = rider(5, true);
  for (let i = 0; i < 30; i++) {
    step(w, ground, 0, 0, BTN_SPRINT);
    expect(ground.skate!.move).not.toBe(GRIND);
  }
  function ride(speed: number, correct: boolean) {
    const b = rider(speed, false);
    for (let i = 0; i < 112; i++) {
      const balance = b.skate?.balance ?? 0;
      const steer = correct && Math.abs(balance) > 25 ? -Math.sign(balance) * 127 : 0;
      step(w, b, steer, 0, BTN_SPRINT);
      if (b.skate!.move === BAIL) break;
    }
    return b;
  }
  const slow = ride(4, true), fast = ride(7, true), fall = ride(7, false);
  expect(slow.skate!.move).toBe(GRIND);
  expect(fast.skate!.move).toBe(GRIND);
  expect(fast.skate!.points - slow.skate!.points).toBeGreaterThan(45);
  expect(fall.skate!.move).toBe(BAIL);
  expect(fall.skate!.points).toBe(0);
});

test("a tapped turn in the air lands a 180 switch with its speed, and a revert and manual link it", () => {
  const w = flatWorld(), b = rolling(5);
  pop(w, b, 6);
  for (let i = 0; i < 4; i++) step(w, b, -127, 0, 0);
  land(w, b);
  expect(b.skate!.switched).toBe(true);
  expect(b.vz).toBeGreaterThan(4);
  expect(Math.cos(b.vehicleYaw)).toBeLessThan(-.99);
  expect(b.skate!.chain).toBe(1);
  step(w, b, 0, 0, BTN_MOD);
  for (let i = 0; i < 8; i++) step(w, b, 0, 0, 0);
  expect(b.skate!.switched).toBe(false);
  expect(Math.cos(b.vehicleYaw)).toBeGreaterThan(.99);
  expect(b.skate!.chain).toBe(2);
  expect(lineOf(b)).toContain(T_REVERT);
  for (let i = 0; i < 6; i++) step(w, b, 0, 0, BTN_PRONE);
  expect(b.skate!.move).toBe(MANUAL);
  for (let i = 0; i < 8; i++) step(w, b, 0, 0, BTN_PRONE);
  expect(lineOf(b)).toContain(T_MANUAL);
  expect(b.skate!.chain).toBe(3);
  expect(b.vz).toBeGreaterThan(3);
});

test("a held grab and a late flip cost points and speed on landing", () => {
  const w = flatWorld();
  function jump(grab: boolean, release: boolean) {
    const b = rolling(4);
    pop(w, b, 4);
    for (let i = 0; i < 30 && !b.grounded; i++) {
      const late = b.vy < 0 && b.y < .27;
      const keys = grab ? (release && i >= 10 ? 0 : BTN_CROUCH) : late ? BTN_RELOAD : 0;
      step(w, b, 0, 0, keys);
    }
    return { hurt: vehicleStep.skateHurt, points: b.skate!.points, grade: b.skate!.grade, speed: b.vz };
  }
  const clean = jump(true, true);
  expect(clean).toMatchObject({ hurt: 0, points: 150, grade: GRADE_CLEAN });
  const held = jump(true, false), late = jump(false, false);
  expect(held).toMatchObject({ hurt: 0, grade: GRADE_SLOPPY });
  expect(held.points).toBeGreaterThan(0);
  expect(held.points).toBeLessThan(clean.points);
  expect(late).toMatchObject({ hurt: 0, points: 50, grade: GRADE_SLOPPY });
  for (const rough of [held, late]) expect(rough.speed / clean.speed).toBeCloseTo(.7, 2);
});

test("a gap narrower than the rider blocks a mounted board", () => {
  const w = flatWorld(), wall = w.kind("core:wall"), half = w.structs.halfXOf(wall);
  for (const sign of [-1, 1]) w.structs.add(wall, 32 + sign * (half + .31), 1.5, 40, 0, 0, 1000);
  const b = Object.assign(new Body(), { x: 32, z: 38, grounded: true });
  for (let i = 0; i < 60; i++) step(w, b, 0, 127, 0);
  expect(b.z).toBeGreaterThan(39);
  expect(b.z).toBeLessThan(40);
});

test("braking holds the stop and pressing back again steps away from the wall", () => {
  const w = flatWorld(), b = Object.assign(new Body(), { x: 40, z: 36, vz: 4, grounded: true });
  w.structs.add(w.kind("core:wall"), 40, 1.5, 40, 0, 0, 1000);
  for (let i = 0; i < 45; i++) step(w, b, 0, -127, 0);
  expect(b.vz).toBe(0);
  const stopped = b.z;
  step(w, b, 0, 0, 0);
  for (let i = 0; i < 45; i++) step(w, b, 0, -127, 0);
  expect(b.z).toBeLessThan(stopped - 1);
  expect(b.vz).toBeGreaterThanOrEqual(-1.2);
  for (let t = 0; t <= PUSH_TOUCH; t++) step(w, b, 0, 127, 0);
  expect(b.vz).toBe(0);
  step(w, b, 0, 127, 0);
  expect(b.vz).toBeGreaterThan(0);
});


test("one flip press pops and flips, and holding the button earns only one trick", () => {
  const w = flatWorld(), b = rolling(4);
  step(w, b, 127, 0, BTN_RELOAD);
  expect(b.grounded).toBe(false);
  expect(b.skate).toMatchObject({ move: FLIP, trick: T_HEELFLIP });
  for (let i = 0; i < 30; i++) step(w, b, 0, 0, BTN_RELOAD);
  expect(b.grounded).toBe(true);
  expect(b.skate).toMatchObject({ count: 1, points: 100 });
});

test("the trick chosen while crouched survives a snapshot until release", () => {
  const w = flatWorld(), b = rolling(4), writer = new BitWriter(128);
  step(w, b, 127, 0, BTN_JUMP | BTN_RELOAD);
  for (let i = 0; i < 8; i++) step(w, b, 0, 0, BTN_JUMP);
  expect(b.grounded).toBe(true);
  writeSkate(writer, b.skate!);
  const copy = new SkateState();
  expect(sameSkate(copy, b.skate)).toBe(false);
  readSkate(new BitReader(writer.bytes()), copy);
  expect(sameSkate(copy, b.skate)).toBe(true);
  b.skate = copy;
  step(w, b, 0, 0, 0);
  expect(b.skate).toMatchObject({ move: FLIP, trick: T_HEELFLIP, queued: 0 });
});

test("a grab waits four ticks before a pop and expires on the fifth", () => {
  const w = flatWorld();
  for (const delay of [4, 5]) {
    const b = rolling(4);
    step(w, b, 0, 0, BTN_CROUCH);
    for (let i = 1; i < delay; i++) step(w, b, 0, 0, BTN_JUMP);
    step(w, b, 0, 0, 0);
    expect(b.skate!.move).toBe(delay === 4 ? GRAB : OLLIE);
    if (delay === 4) expect(b.skate!.trick).toBe(T_MELON);
  }
});

test("holding forward drives only while the shoe is planted, across strokes", () => {
  const w = flatWorld(), b = rolling(0);
  let plants = 0, last = -1;
  for (let i = 0; i < 3 * PUSH_TICKS; i++) {
    const speed = b.vz;
    step(w, b, 0, 127, 0);
    const t = b.skate!.ticks;
    expect(b.skate!.move).toBe(PUSH);
    if (t === PUSH_TOUCH) plants++;
    if (t <= PUSH_TOUCH || t - 1 >= pushToeOff(speed)) expect(b.vz).toBeLessThanOrEqual(speed);
    else if (t === PUSH_TOUCH + 1) expect(b.vz).toBeGreaterThan(speed);
    expect(t).toBe((last + 1) % PUSH_TICKS);
    last = t;
  }
  expect(plants).toBe(3);
  expect(b.vz).toBeGreaterThan(5);
});

test("a tap finishes one stroke at the chosen pressure through reconciliation", () => {
  const w = flatWorld();
  function tap(pressure: number) {
    const b = rolling(0);
    step(w, b, 0, pressure, 0);
    const writer = new BitWriter(128);
    writeSkate(writer, b.skate!);
    const copy = new SkateState();
    readSkate(new BitReader(writer.bytes()), copy);
    expect(sameSkate(b.skate, copy)).toBe(true);
    b.skate = copy;
    for (let t = 1; t < PUSH_TICKS; t++) {
      step(w, b, 0, 0, 0);
      expect(b.skate!.move).toBe(PUSH);
    }
    step(w, b, 0, 0, 0);
    expect(b.skate!.move).toBe(ROLL);
    return b.vz;
  }
  const full = tap(127), light = tap(64);
  expect(full).toBeGreaterThan(2);
  expect(light).toBeGreaterThan(.9);
  expect(light).toBeLessThan(full * .55);
});

test("charging an ollie takes the pushing foot off the pavement", () => {
  const w = flatWorld(), b = rolling(3);
  for (let i = 0; i <= PUSH_TOUCH; i++) step(w, b, 0, 127, 0);
  const speed = b.vz;
  for (let i = 0; i < 4; i++) step(w, b, 0, 127, BTN_JUMP);
  expect(b.skate).toMatchObject({ move: ROLL, charge: 4 });
  expect(b.vz).toBeLessThan(speed);
  step(w, b, 0, 127, 0);
  expect(b.skate!.move).toBe(OLLIE);
});

test("flight and impact follow the board through a trick and a snapshot", () => {
  const w = flatWorld(), b = rolling(5), view: SkateMotionState = {};
  pop(w,b,9);
  let previous = -1, phases = 0;
  while (!b.grounded && phases < 40) {
    const s = b.skate!;
    readSkateMotion(view,skateWordMotion(packSkateWord(s)));
    expect(view.skateAir!).toBeGreaterThanOrEqual(previous);
    expect(view.skatePop!).toBeGreaterThan(5);
    previous = view.skateAir!;
    if (phases === 6) {
      const writer = new BitWriter(256);
      writeSkate(writer,s);
      readSkate(new BitReader(writer.bytes()),b.skate = new SkateState());
      expect(b.skate.motion).toBe(s.motion);
    }
    step(w,b,0,0,phases === 3 ? BTN_RELOAD : 0);
    phases++;
  }
  expect(previous).toBeGreaterThan(.9);
  expect(phases).toBeGreaterThan(15);
  for (let age = 0; age <= LANDING_TICKS; age++) {
    readSkateMotion(view,skateWordMotion(packSkateWord(b.skate!)));
    expect(view.skateAir).toBeUndefined();
    expect(view.skateLanding).toBeCloseTo(1-age/LANDING_TICKS,5);
    if (!age) expect(view.skateImpact!).toBeGreaterThan(5);
    step(w,b,0,0,0);
  }
});

test("a manual tips around its loaded wheels in either stance", () => {
  const w = flatWorld();
  for (const switched of [false,true]) {
    const b = rolling(5);
    b.vehicleYaw = switched ? Math.PI : 0;
    b.skate = Object.assign(new SkateState(),{ switched });
    for (let tick = 0; tick < 12; tick++) step(w,b,0,0,BTN_PRONE);
    expect(b.skate.move).toBe(MANUAL);
    const angle = b.vehiclePitch*(switched ? -1 : 1);
    expect(angle).toBeGreaterThan(.2);
    const loaded = b.vehicleRideOffset - Math.sin(angle)*BOARD.spec.wheelbase/2;
    expect(Math.abs(loaded)).toBeLessThan(.002);
    expect(b.vehicleRideOffset + Math.sin(angle)*BOARD.spec.wheelbase/2).toBeGreaterThan(.075);
  }
});

test("a noseslide carries the nose over the rail in either stance", () => {
  const w = flatWorld();
  w.structs.add(w.kind(skatePiece("rail")),40,.225,40,0,0,1000);
  for (const switched of [false,true]) {
    const b = Object.assign(new Body(),{ x:39.4, y:.48, z:39.82, vx:5, vy:-1, vz:3,
      vehicleYaw:Math.atan2(5,3)+(switched ? Math.PI : 0), skate:Object.assign(new SkateState(),{ switched }) });
    for (let i=0;i<4;i++) step(w,b,0,127,BTN_SPRINT);
    expect(b.skate.move).toBe(SLIDE);
    const nose = switched ? -.27 : .27, z = b.z+Math.cos(b.vehicleYaw)*nose;
    expect(Math.abs(z-40)).toBeLessThan(.003);
    const y = b.y+b.vehicleRideOffset+.077+Math.sin(b.vehiclePitch)*nose;
    expect(Math.abs(y-.45)).toBeLessThan(.006);
  }
});
