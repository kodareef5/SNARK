// The suit as the pilot flies it (shared/flight/suit.ts, pilot.ts), on its own: the numbers it measures from the game's
// step, the reflex's press rhythm, its boost and punch, and a pilot through a short course. No host: a flat world and the
// game's step.
import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { TICK_DT } from "../../shared/coords.ts";
import { BodyKeys, BodyState } from "../../shared/flight/body.ts";
import { Ref } from "../../shared/flight/craft.ts";
import { Course, GATE_PASS } from "../../shared/flight/course.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { BURST_BOOST, BURST_CLIMB, BURST_FIST, BURST_UP, descent, SuitCraft, SuitState, VIEW } from "../../shared/flight/suit.ts";
import { suitEnvelope } from "../../shared/flight/suit-envelope.ts";
import { climbOf, glideReach } from "../../shared/flight/suit-glide.ts";
import { BTN_JUMP, BTN_MELEE, BTN_SPRINT, Body, JET_BOOST, JET_CAPACITY, JET_COAST_EARNED, JET_FIST, JET_FULL_SUIT, JET_UP, stepBody } from "../../shared/sim/character.ts";
import { suitStep, suitTuning } from "../../shared/sim/suit-params.ts";
import { flatWorld } from "../fixtures/world.ts";

const w = flatWorld(4), p = w.reg.move[w.kind("core:civilian")]!;
const env = suitEnvelope(p);
const { tap: JET_TAP, recovery: JET_RECOVERY, costUp: COST_UP } = env;

/** A suited body hovering `y` metres up at (128, 128), full reserve. */
function aloft(y = 20): Body {
  const b = new Body();
  b.x = b.z = 128;
  b.y = y;
  b.jetGear = JET_FULL_SUIT;
  return b;
}

const step = (b: Body, buttons: number, mz = 0, mx = 0): void => stepBody(w, b, mx, mz, 0, 0, buttons, p, TICK_DT);

test("a kind tuned otherwise is measured anew, and its descent follows", () => {
  const light = suitEnvelope({ ...p, gravity: p.gravity / 2 });
  expect(light).not.toBe(env);
  expect(light.gravity).toBe(p.gravity / 2);
  expect(light.hover).toBe(env.hover);
  expect(descent(20, light)).not.toBe(descent(20, env));
});

test("the envelope reads the tuned numbers: boost, punch, coast and costs in units", () => {
  const tuned = suitEnvelope({ ...p, suit: suitStep(suitTuning({ boostSpeed: 28, hoverSeconds: 20, punchSpeed: 24 })) });
  expect(env.boost).toBeCloseTo(22, 3);
  expect(tuned.boost).toBeCloseTo(28, 3);
  expect(tuned.hoverCost).toBe(env.hoverCost / 2);
  expect(env.boostCost).toBe(2 * env.hoverCost);
  expect(tuned.punch[tuned.charge]!).toBeCloseTo(24, 1);
  expect(env.punch[1]!).toBeLessThan(env.punch[env.charge]!);
  expect(env.coastAt[0]!).toBeGreaterThan(env.coastFrom);
  expect(env.coastFar[29]!).toBeGreaterThan(15);
  expect(env.boostSpeed[0]!).toBeGreaterThan(env.boost);
  expect(env.boostVy[env.boostVy.length - 1]!).toBeGreaterThan(env.climb);
});

test("a coast's reach is the glide the step flies, and more drag shortens it", () => {
  // Let go at 20 m/s, 60 m up: the metres it goes while it comes down 15 m, against the plan's.
  const b = aloft(60);
  b.vz = 20;
  b.jetCoast = JET_COAST_EARNED;
  const z0 = b.z;
  while (b.y > 45) step(b, 0);
  expect(glideReach(env, 20, 15)).toBeCloseTo(b.z - z0, -1);
  expect(glideReach(env, 20, 30)).toBeGreaterThan(glideReach(env, 20, 15));
  const draggy = suitEnvelope({ ...p, suit: suitStep(suitTuning({ coastDrag: 0.6 })) });
  expect(glideReach(draggy, 20, 15)).toBeLessThan(glideReach(env, 20, 15));
  expect(climbOf(draggy).metres).toBeLessThan(climbOf(env).metres);
});

