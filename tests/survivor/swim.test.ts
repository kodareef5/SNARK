import { expect, test } from "bun:test";
import { TICK_DT } from "../../shared/coords.ts";
import { Rng } from "../../shared/rng.ts";
import { BTN_JUMP, BTN_SPRINT, Body, MF_NO_JUMP, MF_NO_SPRINT, MF_ROOTED, MF_WINDED, MODE_SWIM, MODE_WALK, STAMINA_UNITS, stepBody, stepOut, type MoveParams } from "../../shared/sim/character.ts";
import { FIELD_DRY, OWNER_WORLD } from "../../shared/sim/field-flags.ts";
import { FIELD_LEAD, Fields, RULE_ALL } from "../../shared/sim/fields.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { PROVING_POOL, PROVING_SEA_LEVEL } from "../../shared/world/proving.ts";
import { flatWorld, provingWorld, sealedRoom, wrap, type TestWorld } from "../fixtures/world.ts";

const FWD = 127;
const NORTH = 0;
const EAST = 49152; // Faces -X, in yaw units.
const WEST = 16384; // facing +X
const DOWN = -12000;
const UP = 12000;

const survivor = (w: TestWorld): MoveParams => w.reg.move[w.kind("core:survivor")]!;

function bodyAt(w: TestWorld, x: number, z: number): Body {
  const b = new Body();
  b.x = x;
  b.z = z;
  b.y = w.hf.heightAt(x, z);
  b.grounded = true;
  return b;
}

test("a body wades in, floats, dives where it looks, surfaces, and walks out", () => {
  const w = provingWorld();
  const p = survivor(w);
  const floatY = PROVING_SEA_LEVEL - p.height * 0.75;
  const b = bodyAt(w, PROVING_POOL.x + 34, PROVING_POOL.z);
  let switches = 0;
  const step = (moveZ: number, yaw: number, pitch: number, buttons = 0): void => {
    const mode = b.mode;
    stepBody(w, b, 0, moveZ, yaw, pitch, buttons, p, TICK_DT);
    if (b.mode !== mode) switches++;
    if (!capsuleFree(w, b.x, b.y, b.z, p.radius, p.height)) throw new Error(`in solid at ${b.x}, ${b.y}, ${b.z}`);
    // A swimmer never rises above its float line unless the bottom is higher.
    // A body that has just walked in may still be a ground probe above the slope.
    if (b.mode === MODE_SWIM) expect(b.y).toBeLessThanOrEqual(Math.max(floatY, w.hf.heightAt(b.x, b.z) + 0.03) + 1e-4);
  };

  let ticks = 0;
  while (b.mode === MODE_WALK && ticks++ < 600) step(FWD, EAST, 0);
  expect(b.mode).toBe(MODE_SWIM);
  // It started to swim when the water reached about 70% of its height.
  expect(PROVING_SEA_LEVEL - b.y).toBeGreaterThan(p.height * 0.7);
  expect(PROVING_SEA_LEVEL - b.y).toBeLessThan(p.height * 0.7 + 0.15);
  expect(b.grounded).toBe(false);

  for (let i = 0; i < 150; i++) step(FWD, EAST, 0);
  expect(w.hf.heightAt(b.x, b.z)).toBeLessThan(-4);
  expect(b.y).toBeCloseTo(floatY, 3);
  expect(Math.hypot(b.vx, b.vz)).toBeCloseTo(p.swimSpeed, 3);
  expect(b.vy).toBe(0);

  // Looking down and swimming forward dives to the bottom. Letting go stays there, with no sinking and no bobbing up.
  for (let i = 0; i < 240; i++) step(FWD, EAST, DOWN);
  expect(b.y).toBeLessThan(-5);
  expect(b.y - w.hf.heightAt(b.x, b.z)).toBeLessThan(0.5);
  for (let i = 0; i < 60; i++) step(0, EAST, DOWN);
  const depth = b.y;
  for (let i = 0; i < 60; i++) step(0, EAST, 0);
  expect(b.y).toBe(depth);
  expect([b.vx, b.vy, b.vz]).toEqual([0, 0, 0]);

  // Jump rises and the surface stops it.
  for (let i = 0; i < 300; i++) step(0, EAST, 0, BTN_JUMP);
  expect(b.y).toBeCloseTo(floatY, 3);
  // Looking up cannot lift a swimmer out of the water.
  for (let i = 0; i < 60; i++) step(FWD, WEST, UP);
  expect(b.y).toBeLessThanOrEqual(floatY + 1e-4);

  ticks = 0;
  while (b.mode === MODE_SWIM && ticks++ < 900) step(FWD, WEST, 0);
  expect(b.mode).toBe(MODE_WALK);
  expect(b.grounded).toBe(true);
  for (let i = 0; i < 90; i++) step(FWD, WEST, 0);
  expect(Math.hypot(b.vx, b.vz)).toBeGreaterThan(4.2);
  expect(b.y).toBeGreaterThan(PROVING_SEA_LEVEL);
  // Two changes of mode, in and out, with no flapping at the waterline.
  expect(switches).toBe(2);
});

