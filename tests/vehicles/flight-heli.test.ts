// The helicopter flown by the pilot (shared/flight/heli.ts): its reflex, a look-ahead step against the game's, a course
// flown on the lab's world through the server's driver path (server/flight-heli.ts), and the carrier's autopilot as it was.

import { expect, test } from "bun:test";
import { HELICOPTER as spec, HELICOPTER_VEHICLE as def } from "../../content/vehicles/helicopter.ts";
import { autopilot } from "../../server/air-carrier.ts";
import { heliFlight } from "../../server/flight-heli.ts";
import { GATE_LAND, GATE_PASS } from "../../shared/flight/course.ts";
import { Ref } from "../../shared/flight/craft.ts";
import { gatePace, HeliCraft, heliCourse, HeliState, heliKeys } from "../../shared/flight/heli.ts";
import { BOLD, TIMID } from "../../shared/flight/traits.ts";
import { HURT_IMPACT, HURT_LANDING } from "../../server/urban.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { Rng } from "../../shared/rng.ts";
import { Body } from "../../shared/sim/character.ts";
import type { HelicopterInput } from "../../shared/sim/helicopter.ts";
import { stepRotorBody } from "../../shared/sim/vehicle-body.ts";
import { storeState } from "../../shared/sim/vehicle-state.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { lab } from "../../tools/decide/world.ts";
import { heliAt } from "../../tools/flight/heli-lab.ts";
import { slalomFlight } from "../../server/commands/flight-heli.ts";
import { helicopterAirspace } from "../../shared/world/helicopter.ts";
import { wallZ } from "../fixtures/decide-scenes.ts";

const craft = new HeliCraft(def, { impact: HURT_IMPACT, landing: HURT_LANDING });
const world = lab(flatMap(6), 1);
const w = world.world;

/** A helicopter state in the air over the lab's flat ground at `y`, rotor at speed, moving at (vx, vz). */
function aloft(y: number, vx = 0, vz = 0): HeliState {
  const s = craft.state(), b = s.full;
  b.x = 192; b.z = 60; b.y = w.hf.heightAt(192, 60) + y; b.vx = vx; b.vz = vz; b.vy = 0;
  b.qx = 0; b.qy = 0; b.qz = 0; b.qw = 1; b.yaw = 0; b.pitch = 0; b.roll = 0;
  b.yawRate = b.pitchRate = b.rollRate = 0;
  b.grounded = false; b.engineOn = true; b.rotorRpm = spec.rotorRpm; b.collective = spec.mass / spec.liftMass;
  b.rotorCondition = 1; b.engineCondition = 1; b.fuel = spec.fuelCapacity; b.payloadMass = 0;
  craft.copy(s, s);
  return s;
}

/** Steps `s` `ticks` times toward `ref` by the reflex; returns the most it struck. */
function fly(s: HeliState, ref: Ref, ticks: number): number {
  const keys = heliKeys();
  let hit = 0;
  for (let t = 0; t < ticks; t++) {
    craft.reflex(s, ref, { turn: 0 }, keys);
    hit = Math.max(hit, craft.step(w, s, keys));
  }
  return hit;
}

test("the reflex holds a hover where it is", () => {
  const s = aloft(30), y0 = s.body.y, ref = new Ref();
  expect(fly(s, ref, 150)).toBe(0);
  expect(Math.abs(s.body.y - y0)).toBeLessThan(0.05);
  expect(Math.hypot(s.body.vx, s.body.vy, s.body.vz)).toBeLessThan(0.05);
});

test("the reflex brakes from 25 m/s to a stop within 4 s, keeping its height", () => {
  const s = aloft(40, 0, 25), y0 = s.body.y, ref = new Ref();
  let stopped = -1;
  const keys = heliKeys();
  for (let t = 0; t < 180 && stopped < 0; t++) {
    craft.reflex(s, ref, { turn: 0 }, keys);
    craft.step(w, s, keys);
    if (Math.hypot(s.body.vx, s.body.vz) < 0.5) stopped = t + 1;
  }
  expect(stopped).toBeGreaterThan(0);
  expect(stopped).toBeLessThan(120);
  expect(Math.abs(s.body.y - y0)).toBeLessThan(1.5);
});

