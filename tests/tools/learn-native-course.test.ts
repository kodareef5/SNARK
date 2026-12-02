import { expect, test } from "bun:test";
import { BodyKeys } from "../../shared/flight/body.ts";
import { NATIVE_INPUTS, NATIVE_TICKS, nativeKeys, observeNative } from "../../shared/flight/suit-native.ts";
import { Rng } from "../../shared/rng.ts";
import { NativeEnv } from "../../tools/learn/native-env.ts";
import { BTN_JUMP, BTN_SPRINT } from "../../shared/sim/character.ts";
import { castWorld, rayHit } from "../../shared/world/ray.ts";
import { NativeCourse, nativeBaseline } from "../../tools/learn/native-course.ts";

test("reset restores both roof solids and reproduces their first physics step", () => {
  const c = new NativeCourse(), k = new BodyKeys();
  const read = () => {
    c.reset(3, 91);
    for (const box of c.buildings) {
      expect(castWorld(c.world, box.x, 20, box.z, 0, -1, 0, 21, true)).toBeTruthy();
      expect(20 - rayHit.t).toBeCloseTo(box.top);
    }
    nativeBaseline(c, k);
    const reward = c.step(k);
    return { buildings: structuredClone(c.buildings), body: structuredClone(c.body), reward };
  };
  const first = read();
  c.reset(0, 2);
  expect(c.world.structs.count).toBe(0);
  expect(read()).toEqual(first);
});

test("the straight course rewards airborne progress through the destination", () => {
  const c = new NativeCourse(), keys = new BodyKeys();
  c.reset(0, 8);
  let reward = 0;
  while (!c.done) {
    nativeBaseline(c, keys);
    reward += c.step(keys);
  }
  expect(c.success).toBe(true);
  expect(c.distance).toBeLessThanOrEqual(c.radius);
  expect(c.airborneTicks).toBe(c.ticks);
  expect(reward).toBeGreaterThan(8);
  expect(c.step(keys)).toBe(0);
});

test("a roof arrival requires takeoff and four settled ticks on its surface", () => {
  const c = new NativeCourse(), keys = new BodyKeys();
  c.reset(2, 35);
  Object.assign(c.body, c.goal);
  for (let i = 0; i < 4; i++) c.step(keys);
  expect(c.success).toBe(false);
  c.reset(2, 35);
  keys.buttons = BTN_JUMP;
  c.step(keys);
  Object.assign(c.body, c.goal, { y: c.goal.y + 0.01, vy: -1 });
  keys.buttons = 0;
  for (let i = 0; i < 3; i++) c.step(keys);
  expect(c.body.grounded).toBe(true);
  expect(c.done).toBe(false);
  c.step(keys);
  expect(c.success).toBe(true);
});

test("a hard touchdown inside the landing disk fails", () => {
  const c = new NativeCourse(), keys = new BodyKeys();
  c.reset(1, 18);
  keys.buttons = BTN_JUMP;
  c.step(keys);
  Object.assign(c.body, c.goal, { y: 0.03, vy: -12 });
  keys.buttons = 0;
  c.step(keys);
  expect(c.reason).toBe("hard landing");
  expect(c.hardLandings).toBe(1);
  expect(c.success).toBe(false);
});

test("the around course rejects going over the obstacle", () => {
  const c = new NativeCourse(), keys = new BodyKeys();
  c.reset(4, 21);
  const box = c.buildings[0]!;
  c.body.x = box.x + 0.1 * Math.sign(c.goal.x - c.start.x);
  c.body.z = box.z + 0.1 * Math.sign(c.goal.z - c.start.z);
  c.body.y = box.top + 1;
  c.step(keys);
  expect(c.reason).toBe("over building");
  expect(c.success).toBe(false);
});

test("a jump that returns to the starting roof misses the crossing", () => {
  const c = new NativeCourse(), keys = new BodyKeys();
  c.reset(3, 29);
  keys.buttons = BTN_JUMP;
  c.step(keys);
  keys.buttons = 0;
  c.body.y = c.start.y + 0.01;
  c.body.vy = -1;
  c.step(keys);
  expect(c.body.grounded).toBe(true);
  expect(c.reason).toBe("missed landing");
});

test("a direct flight into the tower registers a wall impact", () => {
  const c = new NativeCourse(), keys = new BodyKeys();
  c.reset(4, 44);
  keys.buttons = BTN_JUMP | BTN_SPRINT;
  keys.moveZ = 127;
  keys.yaw = Math.round(Math.atan2(c.goal.x - c.start.x, c.goal.z - c.start.z) * 65536 / (2 * Math.PI)) & 0xffff;
  while (!c.done) c.step(keys);
  expect(c.contacts).toBe(1);
  expect(c.reason).toBe("wall");
});

test("a learner decision plays the same held controls as the game", () => {
  const env = new NativeEnv({ mix: [0, 0, 0, 1, 0] }), reference = new NativeCourse();
  const controls = Float32Array.of(.3, .8, -.2, .1), buttons = Int32Array.of(1);
  const keys = new BodyKeys(), mask = new Uint8Array(4);
  const state = new Float32Array(NATIVE_INPUTS), expected = new Float32Array(NATIVE_INPUTS);
  env.reset(new Rng(1), 40100);
  reference.reset(3, 40100);
  let reward = 0, pitch = 0;
  for (let tick = 0; tick < NATIVE_TICKS; tick++) {
    nativeKeys(reference.body, pitch, controls, buttons[0]!, keys);
    pitch = keys.pitch;
    reward += reference.step(keys);
  }
  expect(env.act(controls, buttons)).toEqual({ reward, done: false });
  env.observe(state, new Float32Array(0), mask);
  observeNative(reference.world, reference.body, reference.goal, expected, pitch);
  expect(state).toEqual(expected);
  expect(mask).toEqual(Uint8Array.of(1, 1, 1, 1));
  expect(env.course.body).toEqual(reference.body);
});

test("the optional practice costs change reward while preserving the flight", () => {
  const plain = new NativeEnv({}), polish = new NativeEnv({ polish: true, switchCost: .06 });
  const controls = Float32Array.of(0, .8, 0, 0);
  for (const env of [plain, polish]) env.reset(new Rng(9), 40099);
  for (const [buttons, cost] of [[3, .06], [3, .06], [2, .12]] as const) {
    const picks = Int32Array.of(buttons);
    expect(plain.act(controls, picks).reward - polish.act(controls, picks).reward).toBeCloseTo(cost, 6);
    expect(plain.course.body).toEqual(polish.course.body);
  }
});

test("a clean street finish earns the short route bonus on the open side", () => {
  const base = new NativeEnv({ mix: [0, 0, 0, 0, 1], streets: true });
  const practice = new NativeEnv({ mix: [0, 0, 0, 0, 1], streets: true, routeBonus: 5 });
  for (const side of ["left", "right"] as const) {
    for (const env of [base, practice]) {
      env.reset(new Rng(9), 40001);
      expect(env.course.lane).toBe("left");
      env.course.crossedSide = side;
      Object.assign(env.course.body, env.course.goal);
    }
    const sticks = Float32Array.of(0, 0, 0, 0), picks = Int32Array.of(0);
    const normal = base.act(sticks, picks), judged = practice.act(sticks, picks);
    expect(base.course.success && practice.course.success).toBe(true);
    expect(judged.reward - normal.reward).toBeCloseTo(side === "left" ? 5 : 0, 6);
  }
});
