// The suit with a kite (shared/flight/suit.ts): crouch opens it, jump folds it into the jet, no burst or fold nobody asked
// for, the view steers it, and a pilot stretches its reserve with it. No host: a flat world and the game's step.
import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { TICK_DT } from "../../shared/coords.ts";
import { BodyKeys, type BodyState } from "../../shared/flight/body.ts";
import { Ref } from "../../shared/flight/craft.ts";
import { Course, GATE_LAND, GATE_PASS } from "../../shared/flight/course.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { KITE_TRIM, SuitCraft } from "../../shared/flight/suit.ts";
import { suitEnvelope } from "../../shared/flight/suit-envelope.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_SPRINT, Body, JET_BOOTS, JET_CAPACITY, JET_FULL_SUIT, STAMINA_UNITS, stepBody, stepOut } from "../../shared/sim/character.ts";
import { flatWorld } from "../fixtures/world.ts";

const w = flatWorld(4), p = w.reg.move[w.kind("core:civilian")]!;
const env = suitEnvelope(p), kite = env.kite!;

/** A suited body carrying a kite, hovering `y` metres up at (128, 128) at cruise along +z. */
function aloft(y = 40, glider = 1): Body {
  const b = new Body();
  b.x = b.z = 128;
  b.y = y;
  b.jetGear = JET_FULL_SUIT;
  b.glideGear = glider;
  b.stamina = b.staminaMax * STAMINA_UNITS;
  for (let t = 0; t < 30; t++) stepBody(w, b, 0, 127, 0, 0, BTN_JUMP | BTN_SPRINT, p, TICK_DT);
  return b;
}

interface Flown {
  /** Ticks a burst went off, ticks crouch and jump were pressed, and the kite open each tick. */
  bursts: number;
  crouches: number[];
  jumps: number[];
  open: number[];
}

/** Flies `s` by the reflex toward `make(t)` for `ticks`. */
function fly(craft: SuitCraft, s: BodyState, ticks: number, make: (t: number, ref: Ref) => void): Flown {
  const keys = new BodyKeys(), ref = new Ref(), fair = { turn: 0 };
  const out: Flown = { bursts: 0, crouches: [], jumps: [], open: [] };
  let last = s.buttons;
  for (let t = 0; t < ticks; t++) {
    ref.clear();
    make(t, ref);
    craft.reflex(s, ref, fair, keys);
    if ((keys.buttons & BTN_CROUCH) !== 0 && (last & BTN_CROUCH) === 0) out.crouches.push(t);
    if ((keys.buttons & BTN_JUMP) !== 0 && (last & BTN_JUMP) === 0) out.jumps.push(t);
    last = keys.buttons;
    craft.step(w, s, keys);
    if (s.body.jetRecovery === env.recovery) out.bursts++;
    out.open.push(s.body.glide);
  }
  return out;
}

function suited(b: Body): { craft: SuitCraft; s: BodyState } {
  const craft = new SuitCraft(p), s = craft.state();
  s.body.copy(b);
  s.buttons = BTN_JUMP | BTN_SPRINT;
  return { craft, s };
}

test("the kite's numbers are measured with the suit on", () => {
  expect(kite.speed).toBeGreaterThan(5);
  expect(kite.sink).toBeGreaterThan(0.5);
  expect(kite.dive).toBeGreaterThan(kite.speed);
  expect(kite.fold).toBeLessThan(10);
  expect(kite.stamina).toBeGreaterThan(0);
});

test("a kite asked for opens on one press of crouch, and the jet then spends nothing", () => {
  const { craft, s } = suited(aloft());
  const spent = s.body.jetSpent;
  const got = fly(craft, s, 60, (_t, ref) => {
    ref.vz = 10;
    ref.burst = KITE_TRIM;
  });
  expect(got.crouches).toEqual([0]);
  expect(got.jumps).toEqual([]);
  expect(got.open.every((o) => o === 1)).toBe(true);
  expect(s.body.jetSpent).toBe(spent);
  expect(Math.hypot(s.body.vx, s.body.vz)).toBeCloseTo(kite.speed, 1);
});