test("sprinting drains stamina, exhaustion ends the sprint until a quarter is back, and jumping has a price", () => {
  const w = flatWorld(8);
  const p = survivor(w);
  const b = bodyAt(w, 20, 20);
  const cap = b.staminaMax * STAMINA_UNITS;
  const speeds: number[] = [];
  let windedAt = -1;
  let recoveredAt = -1;
  for (let i = 0; i < 900; i++) {
    stepBody(w, b, 0, FWD, NORTH, 0, BTN_SPRINT, p, TICK_DT);
    speeds.push(Math.hypot(b.vx, b.vz));
    expect(Number.isInteger(b.stamina)).toBe(true);
    expect(b.stamina).toBeGreaterThanOrEqual(0);
    expect(b.stamina).toBeLessThanOrEqual(cap);
    if (windedAt < 0 && (b.mflags & MF_WINDED) !== 0) windedAt = i;
    if (windedAt >= 0 && recoveredAt < 0 && (b.mflags & MF_WINDED) === 0) recoveredAt = i;
  }
  // 100 points at 5 a second is twenty seconds of sprint.
  expect(windedAt).toBe(Math.ceil(cap / p.staminaSprint) - 1);
  expect(speeds[windedAt - 1]).toBeCloseTo(p.walkSpeed * p.sprintMul, 3);
  // Winded, the body only walks with sprint held, and recovers a quarter before it can sprint again.
  expect(speeds[windedAt + 30]).toBeCloseTo(p.walkSpeed, 3);
  expect(recoveredAt - windedAt).toBe(Math.ceil(cap / 4 / p.staminaRegen));
  expect(speeds[recoveredAt + 30]).toBeCloseTo(p.walkSpeed * p.sprintMul, 3);

  // A jump costs a fixed amount, and without that much there is no jump.
  const j = bodyAt(w, 40, 40);
  stepBody(w, j, 0, 0, 0, 0, BTN_JUMP, p, TICK_DT);
  expect(j.grounded).toBe(false);
  expect(j.stamina).toBe(cap - p.staminaJump);
  const tired = bodyAt(w, 60, 60);
  tired.stamina = p.staminaJump - p.staminaRegen - 1;
  stepBody(w, tired, 0, 0, 0, 0, BTN_JUMP, p, TICK_DT);
  expect(tired.grounded).toBe(true);
  expect(tired.y).toBe(0);
});