test("a hop climbs on a coast, and carries a reserve farther than a level boost", () => {
  const c = climbOf(env);
  expect(c.vy).toBeGreaterThan(env.climb * 0.5);
  expect(c.level).toBeGreaterThan(env.hover);
  // A level boost spent to the last, then a coast from where it ran out on the ground.
  expect(c.metres).toBeGreaterThan(env.boost * (JET_CAPACITY / env.boostCost) * TICK_DT * 1.5);
});

test("a climb on a coast holds jump, rises and keeps its speed, and never bursts", () => {
  const craft = new SuitCraft(p), s = new SuitState(), keys = new BodyKeys(), ref = new Ref();
  s.body.copy(aloft(20));
  s.body.vz = 20;
  s.body.jetCoast = JET_COAST_EARNED;
  let bursts = 0;
  for (let t = 0; t < 20; t++) {
    ref.clear();
    ref.vz = 20;
    ref.vy = env.climb;
    ref.burst = BURST_CLIMB;
    craft.reflex(s, ref, { turn: 0 }, keys);
    expect(keys.buttons & (BTN_JUMP | BTN_SPRINT)).toBe(BTN_JUMP);
    craft.step(w, s, keys);
    if (s.body.jetThrust >= JET_UP) bursts++;
  }
  expect(bursts).toBe(0);
  expect(s.body.vy).toBeGreaterThan(env.climb * 0.9);
  expect(s.body.vz).toBeGreaterThan(15);
});

test("a second jump press within the tap window bursts, and one a tick later does not", () => {
  for (const gap of [JET_TAP, JET_TAP + 1]) {
    const b = aloft();
    for (let t = 0; t < 10; t++) step(b, BTN_JUMP | BTN_SPRINT);
    step(b, 0);
    step(b, BTN_JUMP);
    for (let t = 1; t < gap; t++) step(b, 0);
    const spent = b.jetSpent;
    step(b, BTN_JUMP);
    expect([gap, b.jetThrust === JET_UP]).toEqual([gap, gap === JET_TAP]);
    if (gap === JET_TAP) expect(b.jetSpent - spent).toBe(COST_UP);
  }
});

test("bursts come no closer than the recovery", () => {
  const b = aloft();
  const fired: number[] = [];
  for (let t = 0; t < 120; t++) {
    step(b, t % 2 === 0 ? BTN_JUMP : 0, 127);
    if (b.jetRecovery === JET_RECOVERY) fired.push(t);
  }
  expect(fired.length).toBeGreaterThan(1);
  for (let i = 1; i < fired.length; i++) expect(fired[i]! - fired[i - 1]!).toBeGreaterThanOrEqual(JET_RECOVERY);
});

/** Flies `s` by the reflex toward `make(t)` for `ticks`, and returns what it pressed. */
function fly(craft: SuitCraft, s: BodyState, ticks: number, make: (t: number, ref: Ref) => void): { bursts: number; jumpPresses: number[] } {
  const keys = new BodyKeys(), ref = new Ref(), fair = { turn: 0 };
  let bursts = 0, last = s.buttons;
  const jumpPresses: number[] = [];
  for (let t = 0; t < ticks; t++) {
    ref.clear();
    make(t, ref);
    craft.reflex(s, ref, fair, keys);
    if ((keys.buttons & BTN_JUMP) !== 0 && (last & BTN_JUMP) === 0) jumpPresses.push(t);
    last = keys.buttons;
    craft.step(w, s, keys);
    if (s.body.jetRecovery === JET_RECOVERY) bursts++;
  }
  return { bursts, jumpPresses };
}