test("a copy allocates no new state and steps as the original does", () => {
  const a = aloft(20, 3, 12), b = craft.state(), keys = heliKeys();
  const body = b.body;
  craft.copy(b, a);
  expect(b.body).toBe(body);
  keys.forward = 0.4; keys.right = -0.2; keys.climb = 0.3;
  craft.step(w, a, keys);
  craft.step(w, b, keys);
  expect(b.full).toEqual(a.full);
});

test("a look-ahead step lands where the game's own rotor step puts the body", () => {
  const s = aloft(25, 6, 18), b = new Body();
  storeState(b, s.full);
  b.vehicleRotorRpm = s.full.rotorRpm; b.vehicleRotorPhase = s.full.rotorPhase; b.vehicleCollective = s.full.collective; b.vehicleRotorCondition = s.full.rotorCondition;
  const mine = craft.state();
  const keys: HelicopterInput = { ...heliKeys(), forward: 0.7, right: 0.3, yaw: -0.4, climb: 0.5, cruise: true };
  for (let t = 0; t < 60; t++) {
    craft.load(mine, b);
    craft.step(w, mine, keys);
    stepRotorBody(w, b, keys, def);
    expect([b.x, b.y, b.z, b.vx, b.vy, b.vz]).toEqual([Math.fround(mine.body.x), Math.fround(mine.body.y), Math.fround(mine.body.z), Math.fround(mine.body.vx), Math.fround(mine.body.vy), Math.fround(mine.body.vz)]);
  }
});

test("the pilot flies a gate and a landing without striking anything", () => {
  const course = heliCourse(craft.env);
  const g = w.hf.heightAt(200, 200);
  course.add(GATE_PASS, 200, g + 15, 140, 0, 1, 10, 6, 0);
  course.add(GATE_LAND, 210, g, 220, 0, 1, 2, 2, 3);
  course.faceAlong(192, 60);
  const pilot = new Pilot(craft, course, craft.env.radius, craft.env.height), budget = new Budget(), crowd = new Crowd();
  craft.copy(pilot.now, aloft(10));
  let t = 0;
  for (; t < 900 && !pilot.done; t++) {
    budget.left = 1000;
    const keys = pilot.tick(w, t, crowd, budget);
    pilot.struck(craft.step(w, pilot.now, keys));
  }
  expect(pilot.done).toBe(true);
  expect(pilot.counts.hits).toBe(0);
  expect(pilot.counts.gates).toBe(2);
});

test("the server flies a cold helicopter up and lands it on a point, unhurt", () => {
  const l = lab(flatMap(6), 2), ents = l.world.ents;
  expect(l.host.urban.autopiloted).toBeNull();
  const e = heliAt(l, 100, 0, 100, 0, false), pid = ents.pid[e]!;
  const rec = l.host.records.byPid.get(pid)!, health = rec.vitals!.at(V_HEALTH, l.world.tick);
  const f = heliFlight(l.host).fly(e)!;
  expect(l.host.urban.autopiloted).not.toBeNull();
  f.course.add(GATE_LAND, 160, l.world.hf.heightAt(160, 160), 160, 0, 1, 2, 2, 3);
  let t = 0;
  for (; t < 1200 && !f.pilot.done; t++) l.tick();
  expect(f.pilot.done).toBe(true);
  expect(f.pilot.counts.hits).toBe(0);
  expect(Math.hypot(ents.x[e]! - 160, ents.z[e]! - 160)).toBeLessThan(3);
  expect(rec.vitals!.at(V_HEALTH, l.world.tick)).toBe(health);
  // Let go, it shuts down on the ground as an empty aircraft does.
  heliFlight(l.host).stop(e);
  for (let k = 0; k < 120; k++) l.tick();
  expect(ents.vehicleEngineOn[ents.vrow[e]!]).toBe(0);
  l.host.shutdown();
});