test("a kite folds on one press of jump and the jet holds it level within a few ticks", () => {
  const { craft, s } = suited(aloft());
  fly(craft, s, 30, (_t, ref) => {
    ref.vz = 10;
    ref.burst = KITE_TRIM;
  });
  expect(s.body.glide).toBe(1);
  const keys = new BodyKeys(), ref = new Ref();
  ref.vz = 10;
  craft.reflex(s, ref, { turn: 0 }, keys);
  expect(keys.buttons & (BTN_JUMP | BTN_CROUCH)).toBe(BTN_JUMP);
  craft.step(w, s, keys);
  expect([s.body.glide, s.body.jetThrust > 0]).toEqual([0, true]);
  const got = fly(craft, s, kite.fold + 3, (_t, r) => {
    r.vz = 10;
  });
  expect(s.body.vy).toBeGreaterThan(-0.3);
  expect(got.bursts).toBe(0);
});

test("opening and folding again and again makes no burst, and no open unasked but as a brake", () => {
  const { craft, s } = suited(aloft(120));
  const asked: boolean[] = [], fall: number[] = [];
  const got = fly(craft, s, 900, (t, ref) => {
    const want = Math.floor(t / [7, 11, 5, 13, 9][Math.floor(t / 37) % 5]!) % 2 === 0;
    ref.vy = [3, -4, 0, 4, -2][Math.floor(t / 7) % 5]!;
    ref.vx = [0, 8, -6, 3][Math.floor(t / 11) % 4]!;
    ref.vz = [10, 4, -8][Math.floor(t / 13) % 3]!;
    if (want) ref.burst = KITE_TRIM;
    asked.push(want);
    fall.push(s.body.vy);
  });
  let opens = 0, unasked = 0, folds = 0;
  for (let t = 1; t < got.open.length; t++) {
    if (got.open[t] === 1 && got.open[t - 1] === 0) {
      opens++;
      // Opened unasked only to brake a fall the jet could not take up without a burst.
      if (!asked[t]) {
        unasked++;
        expect(fall[t]!).toBeLessThan(-5.9);
      }
    }
    if (got.open[t] === 0 && got.open[t - 1] === 1) {
      folds++;
      expect(asked[t]).toBe(false);
    }
  }
  expect(got.bursts).toBe(0);
  expect(opens).toBeGreaterThan(20);
  expect(folds).toBeGreaterThan(20);
  expect(unasked).toBeLessThan(opens / 4);
});

test("without a kite the same ask presses no crouch and the jet flies on", () => {
  const { craft, s } = suited(aloft(20, 0));
  const got = fly(craft, s, 60, (_t, ref) => {
    ref.vz = 10;
    ref.burst = KITE_TRIM;
  });
  expect(got.crouches).toEqual([]);
  expect(Math.abs(s.body.y - 20)).toBeLessThan(0.3);
});

test("the view steers an open kite round to the way asked, at trim", () => {
  const { craft, s } = suited(aloft(60));
  fly(craft, s, 120, (_t, ref) => {
    ref.vx = 10;
    ref.burst = KITE_TRIM;
  });
  expect(s.body.glide).toBe(1);
  expect(Math.atan2(s.body.vx, s.body.vz)).toBeCloseTo(Math.PI / 2, 1);
  expect(Math.hypot(s.body.vx, s.body.vz)).toBeGreaterThan(kite.speed * 0.95);
});

/** A course of gates 30 m apart, 10 m up, straight along +z: twice as long as one reserve flies at cruise. */
function long(glider: number): { pilot: Pilot<BodyState, BodyKeys>; craft: SuitCraft } {
  const craft = new SuitCraft(p), c = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
  for (let i = 1; i <= 7; i++) c.add(GATE_PASS, 30 + (i % 2) * 6, 10, 20 + 30 * i, 0, 1, 3, 3, 0);
  c.faceAlong(30, 20);
  const pilot = new Pilot(craft, c, p.radius, p.height);
  const b = pilot.now.body;
  b.x = 30;
  b.z = 20;
  b.y = 9;
  b.jetGear = JET_FULL_SUIT;
  b.glideGear = glider;
  b.stamina = b.staminaMax * STAMINA_UNITS;
  return { pilot, craft };
}