test("server-set modifiers change speed and stamina; restrictions stop sprinting, jumping, or moving", () => {
  const w = flatWorld(8);
  const p = survivor(w);
  const run = (set: (b: Body) => void, buttons: number): Body => {
    const b = bodyAt(w, 100, 100);
    set(b);
    for (let i = 0; i < 60; i++) stepBody(w, b, 0, FWD, NORTH, 0, buttons, p, TICK_DT);
    return b;
  };
  expect(Math.hypot(run(() => {}, 0).vz)).toBeCloseTo(p.walkSpeed, 4);
  expect(run((b) => (b.speedQ = 1500), 0).vz).toBeCloseTo(p.walkSpeed * 1.5, 4);
  expect(run((b) => (b.speedQ = 400), 0).vz).toBeCloseTo(p.walkSpeed * 0.4, 4);
  expect(run((b) => (b.mflags = MF_NO_SPRINT), BTN_SPRINT).vz).toBeCloseTo(p.walkSpeed, 4);
  const noJump = run((b) => (b.mflags = MF_NO_JUMP), BTN_JUMP);
  expect(noJump.y).toBe(0);
  expect(noJump.stamina).toBe(100 * STAMINA_UNITS);
  const rooted = run((b) => {
    b.mflags = MF_ROOTED;
    b.y = 3;
    b.grounded = false;
  }, BTN_SPRINT | BTN_JUMP);
  expect([rooted.x, rooted.z]).toEqual([100, 100]); // cannot walk
  expect(rooted.y).toBe(0); // still falls
  // A lowered cap takes the surplus at once.
  const capped = run((b) => (b.staminaMax = 40), 0);
  expect(capped.stamina).toBe(40 * STAMINA_UNITS);
});

test("landing reports how fast the body was falling; landing in water reports nothing", () => {
  const w = provingWorld();
  const p = survivor(w);
  const b = bodyAt(w, 256, 240);
  b.y = 10;
  b.grounded = false;
  let reported = 0;
  let reports = 0;
  for (let i = 0; i < 120; i++) {
    stepBody(w, b, 0, 0, 0, 0, 0, p, TICK_DT);
    if (stepOut.landSpeed > 0) {
      reported = stepOut.landSpeed;
      reports++;
    }
  }
  expect(reports).toBe(1);
  expect(b.grounded).toBe(true);
  // v = sqrt(2 g h), within one tick of gravity.
  expect(reported).toBeGreaterThan(Math.sqrt(2 * p.gravity * 10) - p.gravity * TICK_DT);
  expect(reported).toBeLessThan(Math.sqrt(2 * p.gravity * 10) + p.gravity * TICK_DT);

  const diver = bodyAt(w, PROVING_POOL.x, PROVING_POOL.z);
  diver.y = 12;
  diver.grounded = false;
  let deepest = 0;
  for (let i = 0; i < 300; i++) {
    stepBody(w, diver, 0, 0, 0, 0, 0, p, TICK_DT);
    expect(stepOut.landSpeed).toBe(0);
    deepest = Math.min(deepest, diver.y);
  }
  expect(diver.mode).toBe(MODE_SWIM);
  // The water took the speed off. It went under, but came to rest above the bottom.
  expect(deepest).toBeLessThan(PROVING_SEA_LEVEL - 2.5);
  expect([diver.vx, diver.vy, diver.vz]).toEqual([0, 0, 0]);
  expect(diver.y - w.hf.heightAt(diver.x, diver.z)).toBeGreaterThan(0.5);
});