/** The carrier's autopilot as it was before its parts moved to shared/flight/heli-autopilot.ts. */
function before(b: Body, goal: Parameters<typeof autopilot>[2], out: HelicopterInput): HelicopterInput {
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
  const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const p = spec;
  const dx = goal.x - b.x, dz = goal.z - b.z, far = Math.hypot(dx, dz);
  const brake = p.gravity * Math.tan(p.pitchAngle) * .45;
  const top = Math.min(goal.speed, p.maxForward * p.cruiseMultiplier);
  const approach = Math.min(top, Math.sqrt(2 * brake * Math.max(0, far - .3)), far * (goal.precise ? .9 : .6) + 0.0);
  const ux = far > 1e-3 ? dx / far : 0, uz = far > 1e-3 ? dz / far : 0;
  const wantX = goal.vx + ux * approach, wantZ = goal.vz + uz * approach;
  const gain = goal.precise ? 1.1 : .7;
  const ax = (wantX - b.vx) * gain, az = (wantZ - b.vz) * gain;
  const yaw = b.vehicleYaw, sn = Math.sin(yaw), cs = Math.cos(yaw);
  const along = ax * sn + az * cs, side = ax * cs - az * sn;
  const forwardGain = p.gravity * Math.tan(p.pitchAngle), sideGain = p.gravity * Math.tan(p.bankAngle);
  const fast = Math.hypot(wantX, wantZ) > p.maxForward * 1.02;
  const pitchFull = fast ? p.gravity * Math.tan(Math.atan2(Math.sin(p.pitchAngle) * p.cruiseMultiplier ** 2, Math.cos(p.pitchAngle))) : forwardGain;
  out.forward = clamp(along / pitchFull, -1, 1);
  out.right = clamp(-side / sideGain, -1, 1);
  out.cruise = fast;
  const rise = goal.y - b.y;
  const vy = clamp(rise * (goal.precise ? .9 : .6), -p.descendSpeed, p.climbSpeed);
  out.climb = clamp(vy >= 0 ? vy / p.climbSpeed : vy / p.descendSpeed, -1, 1);
  const heading = far > 40 && approach > 12 ? Math.atan2(wantX, wantZ) : goal.yaw;
  out.yaw = clamp(angle(heading - yaw) * 1.4 - b.vehicleYawRate * .6, -1, 1);
  out.brake = false; out.direct = false; out.pilot = true;
  return out;
}

test("the carrier's autopilot gives the commands it gave before", () => {
  const rng = new Rng(3), b = new Body();
  for (let i = 0; i < 5000; i++) {
    b.x = rng.range(-500, 500); b.y = rng.range(0, 200); b.z = rng.range(-500, 500); b.vx = rng.range(-50, 50); b.vz = rng.range(-50, 50);
    b.vehicleYaw = rng.range(-7, 7); b.vehicleYawRate = rng.range(-2, 2);
    const near = i % 3 === 0 ? 0.01 : 1;
    const goal = { x: rng.range(-500, 500) * near, y: rng.range(0, 200), z: rng.range(-500, 500) * near, yaw: rng.range(-4, 4), vx: rng.range(-20, 20), vz: rng.range(-20, 20), speed: rng.range(0, 60), precise: i % 2 === 0 };
    expect(autopilot(b, spec, goal, heliKeys())).toEqual(before(b, goal, heliKeys()));
  }
});

test("an admin's helislalom sends a cold helicopter up; heliland and helistop take it", () => {
  const h = new Harness({}, 1, 60, { dev: true }), s = h.join("ada");
  h.run(500);
  h.say(s, "enablecheats");
  h.say(s, "tp 256 200");
  h.run(300);
  const said = h.say(s, "helislalom 4 50").join(" ");
  expect(said).toContain("flown by the server round 3 points");
  const flown = [...heliFlight(h.host).all()];
  expect(flown.length).toBe(1);
  const f = flown[0]!, ents = h.world.ents, y0 = ents.y[f.e]!;
  expect(f.course.n).toBe(4);
  h.run(6000);
  expect(ents.y[f.e]! - y0).toBeGreaterThan(5);
  expect(h.say(s, "heliland").join(" ")).toContain("landing");
  expect([f.course.n, f.course.kind[0]]).toEqual([1, GATE_LAND]);
  expect(h.say(s, "helistop").join(" ")).toContain("let go");
  expect(heliFlight(h.host).count).toBe(0);
});

