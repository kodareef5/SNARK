// The pilot's own ways of looking less (shared/flight/pilot.ts): twins flown once, probes that end a look due by the
// clock, runs given up, the crowd kept to the nearest, and a stall before a pass gate. No host: a flat world and the
// game's step, flown by the suit.
import { expect, test } from "bun:test";
import { TICK_DT } from "../../shared/coords.ts";
import { BodyKeys, BodyState } from "../../shared/flight/body.ts";
import { Course, GATE_LAND, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { Budget, Crowd, Pilot, PRICES, type Prices } from "../../shared/flight/pilot.ts";
import { FIST, RUN, SuitCraft, UP, VIEW } from "../../shared/flight/suit.ts";
import { Body, JET_CAPACITY, JET_FULL_SUIT, stepBody } from "../../shared/sim/character.ts";
import { flatWorld } from "../fixtures/world.ts";

const w = flatWorld(4), p = w.reg.move[w.kind("core:civilian")]!;
const pillar = w.kind("core:pillar");
for (let i = 0; i < 6; i++) w.structs.add(pillar, 140 + i * 14, 3, 128 + (i % 2 ? 4 : -4), 0, 0, 1000);

/** A pilot hovering at (128, 3, 128) with a slalom of six gates ahead (or a stop beyond the posts), with prices `over` laid on the suit's own. */
function pilot(over: Partial<Prices> = {}, stop = false): { pilot: Pilot<BodyState, BodyKeys>; craft: SuitCraft } {
  const craft = new SuitCraft(p), c = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
  if (stop) c.add(GATE_STOP, 220, 4, 130, 0, 1, 2, 2, 1.5);
  else for (let i = 0; i < 6; i++) c.add(GATE_PASS, 140 + i * 14, 4, 128 + (i % 2 ? -1 : 1), 1, 0, 2.5, 2, 0);
  c.faceAlong(128, 128);
  const pl = new Pilot(craft, c, p.radius, p.height);
  pl.prices = { ...pl.prices, ...over };
  const b = new Body();
  b.x = b.z = 128;
  b.y = 3;
  b.jetGear = JET_FULL_SUIT;
  pl.now.body.copy(b);
  return { pilot: pl, craft };
}

/** Flies it `ticks` or to the end, with `steps` of look-ahead a tick; the keys of every tick. */
function fly(pl: Pilot<BodyState, BodyKeys>, craft: SuitCraft, ticks: number, steps = Infinity): number[] {
  const crowd = new Crowd(), budget = new Budget(), out: number[] = [];
  for (let t = 0; t < ticks && !pl.done; t++) {
    budget.left = budget.full = steps;
    const b = pl.now.body, vy0 = b.vy, g0 = b.grounded;
    const k = pl.tick(w, t, crowd, budget);
    out.push(k.moveX, k.moveZ, k.yaw, k.buttons);
    stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
    pl.struck(craft.after(pl.now, k.buttons, vy0, g0));
  }
  return out;
}

test("twins are scored once and the keys are the same as flying both", () => {
  const a = pilot({ probe: 0 }, true), b = pilot({ probe: 0 }, true);
  b.craft.alike = () => -1;
  expect(fly(a.pilot, a.craft, 240)).toEqual(fly(b.pilot, b.craft, 240));
  expect(a.pilot.counts.twins).toBeGreaterThan(0);
  expect(a.pilot.counts.steps).toBeLessThan(b.pilot.counts.steps);
});

test("probes end looks due by the clock and the slalom is still flown clean", () => {
  const a = pilot({ probe: 3, probeSlack: 0.4 }), b = pilot({ probe: 0 });
  fly(a.pilot, a.craft, 400);
  fly(b.pilot, b.craft, 400);
  expect(a.pilot.counts.probes).toBeGreaterThan(0);
  expect(a.pilot.counts.steps).toBeLessThan(b.pilot.counts.steps);
  expect([a.pilot.done, a.pilot.counts.hits]).toEqual([true, 0]);
});

test("the shadow counts what probes would do and flies as with none", () => {
  const a = pilot({ probe: 3, probeSlack: 0.4, shadow: 1 }), b = pilot({ probe: 0 });
  expect(fly(a.pilot, a.craft, 240)).toEqual(fly(b.pilot, b.craft, 240));
  expect(a.pilot.counts.probes).toBe(0);
  expect(a.pilot.counts.probeHeld + a.pilot.counts.probeFailed).toBeGreaterThan(0);
});

test("runs worse than the best by the slack are given up", () => {
  const a = pilot({ probe: 0, prune: 0.3 });
  fly(a.pilot, a.craft, 240);
  expect(a.pilot.counts.pruned).toBeGreaterThan(0);
});

test("the crowd keeps the nearest bodies once full", () => {
  const c = new Crowd();
  for (let i = 0; i < Crowd.MOST + 10; i++) c.near((Crowd.MOST + 10 - i) ** 2, i, 0, 0, 0, 0, 0, 0.3, 1.8);
  expect(c.n).toBe(Crowd.MOST);
  const xs = Array.from(c.x.subarray(0, c.n)).sort((a, b) => a - b);
  expect(xs[0]).toBe(10);
  expect(xs[xs.length - 1]).toBe(Crowd.MOST + 9);
});

test("the free view swings no faster than its rate and changes its swing gently", () => {
  // No bursts, so no fist aims the view.
  let off = 0;
  for (let id = UP; id <= FIST; id++) off |= 1 << id;
  const a = pilot({ off });
  const keys = fly(a.pilot, a.craft, 300);
  // The body starts facing yaw 0, at rest.
  let last = 0, lastTurn = 0, worst = 0, worstChange = 0;
  for (let i = 2; i < keys.length; i += 4) {
    const turn = ((keys[i]! - last + 32768) & 0xffff) - 32768;
    worst = Math.max(worst, Math.abs(turn));
    worstChange = Math.max(worstChange, Math.abs(turn - lastTurn));
    last = keys[i]!;
    lastTurn = turn;
  }
  expect(worst).toBeLessThanOrEqual(VIEW.rate + 1);
  expect(worstChange).toBeLessThanOrEqual(VIEW.swing + 1);
});

test("the default prices leave every craft's other ways off", () => {
  expect([PRICES.probe, PRICES.prune, PRICES.shadow, PRICES.jerk, PRICES.jerkUp, PRICES.marginStill]).toEqual([0, Infinity, 0, 0, 0, PRICES.margin]);
});

test("short of reserve, the suit comes down and runs on toward its stop", () => {
  const craft = new SuitCraft(p), c = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
  c.add(GATE_STOP, 128, 4, 228, 0, 1, 2, 2, 1.5);
  const pl = new Pilot(craft, c, p.radius, p.height), b = new Body();
  b.x = b.z = 128;
  b.y = 3;
  b.jetGear = JET_FULL_SUIT;
  b.jetSpent = JET_CAPACITY - 30 * craft.env.hoverCost;
  pl.now.body.copy(b);
  const crowd = new Crowd(), budget = new Budget();
  let grounded = 0, standing = 0, zDown = NaN;
  for (let t = 0; t < 300 && !pl.done; t++) {
    budget.left = budget.full = 300;
    const s = pl.now.body, vy0 = s.vy, g0 = s.grounded;
    const k = pl.tick(w, t, crowd, budget);
    stepBody(w, s, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
    pl.struck(craft.after(pl.now, k.buttons, vy0, g0));
    if (s.grounded && pl.resting) {
      if (zDown !== zDown) zDown = s.z;
      grounded++;
      if (Math.hypot(s.vx, s.vz) < 0.5) standing++;
    }
  }
  expect(pl.counts.rests).toBeGreaterThan(0);
  expect(grounded).toBeGreaterThan(30);
  expect(standing).toBeLessThan(grounded / 4);
  expect(pl.now.body.z).toBeGreaterThan(zDown + 10);
  expect(pl.counts.hits).toBe(0);
});

test("on open ground the suit runs by its own choice and flies only when told to", () => {
  // A survivor's stride in the greaves is as fast as a hover, which a civilian's is not: left to choose, it runs.
  const p = w.reg.move[w.kind("core:survivor")]!;
  /** Two seconds from standing with a landing 50 m off and `left` ticks of hover in its reserve. */
  const go = (fly: boolean, left: number): { first: number; aloft: number; top: number; spent: number; z: number } => {
    const craft = new SuitCraft(p, fly), c = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
    c.add(GATE_LAND, 128, 0, 178, 0, 1, 2, 2, 3);
    const pl = new Pilot(craft, c, p.radius, p.height), b = pl.now.body;
    b.x = b.z = 128;
    b.grounded = true;
    b.jetGear = JET_FULL_SUIT;
    b.jetSpent = JET_CAPACITY - left * craft.env.hoverCost;
    const crowd = new Crowd(), budget = new Budget();
    let first = -1, aloft = 0, top = 0, spent = 0;
    for (let t = 0; t < 60; t++) {
      budget.left = budget.full = 300;
      const vy0 = b.vy, g0 = b.grounded, was = b.jetSpent;
      const k = pl.tick(w, t, crowd, budget);
      if (t === 0) first = pl.hand;
      stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
      pl.struck(craft.after(pl.now, k.buttons, vy0, g0));
      if (!b.grounded) aloft++;
      top = Math.max(top, b.y);
      spent += Math.max(0, b.jetSpent - was);
    }
    return { first, aloft, top, spent, z: b.z };
  };
  const own = go(false, 300), told = go(true, 300), low = go(true, 30);
  expect([own.first, own.aloft, own.spent]).toEqual([RUN, 0, 0]);
  expect(own.z).toBeGreaterThan(138);
  expect(told.first).not.toBe(RUN);
  expect(told.aloft).toBeGreaterThan(50);
  expect(told.top).toBeGreaterThan(1.5);
  expect(told.spent).toBeGreaterThan(0);
  // Told to fly with too little to take off, it runs on rather than wait for its fill.
  expect(low.first).toBe(RUN);
  expect(low.z).toBeGreaterThan(138);
});
