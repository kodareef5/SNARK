// The skateboard ridden by the pilot (shared/flight/skate.ts) with a player's keys through the board's own step, on flat
// ground: the reflex alone holds a line, the look-ahead pops a kerb and stops at a point, and none of it bails.

import { expect, test } from "bun:test";
import { BOARD } from "../../content/vehicles/skateboard.ts";
import { Course, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { CARVE, SkateCraft, landingSpeed, lipAhead, skateMet } from "../../shared/flight/skate.ts";
import { measureSkate } from "../../shared/flight/skate-measure.ts";
import { SKATE_ROWS } from "../../shared/sim/skate-params.ts";
import { isSkateboard } from "../../shared/sim/vehicle.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { Body } from "../../shared/sim/character.ts";
import { BAIL, BOARD_ON } from "../../shared/sim/skate-state.ts";
import { stepVehicleBody, vehicleStep } from "../../shared/sim/vehicle-body.ts";
import { hitKind } from "../../shared/world/bends.ts";
import { castWorld, HIT_NONE, rayHit } from "../../shared/world/ray.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry, flatWorld, type TestWorld } from "../fixtures/world.ts";

const reg = coreRegistry();
/** The content's board as the pilot measures it. */
const env = measureSkate(BOARD, reg, reg.parts);

/** A board on whatever is under (x, z), heading +z at `speed`. */
function board(w: TestWorld, x: number, z: number, speed: number): Body {
  const b = new Body();
  b.x = x; b.z = z;
  b.y = castWorld(w, x, 3, z, 0, -1, 0, 6, true) !== HIT_NONE ? 3 - rayHit.t + 0.002 : 0;
  b.grounded = true;
  b.vz = speed;
  return b;
}

/** Rides `b` by a pilot on `course` for up to `ticks`: what it met, its mean speed, and the bails. */
function ride(w: TestWorld, b: Body, course: (c: Course) => void, ticks: number, only = -1) {
  const craft = new SkateCraft(env, w);
  const c = new Course().fit(env.riderR, env.riderH, craft.cruise, craft.climb, craft.accel);
  course(c);
  c.faceAlong(b.x, b.z);
  const pilot = new Pilot(craft, c, env.riderR, env.riderH);
  pilot.only = only;
  pilot.prices = { ...pilot.prices, every: 3 };
  pilot.now.body.copy(b);
  const now = pilot.now.body, before = new Body(), budget = new Budget(), crowd = new Crowd();
  let bails = 0, speed = 0, t = 0;
  for (; t < ticks && !pilot.done; t++) {
    budget.left = 600;
    before.copy(now);
    const keys = pilot.tick(w, t, crowd, budget);
    const was = now.skate?.move ?? 0;
    stepVehicleBody(w, now, keys.moveX, keys.moveZ, keys.buttons, BOARD);
    pilot.struck(craft.after(pilot.now, keys, was, vehicleStep.impactSpeed));
    if (now.skate!.move === BAIL && was !== BAIL) bails++;
    speed += Math.hypot(now.vx, now.vz);
  }
  return { pilot, bails, speed: speed / Math.max(1, t), ticks: t, body: now };
}

test("the reflex alone holds a line of gates at speed without a bail", () => {
  const w = flatWorld(4);
  const r = ride(w, board(w, 128, 20, 6), (c) => {
    for (const [x, z] of [[129.5, 50], [127, 80], [128.5, 110], [128, 140]]) c.add(GATE_PASS, x, 0.9, z, 0, 1, 1.5, 1.6);
  }, 600, CARVE);
  expect(r.pilot.done).toBe(true);
  expect(r.bails).toBe(0);
  expect(r.pilot.counts.hits).toBe(0);
  expect(r.speed).toBeGreaterThan(7.8);
});

test("the look-ahead pops kerbs across the way and keeps its speed", () => {
  const w = flatWorld(4), kerb = w.kind(hitKind(false, 2, 8));
  for (const z of [45, 66]) for (let x = 112; x <= 144; x += 8) w.structs.add(kerb, x, w.reg.halfY[kerb]!, z, 0, 0, 10000);
  const r = ride(w, board(w, 128, 20, 6), (c) => c.add(GATE_PASS, 128, 0.9, 90, 0, 1, 2, 1.6), 600);
  expect(r.pilot.done).toBe(true);
  expect(r.bails).toBe(0);
  expect(r.pilot.counts.hits).toBe(0);
  expect(r.speed).toBeGreaterThan(7);
});

test("the reflex alone rolls into a kerb and stops dead", () => {
  const w = flatWorld(4), kerb = w.kind(hitKind(false, 2, 8));
  for (let x = 112; x <= 144; x += 8) w.structs.add(kerb, x, w.reg.halfY[kerb]!, 45, 0, 0, 10000);
  const r = ride(w, board(w, 128, 20, 6), (c) => c.add(GATE_PASS, 128, 0.9, 90, 0, 1, 2, 1.6), 300, CARVE);
  expect(r.pilot.done).toBe(false);
  expect(r.pilot.counts.hits).toBeGreaterThan(0);
});

test("the look-ahead stops at a point off to the side", () => {
  const w = flatWorld(4);
  const r = ride(w, board(w, 128, 20, 7), (c) => c.add(GATE_STOP, 134, 0.9, 55, 0, 1, 2, 2, 1.5), 400);
  expect(r.pilot.done).toBe(true);
  expect(r.bails).toBe(0);
  expect(Math.hypot(r.body.x - 134, r.body.z - 55)).toBeLessThan(1.6);
  expect(Math.hypot(r.body.vx, r.body.vz)).toBeLessThan(1.5);
});

test("a lip is seen ahead of a drop and of a kerb, not on flat ground", () => {
  const w = flatWorld(4), kerb = w.kind(hitKind(false, 2, 8)), deck = w.kind("core:foundation");
  expect(lipAhead(w, env, board(w, 128, 20, 6))).toBe(false);
  // Its face 1.15 m ahead: where a tap's pop clears it from at 6 m/s.
  w.structs.add(kerb, 128, w.reg.halfY[kerb]!, 22.15, 0, 0, 10000);
  expect(lipAhead(w, env, board(w, 128, 20, 6))).toBe(true);
  w.structs.add(deck, 64, 0.15, 64, 0, 0, 10000);
  expect(lipAhead(w, env, board(w, 64, 64.6, 6))).toBe(false);
  expect(lipAhead(w, env, board(w, 64, 64.95, 6))).toBe(true);
});

test("a fall of three metres lands too hard, one of one does not", () => {
  const w = flatWorld(2), b = new Body();
  b.x = 64; b.z = 64; b.y = 3;
  expect(landingSpeed(w, b, env.gravity)).toBeGreaterThan(env.landingBails);
  b.y = 1;
  expect(landingSpeed(w, b, env.gravity)).toBeLessThan(env.landingBails);
});

test("a tick that stops the board dead is a contact, braking is not", () => {
  const a = new Body(), b = new Body();
  a.grounded = b.grounded = true;
  a.vz = 6; b.vz = 0;
  const graze = new SkateCraft(env, flatWorld(2)).graze;
  expect(skateMet(a, b, graze)).toBe(6);
  b.vz = 6 - Math.max(...env.braking) / 30;
  expect(skateMet(a, b, graze)).toBe(0);
});

test("a board with a slower push and weaker brakes is measured so", () => {
  const slow = measureSkate({ ...BOARD, spec: { ...BOARD.spec, acceleration: 2.8, maxForward: 6.5, maxSteer: 0.34, brake: 5 } }, reg, reg.parts);
  expect(slow.cruise[0]).toBeLessThan(env.cruise[0]! - 1.5);
  expect(slow.braking[0]).toBeLessThan(env.braking[0]! - 1.5);
  expect(slow.riderR).toBe(env.riderR);
});

test("the skate cheat rides a board with a rider to where the admin looks", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(4)) });
  try {
    const s = h.join("ada");
    h.run(500);
    h.say(s, "enablecheats");
    const e = h.ent(s), ents = h.world.ents;
    h.pilots[0]!.yaw = 0;
    h.pilots[0]!.pitch = -Math.atan2(1.6, 25);
    h.run(200);
    const said = h.say(s, "skate").join(" ");
    expect(said).toContain("a board and its rider");
    const skater = [...h.host.skating.report().list][0]!;
    h.run(10_000);
    const board = skater.board, x = ents.x[e]!, z = ents.z[e]! + 25;
    expect(Math.hypot(ents.x[board]! - x, ents.z[board]! - z)).toBeLessThan(3.5);
    expect(Math.hypot(ents.vx[board]!, ents.vz[board]!)).toBeLessThan(1.5);
    expect(h.host.skating.get(board)!.bails).toBe(0);
    expect(h.say(s, "skate stop").join(" ")).toContain("rolls to a stop");
    expect(h.host.skating.count).toBe(0);
  } finally {
    h.host.shutdown();
  }
});

