// The flight suit's boost, coast and charged punch (planning/workstreams/suit-flight.md), stepped on a flat world by the
// game's own step: the laws, the presses that must not boost, and a tuned number reaching the step.
import { expect, test } from "bun:test";
import { TICK_DT } from "../../shared/coords.ts";
import {
  BTN_CROUCH, BTN_JUMP, BTN_MELEE, BTN_PRIMARY, BTN_SPRINT, Body, JET_BOOST, JET_CAPACITY, JET_COAST_ON, JET_FIST, JET_FULL_SUIT, JET_HOVER, JET_UP,
  STANCE_STAND, stepBody, stillJet, type MoveParams,
} from "../../shared/sim/character.ts";
import { ACT_COOL, ACT_EQUIP, ACT_NONE, suitButtons } from "../../shared/sim/weapon.ts";
import { SUIT_STEP_DEFAULT as SUIT, suitStep, suitTuning } from "../../shared/sim/suit-params.ts";
import { flatWorld } from "../fixtures/world.ts";

const w = flatWorld(4), p = w.reg.move[w.kind("core:survivor")]!;
const TURN = 65536;
/** Radians to the step's 65536ths of a turn. */
const units = (rad: number): number => Math.round((rad / (2 * Math.PI)) * TURN);

function aloft(y = 60): Body {
  const b = new Body();
  b.x = b.z = 128;
  b.y = y;
  b.jetGear = JET_FULL_SUIT;
  return b;
}
const step = (b: Body, buttons: number, o: { yaw?: number; pitch?: number; mz?: number; mx?: number; p?: MoveParams } = {}): void =>
  stepBody(w, b, o.mx ?? 0, o.mz ?? 0, o.yaw ?? 0, o.pitch ?? 0, buttons, o.p ?? p, TICK_DT);
const level = (b: Body): number => Math.hypot(b.vx, b.vz);
const speed = (b: Body): number => Math.hypot(b.vx, b.vy, b.vz);

/** Climbs a moment, levels off with Shift, then lets Space go: the boost the suit gives from a hover. */
function boosting(b: Body, ticks: number, o: { yaw?: number; pitch?: number; p?: MoveParams } = {}): void {
  for (let t = 0; t < 10; t++) step(b, BTN_JUMP, o);
  for (let t = 0; t < 5; t++) step(b, BTN_JUMP | BTN_SPRINT, o);
  for (let t = 0; t < ticks; t++) step(b, BTN_SPRINT, o);
}

test("a boost reaches its speed along the aim and empties the reserve in its seconds", () => {
  const b = aloft();
  boosting(b, 30);
  expect(b.jetThrust).toBe(JET_BOOST);
  expect(b.vz).toBeCloseTo(SUIT.boostSpeed, 3);
  expect(Math.abs(b.vx) + Math.abs(b.vy)).toBeLessThan(1e-3);
  const spent = b.jetSpent;
  for (let t = 0; t < 30; t++) step(b, BTN_SPRINT);
  expect(b.jetSpent - spent).toBe(30 * SUIT.boostCost);
  expect(SUIT.boostCost * SUIT.raw.boostSeconds * 30).toBeCloseTo(JET_CAPACITY, -2);
});

test("a straight boost holds its line, and a quarter turn of the look bends the path at speed", () => {
  const b = aloft();
  boosting(b, 90);
  expect(Math.abs(b.x - 128)).toBeLessThan(1e-3);
  const v = level(b);
  // Turned a quarter, the path swings round over a few tenths of a second and keeps its speed.
  const turned: number[] = [];
  for (let t = 0; t < 30; t++) {
    step(b, BTN_SPRINT, { yaw: TURN / 4 });
    turned.push(Math.atan2(b.vx, b.vz));
  }
  expect(turned[2]!).toBeLessThan(Math.PI / 4);
  expect(turned[11]!).toBeGreaterThan(Math.PI / 4);
  expect(turned[29]!).toBeGreaterThan(0.9 * Math.PI / 2);
  expect(level(b)).toBeCloseTo(v, 1);
});

test("a boost climbs slower and dives faster, and climbs no cheaper than Space does", () => {
  const up = aloft(), down = aloft(120);
  boosting(up, 90, { pitch: units(0.85) });
  boosting(down, 90, { pitch: units(-0.85) });
  expect(speed(up)).toBeLessThan(SUIT.boostSpeed * 0.6);
  expect(speed(down)).toBeGreaterThan(SUIT.boostSpeed * 1.15);
  // Height bought per unit of reserve.
  expect(up.vy / SUIT.boostCost).toBeLessThanOrEqual(SUIT.climbSpeed / SUIT.hoverCost * 1.01);
});