test("fuzz: no input swims a body out of a flooded sealed room, into solid space, or above the water", () => {
  const w = flatWorld(4);
  w.hf.seaLevel = 2.6; // The whole world is under 2.6 m of water, and the room's ceiling is at 3.
  const p = survivor(w);
  const room = sealedRoom(w, 100, 100);
  const floatY = w.hf.seaLevel - p.height * 0.75;
  for (let seed = 1; seed <= 6; seed++) {
    const rng = new Rng(seed);
    const b = bodyAt(w, 100 + rng.range(-2, 2), 100 + rng.range(-2, 2));
    let moveX = 0;
    let moveZ = 0;
    let yaw = 0;
    let pitch = 0;
    let buttons = 0;
    let swam = 0;
    for (let i = 0; i < 3000; i++) {
      if (rng.int(12) === 0) {
        moveX = rng.int(255) - 127;
        moveZ = rng.int(255) - 127;
        yaw = rng.int(65536);
        pitch = rng.int(32769) - 16384;
        buttons = rng.int(4);
      }
      stepBody(w, b, moveX, moveZ, yaw, pitch, buttons, p, TICK_DT);
      if (b.mode === MODE_SWIM) swam++;
      if (b.x < room.minX - 0.5 || b.x > room.maxX + 0.5 || b.z < room.minZ - 0.5 || b.z > room.maxZ + 0.5) throw new Error(`seed ${seed} escaped at tick ${i}: ${b.x}, ${b.y}, ${b.z}`);
      if (!capsuleFree(w, b.x, b.y, b.z, p.radius, p.height)) throw new Error(`seed ${seed} in solid at tick ${i}: ${b.x}, ${b.y}, ${b.z}`);
      expect(b.y).toBeLessThanOrEqual(floatY + 1e-4);
      expect(b.y).toBeGreaterThanOrEqual(-0.002);
    }
    expect(swam).toBeGreaterThan(2900);
  }
});

test("fuzz: bodies thrown around the proving pool stay in free space through every change of mode", () => {
  const w = provingWorld();
  const p = survivor(w);
  let changes = 0;
  for (let seed = 11; seed <= 16; seed++) {
    const rng = new Rng(seed);
    const b = bodyAt(w, PROVING_POOL.x + rng.range(-30, 30), PROVING_POOL.z + rng.range(-30, 30));
    let moveX = 0;
    let moveZ = FWD;
    let yaw = 0;
    let pitch = 0;
    let buttons = 0;
    for (let i = 0; i < 4000; i++) {
      if (rng.int(25) === 0) {
        moveX = rng.int(255) - 127;
        moveZ = rng.int(255) - 127;
        // Mostly back toward the pool, so the waterline is crossed again and again.
        yaw = rng.int(3) === 0 ? rng.int(65536) : Math.round((Math.atan2(PROVING_POOL.x - b.x, PROVING_POOL.z - b.z) / (2 * Math.PI)) * 65536) & 0xffff;
        pitch = rng.int(32769) - 16384;
        buttons = rng.int(4);
      }
      const mode = b.mode;
      stepBody(w, b, moveX, moveZ, yaw, pitch, buttons, p, TICK_DT);
      if (b.mode !== mode) changes++;
      if (!capsuleFree(w, b.x, b.y, b.z, p.radius, p.height)) throw new Error(`seed ${seed} in solid at tick ${i}: ${b.x}, ${b.y}, ${b.z} mode ${b.mode}`);
    }
  }
  expect(changes).toBeGreaterThan(12);
});