test("skate show goes round a circuit stringing tricks until skate stop", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(4)) });
  try {
    const s = h.join("ada");
    h.run(500);
    h.say(s, "enablecheats");
    h.pilots[0]!.yaw = 0;
    h.pilots[0]!.pitch = -Math.atan2(1.6, 25);
    h.run(200);
    expect(h.say(s, "skate show").join(" ")).toContain("circuit");
    const sk = h.host.skating.get(h.host.skating.report().list[0]!.board)!, ents = h.world.ents;
    let laps = 0, gate = 0, still = 0, longest = 0;
    for (let k = 0; k < 600; k++) {
      h.run(100);
      if (sk.pilot.gate < gate) laps++;
      gate = sk.pilot.gate;
      const riding = sk.pilot.now.body.skate?.move !== BOARD_ON;
      still = riding && Math.hypot(ents.vx[sk.board]!, ents.vz[sk.board]!) < 0.5 ? still + 1 : 0;
      longest = Math.max(longest, still);
    }
    expect(laps).toBeGreaterThanOrEqual(2);
    expect(longest).toBeLessThan(10);
    expect(sk.bails).toBe(0);
    expect(sk.pilot.now.body.skate!.count + sk.pilot.now.body.skate!.banks).toBeGreaterThan(3);
    expect(h.say(s, "skate stop").join(" ")).toContain("rolls to a stop");
  } finally {
    h.host.shutdown();
  }
});