test("the reflex holds a level cruise at the speed asked, within a few centimetres", () => {
  const craft = new SuitCraft(p), s = new BodyState();
  s.body.copy(aloft(10));
  fly(craft, s, 60, (_t, ref) => {
    ref.vz = 10;
  });
  expect(Math.hypot(s.body.vx, s.body.vz)).toBeCloseTo(10, 1);
  expect(Math.abs(s.body.y - 10)).toBeLessThan(0.1);
});

test("asked to face behind it with no punch, the view turns as a head does, and a punch's aim snaps", () => {
  const most = (fist: boolean): number => {
    const craft = new SuitCraft(p), s = new BodyState();
    s.body.copy(aloft(20));
    let worst = 0, yaw = s.body.yaw;
    fly(craft, s, 30, (_t, ref) => {
      ref.face = Math.PI;
      if (fist) ref.burst = BURST_FIST;
      const turn = Math.abs(((s.body.yaw - yaw + 32768) & 0xffff) - 32768);
      worst = Math.max(worst, turn);
      yaw = s.body.yaw;
    });
    return worst;
  };
  expect(most(false)).toBeLessThanOrEqual(VIEW.aim);
  expect(most(true)).toBeGreaterThan(VIEW.aim);
});

test("a wandering reference never makes a burst nobody asked for", () => {
  const craft = new SuitCraft(p), s = new BodyState();
  s.body.copy(aloft(40));
  // Up, down and sideways in turn, which swaps the jet's modes and so presses jump and sprint again and again.
  const { bursts } = fly(craft, s, 600, (t, ref) => {
    ref.vy = [3, -4, 0, 4, -2][Math.floor(t / 7) % 5]!;
    ref.vx = [0, 8, -6, 3][Math.floor(t / 11) % 4]!;
    ref.vz = [10, 4, -8][Math.floor(t / 13) % 3]!;
  });
  expect(bursts).toBe(0);
});

test("a boost asked for is held, pressed in the air, and turns wide behind its view", () => {
  const craft = new SuitCraft(p), s = new BodyState();
  s.body.copy(aloft(40));
  // Shift held since before it was in the air: let go, and pressed again.
  s.buttons = BTN_SPRINT;
  let boosted = 0;
  fly(craft, s, 60, (_t, ref) => {
    ref.vz = 30;
    ref.burst = BURST_BOOST;
    if (s.body.jetThrust === JET_BOOST) boosted++;
  });
  expect(boosted).toBeGreaterThan(50);
  expect(s.body.vz).toBeCloseTo(env.boost, 0);
  expect(Math.abs(s.body.y - 40)).toBeLessThan(1);
  // Asked a quarter turn round, the path swings no faster than the free view does.
  const heading: number[] = [];
  fly(craft, s, 45, (_t, ref) => {
    ref.vx = 30;
    ref.burst = BURST_BOOST;
    heading.push(Math.atan2(s.body.vx, s.body.vz));
  });
  expect(heading[10]!).toBeLessThan(Math.PI / 4);
  expect(heading[44]!).toBeGreaterThan(Math.PI / 3);
  expect(fly(craft, s, 30, () => {}).bursts).toBe(0);
});

test("a punch asked for is wound and let go near its mark, and lunges once", () => {
  const craft = new SuitCraft(p), s = new SuitState();
  s.body.copy(aloft(20));
  for (let t = 0; t < 20; t++) step(s.body, BTN_JUMP | BTN_SPRINT);
  s.buttons = BTN_JUMP | BTN_SPRINT;
  let held = 0, lunge = 0, fired = 0;
  fly(craft, s, 30, (t, ref) => {
    if (s.body.jetThrust === JET_FIST && s.body.jetRecovery === JET_RECOVERY) {
      fired++;
      lunge = Math.hypot(s.body.vx, s.body.vy, s.body.vz);
    }
    if (s.fired) return;
    ref.burst = BURST_FIST;
    ref.face = 0;
    s.loose = t >= 8;
    if (s.body.jetCharge > 0) held = s.body.jetCharge;
  });
  expect(s.fired).toBe(true);
  expect(fired).toBe(1);
  expect(held).toBeGreaterThanOrEqual(8);
  expect(lunge).toBeCloseTo(env.punch[Math.min(held, env.charge)]!, 0);
  expect((s.buttons & BTN_MELEE) === 0).toBe(true);
});