test("Shift carried into the air never boosts: a sprint jump, a run off a height, a seat, a glider's dive", () => {
  // A sprint and its jump, Shift held throughout.
  let b = aloft(0);
  b.y = 0;
  for (let t = 0; t < 30; t++) step(b, BTN_SPRINT, { mz: 127 });
  for (let t = 0; t < 30; t++) step(b, BTN_SPRINT | (t < 3 ? BTN_JUMP : 0), { mz: 127 });
  expect(b.jetThrust).not.toBe(JET_BOOST);
  // Running on, lifted clear of the ground: still the same Shift.
  b = aloft(0);
  b.y = 0;
  for (let t = 0; t < 10; t++) step(b, BTN_SPRINT, { mz: 127 });
  b.y = 30;
  b.grounded = false;
  for (let t = 0; t < 20; t++) step(b, BTN_SPRINT, { mz: 127 });
  expect(b.jetThrust).toBe(0);
  // Let off a seat with it held.
  b = aloft();
  stillJet(b);
  for (let t = 0; t < 20; t++) step(b, BTN_SPRINT);
  expect(b.jetThrust).toBe(0);
  // Folded out of a glider's dive, Shift still held.
  b = aloft();
  b.glideGear = 1;
  step(b, BTN_CROUCH);
  for (let t = 0; t < 20; t++) step(b, BTN_SPRINT, { mz: 127 });
  expect(b.glide).toBe(1);
  step(b, BTN_SPRINT | BTN_CROUCH, { mz: 127 });
  for (let t = 0; t < 20; t++) step(b, BTN_SPRINT, { mz: 127 });
  expect([b.glide, b.jetThrust]).toEqual([0, 0]);
  // Pressed again in the air, it boosts.
  step(b, 0);
  for (let t = 0; t < 5; t++) step(b, BTN_SPRINT);
  expect(b.jetThrust).toBe(JET_BOOST);
});

test("feathering Space in a boost never bursts upward", () => {
  const b = aloft();
  boosting(b, 20);
  for (let t = 0; t < 40; t++) {
    step(b, BTN_SPRINT | (t % 4 < 2 ? BTN_JUMP : 0));
    expect(b.jetThrust).not.toBe(JET_UP);
  }
  // With Shift up, two presses still burst.
  for (let t = 0; t < 40; t++) step(b, 0);
  let burst = false;
  for (const keys of [BTN_JUMP, 0, BTN_JUMP]) {
    step(b, keys);
    burst ||= b.jetThrust === JET_UP;
  }
  expect(burst).toBe(true);
});

test("a stray crouch in the air does not cut the thrust", () => {
  const b = aloft();
  for (let t = 0; t < 10; t++) step(b, BTN_JUMP);
  for (let t = 0; t < 10; t++) step(b, BTN_JUMP | BTN_CROUCH);
  expect([b.stance, b.jetThrust !== 0]).toEqual([STANCE_STAND, true]);
});

test("let go at boost speed it coasts on its line, 18 m in the first second for under 6 m of height", () => {
  const b = aloft();
  boosting(b, 60);
  const x = b.x, y = b.y, z = b.z;
  for (let t = 0; t < 30; t++) step(b, 0);
  expect(b.jetThrust).toBe(0);
  expect(b.z - z).toBeGreaterThan(17);
  expect(b.z - z).toBeLessThan(21);
  expect(y - b.y).toBeLessThan(6);
  expect(y - b.y).toBeGreaterThan(2);
  expect(Math.abs(b.x - x)).toBeLessThan(1e-3);
});

test("looking round does not turn a coast; A and D bend its way", () => {
  const free = aloft(), steered = aloft();
  for (const b of [free, steered]) boosting(b, 60);
  const z0 = free.z;
  for (let t = 0; t < 30; t++) {
    step(free, 0, { yaw: TURN / 4 });
    step(steered, 0, { mx: 127 });
  }
  expect(Math.abs(free.x - 128)).toBeLessThan(1e-3);
  expect(free.z - z0).toBeGreaterThan(17);
  // D bends it right of its way: toward -x for a body flying +z.
  expect(steered.x - 128).toBeLessThan(-3);
});