/** Sea at 8 over a seabed at -16, with a dry shell on the seabed at (128, -18, 128) of 12 m and one mid-water at (64, -4, 64) of 5 m, standing from tick 0. */
function bubbleSea(): { w: TestWorld; f: Fields; p: MoveParams; step(b: Body, moveZ: number, yaw: number, pitch: number, buttons?: number): void } {
  const dims = { chunksX: 4, chunksZ: 4 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.setSample(i, j, -16);
  hf.seaLevel = 8;
  const w = wrap(dims, hf), f = new Fields(4, 4), p = survivor(w);
  f.add(128, -18, 128, 12, OWNER_WORLD, RULE_ALL, FIELD_DRY, -FIELD_LEAD);
  f.add(64, -4, 64, 5, OWNER_WORLD, RULE_ALL, FIELD_DRY, -FIELD_LEAD);
  hf.dry = f;
  let tick = 0;
  const step = (b: Body, moveZ: number, yaw: number, pitch: number, buttons = 0): void => {
    hf.dryTick = tick++;
    stepBody(w, b, 0, moveZ, yaw, pitch, buttons, p, TICK_DT);
  };
  return { w, f, p, step };
}

/** Whether the shell of row 0 holds the body's feet. */
const inShell = (f: Fields, b: Body): boolean => Math.hypot(b.x - f.x[0]!, b.y - f.y[0]!, b.z - f.z[0]!) < f.r1[0]!;

test("a survivor on the seabed inside a dry shell stands and walks, and does not swim", () => {
  const { w, f, step } = bubbleSea();
  const b = bodyAt(w, 128, 128);
  for (let i = 0; i < 60; i++) step(b, 0, NORTH, 0);
  expect([b.mode, b.grounded, b.y]).toEqual([MODE_WALK, true, -16]);
  for (let i = 0; i < 60; i++) step(b, FWD, NORTH, 0);
  expect([b.mode, b.grounded, b.y]).toEqual([MODE_WALK, true, -16]);
  expect(b.z).toBeGreaterThan(130);
  // With the shell gone the same place is under 24 m of sea.
  w.hf.dry = null;
  step(b, 0, NORTH, 0);
  expect(b.mode).toBe(MODE_SWIM);
  expect(inShell(f, b)).toBe(true);
});

test("a survivor walking out through a dry wall swims from that tick", () => {
  const { w, f, step } = bubbleSea();
  const b = bodyAt(w, 128, 128);
  let ticks = 0;
  while (b.mode === MODE_WALK && ticks++ < 600) {
    step(b, FWD, WEST, 0);
    expect(b.mode).toBe(inShell(f, b) ? MODE_WALK : MODE_SWIM);
  }
  expect(b.mode).toBe(MODE_SWIM);
  expect(b.x - 128).toBeGreaterThan(11);
  expect(b.x - 128).toBeLessThan(12.5);
});

test("a swimmer coming in through a dry wall from the side lands on the floor", () => {
  const { w, f, step } = bubbleSea();
  const b = bodyAt(w, 128 + 16, 128);
  b.y = -12; b.mode = MODE_SWIM; b.grounded = false;
  let ticks = 0;
  while (b.mode === MODE_SWIM && ticks++ < 600) step(b, FWD, EAST, 0);
  expect(b.mode).toBe(MODE_WALK);
  expect(inShell(f, b)).toBe(true);
  expect(b.y).toBeGreaterThan(-12.1);
  for (let i = 0; i < 90; i++) step(b, 0, EAST, 0);
  expect([b.mode, b.grounded, b.y]).toEqual([MODE_WALK, true, -16]);
  expect(inShell(f, b)).toBe(true);
});

test("a swimmer rising under a mid-water dry shell floats at its foot", () => {
  const { w, p, step } = bubbleSea();
  const b = bodyAt(w, 64, 64);
  b.y = -14; b.mode = MODE_SWIM; b.grounded = false;
  for (let i = 0; i < 240; i++) step(b, 0, NORTH, 0, BTN_JUMP);
  // The shell's foot is at -9 over its middle: the swimmer floats under it as under the sea's surface.
  expect(b.mode).toBe(MODE_SWIM);
  expect(b.y).toBeCloseTo(-9 - p.height * 0.75, 4);
  expect(b.vy).toBe(0);
});

test("a swimmer diving into a dry shell from above leaves the water and falls", () => {
  const { w, f, step } = bubbleSea();
  const b = bodyAt(w, 128, 128);
  b.y = -3; b.mode = MODE_SWIM; b.grounded = false;
  let ticks = 0;
  while (b.mode === MODE_SWIM && ticks++ < 600) step(b, FWD, NORTH, DOWN);
  expect(b.mode).toBe(MODE_WALK);
  expect(inShell(f, b)).toBe(true);
  for (let i = 0; i < 120; i++) step(b, 0, NORTH, 0);
  expect([b.mode, b.grounded, b.y]).toEqual([MODE_WALK, true, -16]);
});