/** Flies a pilot to its course's end or `ticks`: reserve ticks spent, ticks the kite was open, and ticks taken. */
function run(pilot: Pilot<BodyState, BodyKeys>, craft: SuitCraft, ticks: number): { spent: number; open: number; ticks: number } {
  const crowd = new Crowd(), budget = new Budget();
  let spent = 0, open = 0, t = 0;
  for (; t < ticks && !pilot.done; t++) {
    budget.left = budget.full = 300;
    const b = pilot.now.body, vy0 = b.vy, g0 = b.grounded, before = b.jetSpent;
    const k = pilot.tick(w, t, crowd, budget);
    stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
    pilot.struck(craft.after(pilot.now, k.buttons, vy0, g0));
    if (b.jetSpent > before) spent += b.jetSpent - before;
    if (b.glide !== 0) open++;
  }
  return { spent, open, ticks: t };
}

test("over a course longer than its reserve a pilot with a kite glides between thrusts on less of it", () => {
  const a = long(1), b = long(0);
  const kited = run(a.pilot, a.craft, 2400), bare = run(b.pilot, b.craft, 2400);
  expect([a.pilot.done, a.pilot.counts.hits]).toEqual([true, 0]);
  expect(b.pilot.done).toBe(true);
  expect(kited.open).toBeGreaterThan(60);
  expect(kited.spent).toBeLessThan(bare.spent);
});

test("its reserve spent high up, a pilot with a kite glides down along the way, softly", () => {
  const out: number[] = [];
  for (const glider of [1, 0]) {
    const craft = new SuitCraft(p), c = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
    c.add(GATE_LAND, 30, 0, 220, 0, 1, 2, 2, 3);
    const pilot = new Pilot(craft, c, p.radius, p.height), b = pilot.now.body;
    b.x = 30;
    b.z = 20;
    b.y = 25;
    b.jetGear = JET_FULL_SUIT & ~JET_BOOTS;
    b.jetSpent = JET_CAPACITY - 30;
    b.glideGear = glider;
    b.stamina = b.staminaMax * STAMINA_UNITS;
    const crowd = new Crowd(), budget = new Budget();
    let landed = NaN, hard = 0;
    for (let t = 0; t < 600 && landed !== landed; t++) {
      budget.left = budget.full = 300;
      const vy0 = b.vy, g0 = b.grounded;
      const k = pilot.tick(w, t, crowd, budget);
      stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
      pilot.struck(craft.after(pilot.now, k.buttons, vy0, g0));
      if (b.grounded && !g0) {
        landed = b.z;
        hard = stepOut.landSpeed;
      }
    }
    if (glider) {
      expect(pilot.counts.hits).toBe(0);
      expect(hard).toBeLessThan(4);
    }
    out.push(landed - 20);
  }
  // Four and a half metres on for each one of height, less what reaching trim and the landing take: well past a fall's.
  expect(out[0]!).toBeGreaterThan(50);
  expect(out[0]!).toBeGreaterThan(out[1]! + 30);
});

test("a look with a kite allocates nothing", () => {
  const { pilot, craft } = long(1);
  const start = new Body();
  start.copy(pilot.now.body);
  run(pilot, craft, 120);
  const looks = pilot.counts.decisions;
  Bun.gc(true);
  const before = heapStats().heapSize;
  for (let rep = 0; rep < 4; rep++) {
    pilot.now.body.copy(start);
    pilot.course.version++;
    run(pilot, craft, 300);
  }
  const grew = heapStats().heapSize - before;
  expect(pilot.counts.decisions - looks).toBeGreaterThan(40);
  expect(grew).toBeLessThan(64 * 1024);
});

test("crouch is pressed only with a kite carried, sprint only for a dive while open", () => {
  const { craft, s } = suited(aloft(60));
  const keys = new BodyKeys(), ref = new Ref();
  ref.vz = 10;
  ref.burst = KITE_TRIM;
  craft.reflex(s, ref, { turn: 0 }, keys);
  expect(keys.buttons).toBe(BTN_CROUCH);
  craft.step(w, s, keys);
  craft.reflex(s, ref, { turn: 0 }, keys);
  expect(keys.buttons & (BTN_SPRINT | BTN_CROUCH | BTN_JUMP)).toBe(0);
});