test("the envelope is read from the definition and measured from its physics", () => {
  const e = craft.env;
  expect([e.top, e.topCruise, e.climb, e.descent, e.side]).toEqual([spec.maxForward, spec.maxForward * spec.cruiseMultiplier, spec.climbSpeed, spec.descendSpeed, spec.maxSide]);
  expect(e.radius).toBe(Math.max(...def.rotors.map((r) => r.radius)));
  expect([e.hurtImpact, e.hurtLanding]).toEqual([HURT_IMPACT, HURT_LANDING]);
  // A slower, weaker helicopter is measured slower: what the pilot plans with follows the physics.
  const slow = new HeliCraft({ ...def, spec: { ...spec, maxForward: 18, climbSpeed: 4, mass: spec.mass * 1.3 } }, { impact: HURT_IMPACT, landing: HURT_LANDING }).env;
  expect([slow.top, slow.climb]).toEqual([18, 4]);
  expect(slow.accel).toBeLessThan(e.accel);
  expect(slow.braking).not.toBe(e.braking);
});

test("FlightHeliStepsPerTick caps a helicopter's look-ahead steps a tick after its first look", () => {
  const l = lab(flatMap(6), 3);
  l.host.rules.assign("FlightHeliStepsPerTick", "60", "console");
  const e = heliAt(l, 100, 12, 100, 0, true), hf = heliFlight(l.host), f = hf.fly(e)!;
  f.course.add(GATE_LAND, 220, l.world.hf.heightAt(220, 200), 200, 0, 1, 2, 2, 3);
  let before = 0, most = 0;
  for (let t = 0; t < 300; t++) {
    const looked = f.pilot.counts.decisions > 0;
    l.tick();
    const steps = hf.budget.steps - before;
    before = hf.budget.steps;
    if (looked) most = Math.max(most, steps);
  }
  expect(f.pilot.counts.decisions).toBeGreaterThan(2);
  expect(most).toBeGreaterThan(0);
  expect(most).toBeLessThanOrEqual(60);
  // The report an admin reads: steps, looks, cuts, the last tick's steps and the most in one.
  const r = hf.report();
  expect(r.steps).toBe(hf.budget.steps);
  expect(r.decisions).toBe(f.pilot.counts.decisions);
  expect(r.mostSteps).toBeGreaterThan(0);
  expect(r.mostSteps).toBeLessThanOrEqual(60);
  expect(r.lastSteps).toBeLessThanOrEqual(r.mostSteps);
  expect(r.cutCap + r.cutLane).toBeGreaterThanOrEqual(0);
  l.host.shutdown();
});

test("a bold pilot plans its gates faster than an even one, a timid one slower", () => {
  const e = craft.env;
  expect(gatePace(e)).toBe(e.top);
  expect(gatePace(e, BOLD)).toBeGreaterThan(gatePace(e));
  expect(gatePace(e, TIMID)).toBeLessThan(gatePace(e));
});

test("helislalom parks the helicopter where its rotor turns clear, and fits its points inside the map", () => {
  const l = lab(flatMap(8), 4), w = l.world;
  // A slab just where the helicopter would stand 10 m ahead, within its rotor's reach.
  wallZ(l, 252, 265, 268);
  const { flown, said } = slalomFlight(l.host, 256, 256, 0, 0, 6, 60);
  expect(flown).not.toBeNull();
  const ents = w.ents, e = flown!.e;
  expect(helicopterAirspace(w, ents.x[e]!, ents.y[e]! + 0.1, ents.z[e]!, 0, def)).toBe(true);
  expect(Math.hypot(ents.x[e]! - 252, ents.z[e]! - 266.5)).toBeGreaterThan(def.rotors[0]!.radius + 1);
  // From the middle of an 8-chunk map, 60 m apart would run off it: the points are drawn closer and it says so.
  expect(said).toContain("would run off the map");
  const c = flown!.course;
  for (let i = 0; i < c.n; i++) expect(c.gz[i]!).toBeLessThan(w.hf.sizeZ - 30);
  l.host.shutdown();
});
