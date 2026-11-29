import { expect, spyOn, test } from "bun:test";
import { AgentFlightPilot } from "../../agent/flight-pilot.ts";
import { ClientSession, RemoteSample } from "../../client/core/session.ts";
import { CUE_DEAD } from "../../shared/anim/pose.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { Pilot } from "../../shared/flight/pilot.ts";
import { TAU } from "../../shared/math/scalar.ts";
import { LoopbackNet } from "../../shared/net/loopback.ts";
import { JET_FULL_SUIT, stepBody } from "../../shared/sim/character.ts";
import { stepVehicleBody } from "../../shared/sim/vehicle-body.ts";
import { flatWorld } from "../fixtures/world.ts";

function flight() {
  const w = flatWorld(4);
  const s = new ClientSession(new LoopbackNet().connect(), { registry: w.reg, name: "Pilot", key: new Uint8Array(16), resolveMap: () => null });
  s.world = { ...w, mapId: "test:flat", far: { cells: s.far, complete: () => true } };
  s.own.x = s.own.z = 64;
  s.own.grounded = true;
  const remote = new RemoteSample();
  const fly = new AgentFlightPilot(s, remote);
  return { w, s, fly, remote };
}

test("the suit climbs toward a hover and lands with the player's movement keys", () => {
  const { w, s, fly } = flight(), b = s.own;
  b.kind = w.kind("core:survivor");
  expect(fly.step("suit", 64, 9, 76, 1)).toBeNull();
  b.jetGear = JET_FULL_SUIT;
  const move = w.reg.move[b.kind]!;
  let rose = false, landed = false;
  for (let i = 0; i < 600; i++) {
    const k = fly.step("suit", 64, rose ? 0 : 9, 76, 1, rose)!;
    const units = 65536 / TAU;
    stepBody(w, b, Math.round(k.moveX * 127), Math.round(k.moveZ * 127), Math.round(k.yaw * units), Math.round(k.pitch * units), k.buttons, move, TICK_DT);
    s.simTick++;
    if (b.y > 6 && Math.abs(b.z - 76) < 3) rose = true;
    if (rose && b.grounded && Math.hypot(b.x - 64, b.z - 76) < 1.5) {
      landed = true;
      break;
    }
  }
  expect(rose).toBe(true);
  expect(landed).toBe(true);
});

test("extra frames between physics ticks leave a helicopter's keys unchanged", () => {
  const { w, s, fly } = flight(), b = s.own;
  s.driving = 1;
  b.kind = w.kind("core:helicopter");
  const def = w.reg.vehicle[b.kind]!;
  if (def.movement !== "rotor") throw new Error("missing helicopter");
  b.vehicle = true;
  b.fuel = def.spec.fuelCapacity;
  b.vehicleRotorRpm = def.spec.rotorRpm;
  b.vehicleEngineOn = true;
  b.vehicleEngineCondition = b.vehicleRotorCondition = 1;
  b.vehicleCollective = def.spec.mass / def.spec.liftMass;
  b.y = 15;
  b.grounded = false;
  let arrived = false;
  for (let i = 0; i < 600; i++) {
    const k = { ...fly.step("rotor", 75, 18, 90, 1)! };
    expect(fly.step("rotor", 75, 18, 90, 1)).toEqual(k);
    stepVehicleBody(w, b, Math.round(k.moveX * 127), Math.round(k.moveZ * 127), k.buttons, def);
    s.simTick++;
    if (Math.hypot(b.x - 75, b.y - 18, b.z - 90) < 2 && Math.hypot(b.vx, b.vy, b.vz) < 1.5) {
      arrived = true;
      break;
    }
  }
  expect(arrived).toBe(true);
});

test("a ridden flyer plans against traffic it can see and measures its velocity", () => {
  const { w, s, fly, remote } = flight();
  s.driving = 1;
  s.own.kind = w.kind("core:pteranodon");
  remote.count = 4;
  remote.id.set([s.driving, 2, 3, 4]);
  remote.kind.fill(w.kind("core:survivor"), 0, 4);
  remote.x.fill(65, 0, 4);
  remote.z.fill(70, 0, 4);
  remote.cue[2] = CUE_DEAD;
  remote.seat[3] = s.driving + 1;
  const decide = spyOn(Pilot.prototype, "tick");
  const step = () => {
    remote.tick = ++s.simTick;
    fly.step("creature", 64, 12, 88, 2);
    return decide.mock.calls.at(-1)![2];
  };
  try {
    expect(step().n).toBe(1);
    remote.x[1] += 0.5;
    expect(step().vx[0]).toBeCloseTo(15);
    const budget = decide.mock.calls.at(-1)![3];
    expect(budget.steps).toBeGreaterThan(0);
    expect(budget.left).toBeGreaterThanOrEqual(0);
    remote.gen[1]++;
    remote.x[1] += 9;
    expect(step().vx[0]).toBe(0);
    remote.count = 0;
    expect(step().n).toBe(0);
  } finally {
    decide.mockRestore();
  }
});
