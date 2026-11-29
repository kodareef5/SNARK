import { expect, test } from "bun:test";
import type { CarState } from "../../server/cast/drive.ts";
import type { CastWorld } from "../../server/cast/world.ts";
import { againstText, bodiesAgainst, bySpeed, speedText, type HitLike } from "../../tools/decide/drive-audit.ts";
import { againstText as intentAgainst } from "../../tools/decide/intent-audit.ts";
import type { IntentDrive } from "../../tools/decide/intents.ts";
import { Watcher, type Drive, type Seen } from "../../tools/decide/streets.ts";

const hit = (what: string, speed: number, back = false, close?: number): HitLike => ({ what, speed, back, ...(close !== undefined ? { close } : {}) });

test("body contacts are split by the car's speed, forward and backing", () => {
  const hits = [hit("body", 1, false), hit("body", 1.5, true), hit("body", 3, true), hit("body", 7.8, true, 7.5), hit("car", 2), hit("built", 9, true)];
  const b = bySpeed(hits, "body");
  expect(b.bins).toEqual([[1, 1], [0, 1], [0, 1]]);
  expect([b.over, b.overBack, b.worst, b.worstBack, b.worstClose]).toEqual([2, 2, 7.8, true, 7.5]);
  expect(bySpeed(hits, "car").over).toBe(1);
  expect(speedText(hits)).toContain("worst 7.8 backing (closing 7.5)");
});

test("a change adding a body contact above 1.5 m/s or a faster one is flagged", () => {
  const pair = (was: HitLike[], now: HitLike[]) => bodiesAgainst([{ key: "creep/1", was, now }]).worse;
  expect(pair([hit("body", 3)], [hit("body", 3), hit("body", 1)])).toBe(false);
  expect(pair([hit("body", 3)], [hit("body", 2), hit("body", 3)])).toBe(true);
  expect(pair([hit("body", 5)], [hit("body", 6)])).toBe(true);
  expect(pair([hit("body", 5)], [hit("car", 9)])).toBe(false);
});

test("both labs' against-reports say BODIES WORSE for a worse body hit", () => {
  const street = (hits: HitLike[]) => ({ family: "behind", seed: 1, fact: "f", way: 10, arrivedAt: 100, contacts: hits.length, hits }) as unknown as Drive;
  expect(againstText([street([])], [street([hit("body", 4, true)])]).join("\n")).toContain("BODIES WORSE");
  expect(againstText([street([hit("body", 4)])], [street([hit("body", 1)])]).join("\n")).not.toContain("BODIES WORSE");
  const intent = (hits: HitLike[]) => ({ family: "creep", seed: 1, fact: "f", played: true, ok: true, at: 90, own: {}, sides: [{ contacts: hits.length, hits }] }) as unknown as IntentDrive;
  expect(intentAgainst([intent([])], [intent([hit("body", 6, true)])]).join("\n")).toContain("BODIES WORSE");
});

/** A world with nothing built but where `wall` says. */
const world = (wall: (x: number, z: number) => boolean = () => false) => ({ blocked: wall }) as unknown as CastWorld;
const car = (z: number, along: number, x = 0): CarState => ({ x, z, yaw: 0, speed: Math.abs(along), along });

test("a car stopped short of its goal is idle only with its way clear", () => {
  const open = new Watcher(0.9, 2), walled = new Watcher(0.9, 2);
  for (let t = 0; t < 30; t++) {
    open.tick(world(), car(0, 0), 0, 0, 50, []);
    walled.tick(world((_, z) => z > 6), car(0, 0), 0, 0, 50, []);
  }
  expect(open.end().stillClear).toBe(1);
  expect(walled.end().stillClear).toBe(0);
});

test("backing at speed, a lurch and a pass with no room are counted", () => {
  const w = new Watcher(0.9, 2);
  for (let t = 0; t < 30; t++) w.tick(world(), car(-t * 0.1, -3), 0, -3, 50, []);
  for (let t = 0; t < 30; t++) w.tick(world(), car(0, t < 10 ? 10 : 5), 0, 0, 50, []);
  // Passing a parked car 0.2 m off its side at 10 m/s.
  const parked: Seen = { id: 7, car: true, x: 2, z: 0, yaw: 0, vx: 0, vz: 0, hw: 0.9, hl: 2, r: 0 };
  for (let t = 0; t <= 60; t++) w.tick(world(), car(-10 + t / 3, 10), 0, 10, 50, [parked]);
  const m = w.end();
  expect([m.backTop, m.backFast, m.lurches, m.gears]).toEqual([3, 1, 1, 1]);
  expect([m.passes, m.passGap, m.tight]).toEqual([1, 0.2, 1]);
});