test("a coast settles into a steady glide and keeps flying until it lands", () => {
  const b = aloft(150);
  boosting(b, 60);
  for (let t = 0; t < 90; t++) step(b, 0);
  const z = b.z, y = b.y;
  for (let t = 0; t < 60; t++) step(b, 0);
  expect(b.jetCoast).toBe(JET_COAST_ON);
  expect(speed(b)).toBeGreaterThan(15);
  // Better than two and a half metres on for each one down, two seconds after its first three.
  expect((b.z - z) / (y - b.y)).toBeGreaterThan(2.5);
  for (let t = 0; t < 900 && !b.grounded; t++) step(b, 0);
  expect([b.grounded, b.jetCoast]).toEqual([true, 0]);
});

test("S pulls a fast coast up over a ledge, and a slow pull stalls", () => {
  const climb = (from: Body): number => {
    const y = from.y;
    let top = y;
    for (let t = 0; t < 24; t++) {
      step(from, 0, { mz: -127 });
      top = Math.max(top, from.y);
    }
    return top - y;
  };
  const fast = aloft();
  boosting(fast, 60);
  expect(climb(fast)).toBeGreaterThan(2);
  // At the coast's lowest speed a pull only slows its fall.
  const slow = aloft();
  boosting(slow, 60);
  for (let t = 0; t < 30; t++) step(slow, 0);
  slow.vx = 0;
  slow.vz = 12.5;
  slow.vy = -4;
  expect(climb(slow)).toBe(0);
});

test("W dives a coast for speed, which carries it further after", () => {
  const level = aloft(150), dived = aloft(150);
  for (const b of [level, dived]) boosting(b, 60);
  for (let t = 0; t < 30; t++) {
    step(level, 0);
    step(dived, 0, { mz: 127 });
  }
  expect(speed(dived)).toBeGreaterThan(speed(level) + 4);
  expect(level.y - dived.y).toBeGreaterThan(5);
});

test("an empty reserve in a boost drops to a coast, not a stop", () => {
  const b = aloft();
  boosting(b, 30);
  b.jetSpent = JET_CAPACITY - SUIT.boostCost;
  step(b, BTN_SPRINT);
  step(b, BTN_SPRINT);
  expect(b.jetThrust).toBe(0);
  expect(level(b)).toBeGreaterThan(SUIT.boostSpeed * 0.95);
});

test("a jump at any speed stat is the same in the suit as out of it", () => {
  for (const speedQ of [1000, 1600]) {
    const flown: number[] = [];
    for (const gear of [JET_FULL_SUIT, 0]) {
      const b = aloft(0);
      b.y = 0;
      b.jetGear = gear;
      b.speedQ = speedQ;
      for (let t = 0; t < 30; t++) step(b, BTN_SPRINT, { mz: 127 });
      // Jump with the greaves' stride, or without the suit at its own sprint.
      for (let t = 0; t < 20; t++) step(b, BTN_SPRINT | (t === 0 ? BTN_JUMP : 0), { mz: 127 });
      flown.push(b.z, b.y);
    }
    // In the greaves the run is longer: the suit's jump is compared with a plain one by its shape, not its reach.
    expect(flown[1]).toBeCloseTo(flown[3]!, 3);
  }
});

test("climbing keeps the speed a boost left, and hovering stops it", () => {
  const lift = aloft(), hover = aloft();
  for (const b of [lift, hover]) boosting(b, 60);
  for (let t = 0; t < 30; t++) {
    step(lift, BTN_JUMP);
    step(hover, BTN_JUMP | BTN_SPRINT);
  }
  expect(level(lift)).toBeGreaterThan(SUIT.boostSpeed * 0.6);
  expect(hover.jetThrust).toBe(JET_HOVER);
  expect(level(hover)).toBeLessThan(SUIT.boostSpeed * 0.2);
});

test("a tap lunges at the tap speed, a full wind at the punch speed, and out of a boost keeps its speed", () => {
  const lunge = (held: number, from?: (b: Body) => void): number => {
    const b = aloft();
    if (from) from(b);
    else for (let t = 0; t < 10; t++) step(b, BTN_JUMP);
    for (let t = 0; t < held; t++) step(b, BTN_JUMP | BTN_MELEE);
    step(b, BTN_JUMP);
    expect(b.jetThrust).toBe(JET_FIST);
    return speed(b);
  };
  expect(lunge(1)).toBeCloseTo(SUIT.punchTapSpeed, 1);
  expect(lunge(SUIT.chargeTicks + 5)).toBeCloseTo(SUIT.punchSpeed, 1);
  const fast = lunge(1, (b) => boosting(b, 60));
  expect(fast).toBeGreaterThan(SUIT.boostSpeed - 0.5);
});

