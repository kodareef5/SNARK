// The helicopter's model for the look-ahead (shared/flight/heli-model.ts) and what it meets (shared/flight/heli-near.ts):
// measured from the real rotor step, it flies as that step does, and meets posts, pads and the ground as it does.

import { expect, test } from "bun:test";
import { HELICOPTER as spec, HELICOPTER_VEHICLE as def } from "../../content/vehicles/helicopter.ts";
import { HeliModelCraft, HeliState, heliKeys } from "../../shared/flight/heli.ts";
import { HeliBody, heliModel, loadModel, measureModel, stepModel, type ModelStep } from "../../shared/flight/heli-model.ts";
import { HeliNear, heliShapes } from "../../shared/flight/heli-near.ts";
import { Rng } from "../../shared/rng.ts";
import { createHelicopter, stepHelicopter, type HelicopterInput, type HelicopterWorld } from "../../shared/sim/helicopter.ts";
import { HURT_IMPACT, HURT_LANDING } from "../../server/urban.ts";
import { flatMap } from "../fixtures/map.ts";
import { lab } from "../../tools/decide/world.ts";

const SKY: HelicopterWorld = { support: () => null, blocked: () => null, waterTop: () => -Infinity };
const out = (): ModelStep => ({ blocked: null, impactSpeed: 0, rotorHit: false, landSpeed: 0 });

test("the model is measured from the physics of the definition it is given", () => {
  const m = heliModel(def);
  expect(m.gravity).toBeCloseTo(spec.gravity, 1);
  expect(m.lift / m.gravity).toBeCloseTo(spec.liftMass / spec.mass, 2);
  expect(m.climb).toBeCloseTo(spec.climbSpeed, 1);
  expect(m.pitch).toBeCloseTo(spec.pitchAngle, 2);
  // A server's tuning is measured as it is: a gentler cyclic tilts less, a heavier body lifts less a unit of collective.
  const tuned = measureModel({ ...def, spec: { ...spec, pitchAngle: 0.22, mass: spec.mass * 1.25 } });
  expect(tuned.pitch).toBeCloseTo(0.22, 2);
  expect(tuned.lift).toBeLessThan(m.lift * 0.85);
});

test("in open air the model ends within half a metre of the real step after a look of random keys", () => {
  const m = heliModel(def), rng = new Rng(9), errors: number[] = [];
  const keys = (): HelicopterInput => ({ right: rng.range(-1, 1), forward: rng.range(-1, 1), yaw: rng.range(-1, 1), climb: rng.range(-1, 1), brake: false, cruise: rng.int(3) === 0, direct: false, pilot: true });
  for (let n = 0; n < 60; n++) {
    const s = createHelicopter(spec, 0, 500, 0);
    s.grounded = false; s.engineOn = true; s.rotorRpm = spec.rotorRpm; s.collective = spec.mass / spec.liftMass;
    let k = keys();
    for (let t = 0; t < 150; t++) {
      if (t % 20 === 0) k = keys();
      stepHelicopter(s, k, def, SKY);
    }
    const b = new HeliBody(), o = out();
    loadModel(b, s);
    for (let t = 0; t < 45; t++) {
      if (t % 15 === 0) k = keys();
      stepHelicopter(s, k, def, SKY);
      stepModel(m, b, k, null, o);
    }
    errors.push(Math.hypot(b.x - s.x, b.y - s.y, b.z - s.z));
  }
  errors.sort((a, b) => a - b);
  expect(errors[30]!).toBeLessThan(0.3);
  expect(errors[59]!).toBeLessThan(1);
});

const world = lab(flatMap(6), 1), w = world.world;
const craft = new HeliModelCraft(def, { impact: HURT_IMPACT, landing: HURT_LANDING });

/** A model state `y` over the flat ground at (x, z), level, rotor at speed, moving at (vx, vy, vz). */
function at(x: number, y: number, z: number, vx = 0, vy = 0, vz = 0): HeliState {
  const s = craft.state(), f = s.full;
  Object.assign(f, createHelicopter(spec, x, w.hf.heightAt(x, z) + y, z));
  f.grounded = y <= 0; f.engineOn = true; f.rotorRpm = spec.rotorRpm; f.collective = spec.mass / spec.liftMass; f.vx = vx; f.vy = vy; f.vz = vz;
  loadModel(s.body, f);
  return s;
}

test("the model's rotor strikes a post beside it that its cabin would pass", () => {
  const kind = w.reg.index.get("core:pillar")!, g = w.hf.heightAt(100, 100);
  for (let y = 3; y < 20; y += 6) w.structs.add(kind, 100, g + y, 100, 0, 0, 10000);
  const s = at(96, 6, 90, 0, 0, 10), keys = heliKeys();
  let hit = 0;
  for (let t = 0; t < 60 && hit === 0; t++) hit = craft.step(w, s, keys);
  expect(hit).toBeGreaterThan(1);
  // Far enough off, it flies by.
  const clear = at(92, 6, 90, 0, 0, 10);
  hit = 0;
  for (let t = 0; t < 60 && hit === 0; t++) hit = craft.step(w, clear, keys);
  expect(hit).toBe(0);
});

test("the model sets down level on a pad's top, and a tilted touchdown strikes by a skid", () => {
  const kind = w.reg.index.get("core:block")!, g = w.hf.heightAt(200, 200);
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) w.structs.add(kind, 200 + 2 * i, g + 1, 200 + 2 * j, 0, 0, 10000);
  const s = at(200, 2.5, 200), keys = heliKeys();
  s.landing = true;
  keys.climb = -0.15;
  let hit = 0;
  for (let t = 0; t < 120 && !s.body.grounded; t++) hit = Math.max(hit, craft.step(w, s, keys));
  expect(s.body.grounded).toBe(true);
  expect(s.body.y).toBeCloseTo(g + 2, 2);
  expect(hit).toBe(0);
  // Nose up as it comes down: the tail's skid meets the pad first.
  const t = at(200, 2.4, 200);
  t.landing = true;
  t.body.qx = Math.sin(0.06);
  t.body.qw = Math.cos(0.06);
  t.body.vy = -1;
  const o = out(), near = new HeliNear(heliShapes(def));
  near.ensure(w, t.body.x, t.body.y, t.body.z, 0, 0);
  const m = heliModel(def), flat = heliKeys();
  flat.forward = -0.35;
  flat.climb = -0.3;
  for (let k = 0; k < 40 && o.blocked === null && !t.body.grounded; k++) stepModel(m, t.body, flat, near, o);
  expect(o.blocked).toBe("ground");
  expect(o.impactSpeed).toBeGreaterThan(0.5);
});
