import { expect, test } from "bun:test";
import { correctFootMovement, correctRoadMovement } from "../../shared/driving/road-recovery.ts";
import { flatWorld } from "../fixtures/world.ts";

const weights = [1.4, .5, .5, .1, 1.1, 2.2, .7, .3];
const obs = new Float32Array(120);
const car = {x: 42, z: 32, yaw: 0, speed: 10, vx: 0, vz: 10};
const keys = () => Float32Array.of(2, 2, -1, 3);

test("open roads and expired or distant hits preserve the original logits", () => {
  const w = flatWorld();
  for (const lastStaticCrash of [undefined, {tick: 0, x:42,z:34,nx:0,nz:-1}, {tick:129,x:42,z:50,nx:0,nz:-1}]) {
    const out = keys();
    expect(correctRoadMovement(w, {...car, lastStaticCrash}, 130, 30, obs, out, weights)).toBe(0);
    expect(out).toEqual(keys());
  }
});

test("the bumper sees the wall before impact and slows beneath the base", () => {
  const w = flatWorld(), out = keys();
  w.structs.add(w.kind("core:wall"), 42, 1.5, 41, 0, 0, 1);
  expect(correctRoadMovement(w, car, 40, 30, obs, out, weights)).toBe(1);
  expect(out[1]).toBeLessThan(0);
  expect(out.slice(2)).toEqual(keys().slice(2));
});

test("a felt frontal impact backs off then returns to forward movement", () => {
  const w = flatWorld(), hit = {tick: 30, x:42,z:34,nx:0,nz:-1};
  const stopped = {...car, speed:0, vz:0, lastStaticCrash:hit}, out = keys();
  expect(correctRoadMovement(w, stopped, 33, 30, obs, out, weights)).toBe(2);
  expect(out[1]).toBeLessThan(0);
  out[1] = .2;
  expect(correctRoadMovement(w, stopped, 90, 30, obs, out, weights)).toBe(2);
  expect(out[1]).toBeGreaterThan(.2);
  expect(out.slice(2)).toEqual(keys().slice(2));
});

test("front and rear tracks can change opposite pedals with the hand retained", () => {
  const w = [1, 1, .6, .1, 1, 1, -.5, .1], v = new Float32Array(120);
  v[19] = .18; v[23] = 1; v[108] = .15;
  for (const dir of [1, -1]) {
    v[109] = dir * .2; v[18] = -dir * .5;
    const out = Float32Array.of(.2, dir * .7, 3, -2);
    expect(correctFootMovement({...car, along: dir * 10}, v, out, w)).toBe(dir > 0 ? 1 : 2);
    expect(out[1]! * dir).toBeLessThan(.7);
    expect(out.slice(2)).toEqual(Float32Array.of(3, -2));
  }
});

test("cars, distant people and absent tracks do not change movement", () => {
  const v = new Float32Array(120), out = keys();
  v[50] = 1;
  expect(correctFootMovement(car, v, out, weights)).toBe(0);
  v[23] = 1; v[108] = 1; v[15] = 1;
  expect(correctFootMovement(car, v, out, weights)).toBe(0);
  expect(out).toEqual(keys());
});