test("a punch winds only with empty hands, and its charge is let down by taking something in hand", () => {
  const b = aloft();
  b.held = 7;
  for (let t = 0; t < 5; t++) step(b, BTN_JUMP | BTN_MELEE);
  expect(b.jetCharge).toBe(0);
  b.held = 0;
  step(b, BTN_JUMP);
  for (let t = 0; t < 5; t++) step(b, BTN_JUMP | BTN_MELEE);
  expect(b.jetCharge).toBeGreaterThan(0);
  b.held = 7;
  step(b, BTN_JUMP | BTN_MELEE);
  step(b, BTN_JUMP);
  expect([b.jetCharge, b.jetThrust]).toEqual([0, 1]);
});

test("a tuned boost speed is the speed the step flies, and an out of range one is held to its range", () => {
  const tuned: MoveParams = { ...p, suit: suitStep(suitTuning({ boostSpeed: 30, boostAccel: 60 })) };
  const b = aloft();
  boosting(b, 60, { p: tuned });
  expect(b.vz).toBeCloseTo(30, 3);
  expect(suitTuning({ boostSpeed: 999, coastDrag: Number.NaN }).boostSpeed).toBe(40);
  expect(suitTuning({ coastDrag: Number.NaN }).coastDrag).toBe(SUIT.raw.coastDrag);
});

test("a burst ends after its ticks at the shortest recovery a row allows", () => {
  const quick: MoveParams = { ...p, suit: suitStep(suitTuning({ burstRecovery: 0 })) };
  const b = aloft();
  for (const keys of [BTN_JUMP, 0, BTN_JUMP]) step(b, keys, { p: quick });
  expect(b.jetThrust).toBe(JET_UP);
  for (let t = 0; t < 12; t++) step(b, 0, { p: quick });
  expect(b.jetThrust).toBe(0);
});

test("climbing on a slowing coast keeps its speed, as on a fast one", () => {
  const b = aloft();
  boosting(b, 60);
  for (let t = 0; t < 30; t++) step(b, 0);
  b.vx = 0;
  b.vz = 11;
  for (let t = 0; t < 30; t++) step(b, BTN_JUMP);
  // Only its drag, not the hover's brake.
  expect(level(b)).toBeGreaterThan(11 * 0.6);
});

test("a fast build still coasts out of a boost", () => {
  const b = aloft();
  b.speedQ = 1900;
  boosting(b, 60);
  for (let t = 0; t < 30; t++) step(b, 0);
  expect(b.jetCoast).toBe(JET_COAST_ON);
});

test("speed the suit did not give is not coasted on: a bail from a car falls", () => {
  const b = aloft();
  b.vz = 15;
  for (let t = 0; t < 30; t++) step(b, 0);
  expect(b.jetCoast).toBe(0);
  expect(level(b)).toBeLessThan(10);
});

test("at the least drag and sink the rows allow, a coast still comes down", () => {
  const thin: MoveParams = { ...p, suit: suitStep(suitTuning({ coastDrag: 0, coastSink: 0, coastStall: 0 })) };
  const b = aloft(100);
  boosting(b, 60, { p: thin });
  const y = b.y;
  for (let t = 0; t < 30 * 60; t++) step(b, 0, { p: thin });
  expect(y - b.y).toBeGreaterThan(20);
});

test("a boost lets a gun's pause and swing run out before it stows, and a passenger has no punch", () => {
  const b = aloft();
  boosting(b, 10);
  b.held = 7;
  b.act = ACT_COOL;
  b.actTicks = 3;
  expect(suitButtons(b, BTN_PRIMARY, -1)).toBe(0);
  expect(b.act).toBe(ACT_COOL);
  b.act = ACT_NONE;
  suitButtons(b, BTN_PRIMARY, -1);
  expect([b.act, b.actTicks]).toEqual([ACT_EQUIP, 0]);
  const passenger = new Body();
  expect(suitButtons(passenger, 0, -1) & BTN_MELEE).toBe(0);
  expect(suitButtons(passenger, 0, 0.5) & BTN_MELEE).toBe(BTN_MELEE);
});
