import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { Body, BTN_BRAKE, BTN_JUMP, BTN_PRIMARY, BTN_SPRINT, MODE_FLYER, MODE_WALK } from "../../shared/sim/character.ts";
import { stepSoar, soarBlow } from "../../shared/sim/soar-late.ts";
import { ACT_COOL, ACT_HOLD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { SOAR_GLIDE, soarPitch } from "../../shared/sim/soar.ts";
import { flatWorld } from "../fixtures/world.ts";

function approach(y = 70, speed = 17) {
  const w = flatWorld(8), kind = w.kind("core:griffin");
  const p = w.reg.tamedMove[kind]!, c = w.reg.groundActions[kind]!, s = c.soar!;
  const b = Object.assign(new Body(), { kind, x: 240, z: 100, y, vz: speed, mode: MODE_FLYER });
  function run(ticks: number, degrees: number, keys = 0, forward = 127, fly = true): void {
    for (let i = 0; i < ticks; i++) {
      stepSoar(w, b, 0, forward, 0, Math.round(degrees * 65536 / 360),
        keys | (fly ? BTN_JUMP : 0), 0, p, c, 1 / TICK_RATE, true, false);
    }
  }
  return { b, c, p, s, run, speed: () => Math.hypot(b.vx, b.vy, b.vz) };
}

test("an open-wing descent earns more speed than a matching climb costs", () => {
  const { b, s, run, speed } = approach();
  const start = speed();
  run(54, -47);
  const peak = speed();
  expect(peak).toBeGreaterThan(start + 8);
  expect(peak).toBeLessThanOrEqual(s.stoop.top + 0.001);
  expect(b.creatureMode).toBe(SOAR_GLIDE);
  run(54, 47, 0, 0);
  expect(b.vy).toBeGreaterThan(10);
  expect(speed()).toBeLessThan(peak);
  expect(speed()).toBeGreaterThan(start + 1);
  expect(b.mode).toBe(MODE_FLYER);
});

test("a vertical swoop can rake through the pull-out without slamming, braking or touching down", () => {
  const { b, c, run, s, speed } = approach(15, 26);
  b.vz = 0;
  b.vy = -26;
  run(4, -90, BTN_SPRINT);
  expect(b.act).toBe(ACT_HOLD);
  run(1, -90, BTN_PRIMARY | BTN_SPRINT);
  const start = b.creaturePower;
  expect(b.act).toBe(ACT_SWING);
  run(s.swoop.lands, -90, BTN_SPRINT);
  const strike = b.creaturePower;
  expect(strike).toBeGreaterThan(start);
  const blow = soarBlow(c, b.act, true, b.creatureSide, strike)!;
  expect(blow.both).toBe(true);
  expect(blow.attack.damage * blow.power).toBeGreaterThan(s.rake.damage);
  expect(blow.attack.damage * blow.power).toBeLessThanOrEqual(s.swoop.damage);
  run(s.swoop.through - s.swoop.lands, -90, BTN_SPRINT);
  expect(b.creaturePower).toBe(strike);
  expect(b.y).toBeGreaterThan(0.2);
  expect(b.y).toBeLessThan(2.5);
  expect(speed()).toBeGreaterThan(26);
  expect(b.vz).toBeGreaterThan(20);
  run(42, 25);
  expect(b.mode).toBe(MODE_FLYER);
  expect(b.vy).toBeGreaterThan(0);
});

test("aiming down at the floor cannot farm dive speed, and brake and landing still work", () => {
  const { b, run, speed } = approach(.24, 20);
  run(45, -65);
  expect(speed()).toBeLessThanOrEqual(20.01);
  expect(b.mode).toBe(MODE_FLYER);
  run(50, 0, BTN_BRAKE);
  expect(speed()).toBeCloseTo(0, 3);
  run(100, 0, 0, 0, false);
  expect(b.mode).toBe(MODE_WALK);
});

test("an unbroken sprint dive still slams and opening the wings clears the ground", () => {
  for (const recover of [true, false]) {
    const { b, run } = approach(12, 27);
    b.vy = -27;
    b.vz = 0;
    run(3, -90, BTN_SPRINT);
    run(16, recover ? 17 : -90, BTN_SPRINT);
    expect(b.mode).toBe(recover ? MODE_FLYER : MODE_WALK);
    expect(b.act).toBe(ACT_COOL);
    if (recover) expect(b.y).toBeGreaterThan(.2);
    else expect(b.creaturePower).toBeGreaterThan(0);
  }
});

test("a rider can look down before the climbing body tips into a dive", () => {
  const { b, run, speed } = approach(65, 15);
  b.vy = 15;
  const start = speed();
  run(1, -70, BTN_SPRINT);
  expect(b.act).toBe(ACT_HOLD);
  expect(soarPitch(b, -12743)).toBeGreaterThan(0);
  expect(speed()).toBeLessThanOrEqual(start + 0.01);
  run(32, -70, BTN_SPRINT);
  expect(soarPitch(b, -12743)).toBeLessThan(-8000);
  expect(speed()).toBeGreaterThan(start + 1);
});
