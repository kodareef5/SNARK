import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { nativeBuildingPieces } from "../../tools/flight/native-screen.ts";
import { nativeReviewSeeds, nativeStreetClips, summarizeNative } from "../../tools/flight/native-replay.ts";

test("development and final flight reviews use distinct repeatable courses", () => {
  const dev = nativeReviewSeeds("dev"), confirm = nativeReviewSeeds("confirm");
  expect(dev[0]).toBe(40001);
  expect(confirm[0]).toBe(70001);
  expect(dev).toEqual(nativeReviewSeeds("dev"));
  expect(new Set([...dev, ...confirm]).size).toBe(dev.length + confirm.length);
});

test("street clips keep the first course and the first layout on each side", () => {
  const lanes = [{ seed: 3, lane: "open" }, { seed: 4, lane: "left" }, { seed: 5, lane: "left" }, { seed: 6, lane: "right" }] as const;
  expect([...nativeStreetClips(lanes)]).toEqual([3, 4, 6]);
  expect([...nativeStreetClips(lanes.slice(1))]).toEqual([4, 6]);
});

test("only clean arrivals contribute to the flight time", () => {
  const row = { pilot: "trained" as const, stage: 0, lane: "open" as const, crossedSide: null, seed: 1, success: true, reason: "arrived",
    ticks: 2 * TICK_RATE, maxCrossTrack: 2, buttonChanges: 5, contacts: 0, hardLandings: 0, airTicks: TICK_RATE, distance: 1, speedAtEnd: 2 };
  expect(summarizeNative([row, { ...row, ticks: 3 * TICK_RATE }, { ...row, contacts: 1 },
    { ...row, success: false, hardLandings: 1 }])).toEqual({
    attempts: 4, reached: 3, clean: 2, medianCleanSeconds: 2.5, medianCleanButtonChanges: 5, medianCleanCrossTrackM: 2, contacts: 1, hardLandings: 1,
  });
  expect(summarizeNative([{ ...row, success: false }]).medianCleanSeconds).toBeNull();
  const left = { ...row, stage: 4, lane: "left" as const };
  expect(summarizeNative([{ ...left, crossedSide: "left" }, { ...left, crossedSide: "right" }, left]).crossings)
    .toEqual({ left: 1, right: 1, short: 1, long: 1, beforeCrossing: 1 });
});

test("the game replay's panels follow the measured roof and outer faces", () => {
  const b = { x: 16, z: 30, halfX: 4, halfZ: 5.5, top: 16 };
  const pieces = nativeBuildingPieces(b), roof = pieces.filter(p => p.id === "core:foundation");
  expect(Math.min(...roof.map(p => p.x - 1.5))).toBe(b.x - b.halfX);
  expect(Math.max(...roof.map(p => p.z + 1.5))).toBe(b.z + b.halfZ);
  expect(roof.every(p => Math.abs(p.y + 0.15 - b.top) < 1e-6)).toBe(true);
  const wall = pieces.filter(p => p.id === "core:wall");
  expect(Math.max(...wall.map(p => p.y + 1.5))).toBe(b.top);
  expect(Math.min(...wall.map(p => p.y - 1.5))).toBe(0);
  expect(wall.every(p => p.yaw === 0 ? Math.abs(Math.abs(p.z - b.z) + .1 - b.halfZ) < 1e-6 :
    Math.abs(Math.abs(p.x - b.x) + .1 - b.halfX) < 1e-6)).toBe(true);
});
