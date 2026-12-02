import { expect, test } from "bun:test";
import { BodyKeys } from "../../shared/flight/body.ts";
import { NATIVE_INPUTS, NATIVE_LAYOUT, NATIVE_TICKS, nativeKeys, observeNative } from "../../shared/flight/suit-native.ts";
import { layoutHash, readNet } from "../../shared/learn/net.ts";
import { NativeCourse } from "../../tools/learn/native-course.ts";
import { choosePractice, mirrorNative, PRACTICE_WIDTH, PracticeFlight } from "../../tools/learn/native-practice.ts";

test("reflecting the native view twice restores every input", () => {
  const raw = Float32Array.from({ length: NATIVE_INPUTS }, (_, i) => i + 1);
  const reflected = new Float32Array(NATIVE_INPUTS);
  mirrorNative(raw, reflected);
  expect(Array.from(reflected.slice(0, 7))).toEqual([-1, 2, 3, -4, 5, 6, -7]);
  expect(Array.from(reflected.slice(23, 28))).toEqual([28, 27, 26, 25, 24]);
  expect(Array.from(reflected.slice(48))).toEqual([49, 56, 55, 54, 53, 52, 51, 50]);
  mirrorNative(reflected, reflected);
  expect(reflected).toEqual(raw);
});

test("a reflected practice flight records the states and controls it played", () => {
  const weights = new Array(NATIVE_INPUTS * 8).fill(0);
  weights[3] = 1;
  weights[NATIVE_INPUTS + 4] = 1;
  const net = readNet({ layout: NATIVE_LAYOUT.name, hash: layoutHash(NATIVE_LAYOUT), sizes: [NATIVE_INPUTS, 8],
    weights: [weights], biases: [[.04, .2, .02, 0, -2, 1, -.5, 3]], mean: Array(NATIVE_INPUTS).fill(0), scale: Array(NATIVE_INPUTS).fill(1) }, NATIVE_LAYOUT);
  if (typeof net === "string") throw Error(net);
  const flight = new PracticeFlight(), c = new NativeCourse(), keys = new BodyKeys();
  flight.fly(net, 0, 134, true);
  c.reset(0, 134, true);
  const raw = new Float32Array(NATIVE_INPUTS), rows = flight.rows;
  for (let at = 0; at < rows.length; at += PRACTICE_WIDTH) {
    observeNative(c.world, c.body, c.goal, raw);
    expect(rows.subarray(at, at + NATIVE_INPUTS)).toEqual(raw);
    const sticks = rows.subarray(at + NATIVE_INPUTS, at + NATIVE_INPUTS + 4);
    expect(sticks[0]).toBeCloseTo(Math.max(-1, Math.min(1, raw[3]! - .04)), 6);
    expect(sticks[1]).toBeCloseTo(Math.min(1, raw[4]! + .2), 6);
    expect(sticks[2]).toBeCloseTo(-.02, 6);
    expect(Array.from(rows.subarray(at + NATIVE_INPUTS + 4, at + PRACTICE_WIDTH))).toEqual([-2, 1, -.5, 3]);
    for (let t = 0; t < NATIVE_TICKS && !c.done; t++) c.step(nativeKeys(c.body, 0, sticks, 3, keys));
  }
  expect(c.success).toBe(true);
  expect(c.body).toEqual(flight.course.body);
  expect(c.ticks).toBe(flight.course.ticks);
});

test("a clean original wins a three-tick tie and a failed flight earns no rows", () => {
  const original = new PracticeFlight(), mirror = new PracticeFlight();
  expect(choosePractice(original, mirror)).toBeNull();
  original.course.success = mirror.course.success = true;
  original.course.ticks = 20;
  mirror.course.ticks = 17;
  expect(choosePractice(original, mirror)).toBe(original);
  mirror.course.ticks = 16;
  expect(choosePractice(original, mirror)).toBe(mirror);
  mirror.course.contacts = 1;
  expect(choosePractice(original, mirror)).toBe(original);
  original.course.hardLandings = 1;
  expect(choosePractice(original, mirror)).toBeNull();
});
