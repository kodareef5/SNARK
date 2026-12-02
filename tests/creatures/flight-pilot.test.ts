// The pilot's own ways of looking less (shared/flight/pilot.ts): twins flown once, probes that end a look due by the
// clock, runs given up, the crowd kept to the nearest, a stall before a pass gate and what follows it, and a landing.
// No host: a flat world and the game's step, flown by the suit.
import { expect, test } from "bun:test";
import { TICK_DT } from "../../shared/coords.ts";
import { BodyKeys, BodyState } from "../../shared/flight/body.ts";
import { Aim, Course, GATE_CATCH, GATE_FLEE, GATE_LAND, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { GuideIn, guideOut } from "../../shared/flight/guide.ts";
import { Budget, Crowd, Pilot, PRICES, type Prices } from "../../shared/flight/pilot.ts";
import { BOOST, COAST, FIST, HOLD, RUN, SuitCraft, UP, VIEW } from "../../shared/flight/suit.ts";
import { findWay, way } from "../../shared/flight/way.ts";
import { Body, JET_CAPACITY, JET_COAST_EARNED, JET_FULL_SUIT, stepBody } from "../../shared/sim/character.ts";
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

test("on a leg past its reserve the suit climbs, glides a long tail and rests in hand", () => {
  const far = flatWorld(16), q = far.reg.move[far.kind("core:civilian")]!;
  const craft = new SuitCraft(q), c = new Course().fit(q.radius, q.height, craft.cruise, craft.climb, craft.accel, Infinity, craft.fast, craft.fastAccel, craft.fastTurn);
  c.add(GATE_PASS, 100, 10, 330, 0, 1, 3, 3, 0);
  c.faceAlong(100, 40);
  const pl = new Pilot(craft, c, q.radius, q.height), b = pl.now.body;
  b.x = 100;
  b.z = 40;
  b.y = 5;
  b.jetGear = JET_FULL_SUIT;
  const crowd = new Crowd(), budget = new Budget();
  let top = 0, coast = 0, longest = 0, empty = 0, hardest = 0;
  for (let t = 0; t < 1500 && !pl.done; t++) {
    budget.left = budget.full = 300;
    const vy0 = b.vy, g0 = b.grounded;
    const k = pl.tick(far, t, crowd, budget);
    stepBody(far, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, q, TICK_DT);
    pl.struck(craft.after(pl.now, k.buttons, vy0, g0));
    top = Math.max(top, b.y);
    coast = b.jetCoast === 2 && b.jetThrust === 0 && !b.grounded ? coast + 1 : 0;
    longest = Math.max(longest, coast);
    if (!b.grounded && JET_CAPACITY - b.jetSpent < 0.02 * JET_CAPACITY) empty++;
    if (b.grounded && !g0) hardest = Math.max(hardest, -vy0);
  }
  expect(pl.done).toBe(true);
  expect(top).toBeGreaterThan(20);
  expect(longest * TICK_DT).toBeGreaterThan(2.5);
  expect(empty).toBe(0);
  expect(hardest).toBeLessThan(5);
  expect(pl.counts.held[COAST]!).toBeGreaterThan(0);
});

// A deck 3 m up across x 40 to 64 at z 67 to 73 with a wall standing on it, a pillar at (100, 3, 156), a wall across
// z 240 with one panel left out, and a shut room at (180, 40): places a pilot is held at, away from the slalom.
const ceiling = w.kind("core:ceiling"), panel = w.kind("core:wall");
for (let x = 41.5; x < 64; x += 3) for (const z of [68.5, 71.5]) w.structs.add(ceiling, x, 3.1, z, 0, 0, 1000);
for (let x = 41.5; x < 64; x += 3) for (let row = 0; row < 3; row++) w.structs.add(panel, x, 4.7 + 3 * row, 70, 0, 0, 1000);
w.structs.add(pillar, 100, 3, 156, 0, 0, 1000);
for (let x = 20.5; x < 80; x += 3) for (let row = 0; row < 4; row++) if (!(x === 50.5 && row === 1)) w.structs.add(panel, x, 1.5 + 3 * row, 240, 0, 0, 1000);
for (const [x, z, yaw] of [[180, 38.5, 0], [180, 41.5, 0], [178.5, 40, 16384], [181.5, 40, 16384]] as const) w.structs.add(panel, x, 1.5, z, yaw, 0, 1000);
w.structs.add(ceiling, 180, 3.1, 40, 0, 0, 1000);

/** A suited body flown from (x, y, z) through `gates`, `ticks` or to the end: the pilot, and the most ticks it hung still in the air. */
function held(x: number, y: number, z: number, gates: (c: Course) => void, ticks: number): { pl: Pilot<BodyState, BodyKeys>; hung: number; touch: number } {
  const craft = new SuitCraft(p), c = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
  gates(c);
  c.faceAlong(x, z);
  const pl = new Pilot(craft, c, p.radius, p.height), b = pl.now.body;
  b.x = x;
  b.y = y;
  b.z = z;
  b.jetGear = JET_FULL_SUIT;
  const crowd = new Crowd(), budget = new Budget();
  let run = 0, hung = 0, touch = NaN;
  for (let t = 0; t < ticks && !pl.done; t++) {
    budget.left = budget.full = 300;
    const vy0 = b.vy, g0 = b.grounded;
    const k = pl.tick(w, t, crowd, budget);
    stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
    pl.struck(craft.after(pl.now, k.buttons, vy0, g0));
    if (b.grounded && !g0) touch = -vy0;
    run = !b.grounded && Math.hypot(b.vx, b.vy, b.vz) < 0.5 ? run + 1 : 0;
    hung = Math.max(hung, run);
  }
  return { pl, hung, touch };
}

test("held high before a gate under a deck, the suit drops to it and through, never hanging a second", () => {
  const { pl, hung } = held(52, 6, 50, (c) => {
    c.add(GATE_PASS, 52, 1.4, 70, 0, 1, 2, 1.4, 0);
    c.add(GATE_STOP, 52, 3, 86, 0, 1, 2, 2, 2);
  }, 10 * 30);
  expect([pl.done, pl.counts.hits]).toEqual([true, 0]);
  expect(hung).toBeLessThan(30);
});

test("a post thinner than the body between it and its stop is gone round, not hung behind", () => {
  const { pl, hung } = held(100, 2.2, 150, (c) => c.add(GATE_STOP, 100, 3, 162, 0, 1, 2, 2, 1.5), 8 * 30);
  expect(pl.done).toBe(true);
  expect(hung).toBeLessThan(30);
});

test("a landing is made at the touchdown, softly, not hanging over the place", () => {
  const { pl, touch } = held(128, 4, 60, (c) => c.add(GATE_LAND, 128, 0, 80, 0, 1, 2, 2, 2), 8 * 30);
  expect([pl.done, pl.now.body.grounded]).toEqual([true, true]);
  expect(touch).toBeLessThan(3);
});

test("a search finds the way through the one gap in a wall, and none where it is shut", () => {
  expect(findWay(w, 50, 4, 225, 50, 4, 255, p.radius, p.height, 1.5)).toBe(true);
  // From well off to the side of the gap: it crosses the wall in the gap.
  expect(findWay(w, 30, 4, 225, 70, 4, 255, p.radius, p.height, 1.5)).toBe(true);
  let crossed = NaN;
  for (let i = 1; i < way.n; i++) if ((way.z[i - 1]! - 240) * (way.z[i]! - 240) <= 0) crossed = way.x[i]!;
  expect(Math.abs(crossed - 50.5)).toBeLessThan(2);
  // Into a shut room there is none.
  expect(findWay(w, 170, 4, 40, 180, 1, 40, p.radius, p.height, 1)).toBe(false);
});

/** A fight as the guide reads it: the suit at (0, h, 0) going `v` m/s along +x with `spare` reserve units to boost, the other `gap` m behind it (a flight) or ahead (a chase). */
function fightIn(craft: SuitCraft, v: number, h: number, spare: number, gap: number, flee = true): GuideIn {
  const g = new GuideIn();
  Object.assign(g, { x: 0, y: h + p.height / 2, z: 0, vx: v, yaw: Math.PI / 2, h, coasts: v > 0, boosts: true, left: spare + 6000, spare });
  Object.assign(g, { ox: flee ? -gap : gap, oy: h + p.height / 2, oz: 0, ovx: flee ? 16.5 : 0, top: 16.5, accel: 12, flies: true, reach: 3, radius: flee ? 40 : 2 });
  g.viewRate = craft.fastTurn;
  return g;
}

test("the guide prices a hover from a fast pursuer as caught and a boost or a glide away as not", () => {
  const craft = new SuitCraft(p), guide = craft.guide;
  const hover = guide.flee(fightIn(craft, craft.env.hover, 30, 0, 28));
  expect(guideOut.caught).toBe(true);
  const boost = guide.flee(fightIn(craft, craft.env.boost, 30, 20000, 28));
  expect(guideOut.caught).toBe(false);
  const glide = guide.flee(fightIn(craft, 18, 30, 0, 28));
  expect(guideOut.caught).toBe(false);
  expect(boost).toBeLessThan(hover);
  expect(glide).toBeLessThan(hover);
  // Low, the same glide runs out of height and is caught; higher, it gets away sooner.
  expect(guide.flee(fightIn(craft, 18, 4, 0, 28))).toBeGreaterThan(glide);
  expect(guide.flee(fightIn(craft, 18, 60, 0, 28))).toBeLessThanOrEqual(glide);
});

test("the guide's chase is quicker headed at its body, and slower short of reserve", () => {
  const craft = new SuitCraft(p), guide = craft.guide;
  const at = guide.chase(fightIn(craft, 20, 20, 40000, 60, false)), away = guide.chase(fightIn(craft, -20, 20, 40000, 60, false));
  expect(at).toBeLessThan(away);
  expect(at).toBeGreaterThan(60 / craft.env.boostSpeed[0]!);
  expect(guide.chase(fightIn(craft, 0, 20, 0, 60, false))).toBeGreaterThan(guide.chase(fightIn(craft, 0, 20, 40000, 60, false)));
});

test("a guide costs a few microseconds a call", () => {
  const craft = new SuitCraft(p), guide = craft.guide, g = fightIn(craft, 18, 30, 10000, 20);
  let sum = 0;
  const t0 = performance.now();
  for (let i = 0; i < 2000; i++) sum += guide.flee(g) + guide.chase(g);
  expect(sum).toBeGreaterThan(0);
  expect(((performance.now() - t0) * 1000) / 4000).toBeLessThan(50);
});

test("seen at the swap, a pteranodon closing from behind is fled on the boost, not a hover", () => {
  const craft = new SuitCraft(p), c = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel, Infinity, craft.fast, craft.fastAccel, craft.fastTurn);
  c.add(GATE_FLEE, 100, 30, 128, 0, 1, 2, 2, 40);
  c.move(0, 100, 30, 128, 6, 0, 0);
  Object.assign(c, { pursuerTop: 16.5, pursuerAccel: 12, pursuerReach: 3, pursuerFlies: true });
  const pl = new Pilot(craft, c, p.radius, p.height), b = new Body();
  Object.assign(b, { x: 128, y: 29, z: 128, vx: 18, yaw: 16384, jetGear: JET_FULL_SUIT, jetSpent: JET_CAPACITY / 2, jetCoast: JET_COAST_EARNED });
  pl.now.body.copy(b);
  pl.tick(w, 0, new Crowd(), new Budget());
  expect(pl.hand).toBe(BOOST);
  expect(pl.scores[HOLD]!).toBeGreaterThan(pl.scores[BOOST]! + 1);
  expect(pl.scores[COAST]!).toBeLessThan(pl.scores[HOLD]!);
  // A course with no guide for its fight (a suited pursuer, a chase the guide is off for) scores it by its toGo, as before.
  c.guide = false;
  expect(craft.value(w, pl.now, c, 0, 0.8, new Aim())).toBeNaN();
  expect(craft.value(w, pl.now, new Course().fit(p.radius, p.height, 10, 4, 18).clear(), 0, 0.8, new Aim())).toBeNaN();
  c.kind[0] = GATE_CATCH;
  c.radius[0] = 2;
  c.guide = true;
  expect(craft.value(w, pl.now, c, 0, 0.8, new Aim())).toBeGreaterThan(0);
});

test("a new target needs a catch even after the pilot finished its old course", () => {
  const { pilot: pl } = pilot();
  pl.tick(w, 0, new Crowd(), new Budget());
  pl.gate = pl.course.n;
  expect(pl.done).toBe(true);
  pl.course.clear().add(GATE_CATCH, 105, 10, 148);
  expect(pl.done).toBe(false);
  pl.tick(w, 1, new Crowd(), new Budget());
  expect(pl.gate).toBe(0);
  expect(pl.done).toBe(false);
});