test("a burst asked for goes off once, and not at all on a reserve too low for it", () => {
  for (const [spent, want] of [[0, 1], [JET_CAPACITY - COST_UP + 1, 0]] as const) {
    const craft = new SuitCraft(p), s = new BodyState();
    s.body.copy(aloft(20));
    s.body.jetSpent = spent;
    const got = fly(craft, s, 20, (_t, ref) => {
      if (!s.fired) ref.burst = BURST_UP;
    });
    expect([spent, got.bursts]).toEqual([spent, want]);
  }
});

test("a descent's reserve grows with the height to come down from", () => {
  expect(descent(0, env)).toBe(0);
  expect(descent(10, env)).toBeLessThan(descent(30, env));
  expect(descent(30, env)).toBeLessThan(JET_CAPACITY);
});

/** A course of three gates on flat ground, one a side, and a pilot made for it. */
function course(): { pilot: Pilot<BodyState, BodyKeys>; craft: SuitCraft } {
  const craft = new SuitCraft(p), c = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
  c.add(GATE_PASS, 140, 4, 140, 0, 1, 2, 2, 0);
  c.add(GATE_PASS, 132, 6, 156, 0, 1, 2, 2, 0);
  c.add(GATE_PASS, 142, 4, 172, 0, 1, 2, 2, 0);
  c.faceAlong(128, 128);
  const pilot = new Pilot(craft, c, p.radius, p.height);
  pilot.now.body.copy(aloft(3));
  return { pilot, craft };
}

/** Flies a pilot to the end of its course or `ticks`; its keys each tick, as numbers. */
function run(pilot: Pilot<BodyState, BodyKeys>, craft: SuitCraft, ticks: number): number[] {
  const crowd = new Crowd(), budget = new Budget(), out: number[] = [];
  for (let t = 0; t < ticks && !pilot.done; t++) {
    budget.left = budget.full = 300;
    const b = pilot.now.body, vy0 = b.vy, g0 = b.grounded;
    const k = pilot.tick(w, t, crowd, budget);
    out.push(k.moveX, k.moveZ, k.yaw, k.buttons);
    stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
    pilot.struck(craft.after(pilot.now, k.buttons, vy0, g0));
  }
  return out;
}

test("the pilot flies three gates in order with nothing struck", () => {
  const { pilot, craft } = course();
  run(pilot, craft, 300);
  expect([pilot.done, pilot.counts.gates, pilot.counts.hits]).toEqual([true, 3, 0]);
});

test("two pilots from the same state press the same keys", () => {
  const a = course(), b = course();
  expect(run(a.pilot, a.craft, 200)).toEqual(run(b.pilot, b.craft, 200));
});

test("a look allocates nothing", () => {
  const { pilot, craft } = course();
  run(pilot, craft, 60);
  const looks = pilot.counts.decisions;
  Bun.gc(true);
  const before = heapStats().heapSize;
  for (let rep = 0; rep < 8; rep++) {
    pilot.now.body.copy(aloft(3));
    pilot.course.version++;
    run(pilot, craft, 120);
  }
  const grew = heapStats().heapSize - before;
  expect(pilot.counts.decisions - looks).toBeGreaterThan(20);
  // A few kilobytes of the engine's own; a look that allocated would leave tens of kilobytes a look.
  expect(grew).toBeLessThan(64 * 1024);
});