test("FlightSkateStepsPerTick caps the riding's look-ahead steps a tick", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(4)) });
  try {
    const s = h.join("ada");
    h.run(500);
    h.say(s, "enablecheats");
    h.host.rules.assign("FlightSkateStepsPerTick", "120", "console");
    h.pilots[0]!.pitch = -Math.atan2(1.6, 30);
    h.run(200);
    h.say(s, "skate");
    let most = 0, steps = 0;
    for (let t = 0; t < 120; t++) {
      h.run(1000 / 30);
      const r = h.host.skating.report();
      most = Math.max(most, r.lastSteps);
      steps = r.steps;
    }
    expect(steps).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(120);
  } finally {
    h.host.shutdown();
  }
});

test("live board tuning reaches prediction and a pilot already riding its course", () => {
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(flatMap(4)) });
  try {
    const s = h.join("ada");
    h.run(500);
    h.say(s, "enablecheats");
    h.pilots[0]!.pitch = -Math.atan2(1.6, 25);
    h.run(200);
    h.say(s, "skate");
    const rider = h.host.skating.get(h.host.skating.report().list[0]!.board)!;
    const old = rider.craft.manoeuvres[0]!.horizon, course = rider.course;
    const values = { push: 1.25, popLow: 5, popHigh: 7, gravity: 12, spin: 25, turn: 2 };
    // Each by its name, as an admin types it.
    expect(SKATE_ROWS.map((row) => row.name)).toEqual(["SkatePushMultiplier", "SkatePopLow", "SkatePopHigh", "SkateGravity", "SkateSpinRate", "SkateTurnRate"]);
    for (const row of SKATE_ROWS) {
      expect(rowOf(row.name)).toMatchObject({ live: true, public: true, def: row.def });
      expect(h.host.setSetting(row.name, String(values[row.key]))).toBe("");
    }
    h.run(500);
    const kind = s.registry.index.get(BOARD.id)!, def = s.registry.vehicle[kind];
    expect(isSkateboard(def) && def.skate).toEqual(values);
    expect(rider.craft.def.skate).toEqual(values);
    expect(rider.craft.env.gravity).toBeCloseTo(values.gravity, 3);
    expect(rider.craft.manoeuvres[0]!.horizon).toBeGreaterThan(old);
    expect(rider.course).toBe(course);
  } finally { h.host.shutdown(); }
});
