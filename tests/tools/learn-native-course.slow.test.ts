import { expect, test } from "bun:test";
import { NativePlayer, NATIVE_LAYOUT } from "../../shared/flight/suit-native.ts";
import { readNet } from "../../shared/learn/net.ts";
import { BodyKeys } from "../../shared/flight/body.ts";
import { NativeCourse, nativeBaseline } from "../../tools/learn/native-course.ts";

test("a player can fly every course cleanly and idle controls finish none", () => {
  const c = new NativeCourse(), keys = new BodyKeys(), idle = new BodyKeys();
  for (let stage = 0; stage < 5; stage++) {
    for (const seed of [1, 7, 89, 501]) {
      c.reset(stage, seed);
      while (!c.done) {
        nativeBaseline(c, keys);
        c.step(keys);
      }
      expect({ stage, seed, outcome: c.reason }).toEqual({ stage, seed, outcome: "arrived" });
      expect(c.contacts + c.hardLandings).toBe(0);
      expect(c.airborneTicks).toBeGreaterThan(0);
      c.reset(stage, seed);
      while (!c.done) c.step(idle);
      expect(c.success).toBe(false);
    }
  }
});

test("the short street lane reflects the colliders and their flight direction", () => {
  const c = new NativeCourse(), keys = new BodyKeys();
  for (const [seed, lane] of [[40001, "left"], [40002, "right"], [40004, "open"]] as const) {
    c.reset(4, seed);
    const start = { ...c.start }, goal = { ...c.goal }, tower = { ...c.buildings[0] }, yaw = c.body.yaw;
    expect(c.lane).toBe("open");
    c.reset(4, seed, true);
    expect(c.lane).toBe(lane);
    expect(c.start).toEqual(start);
    expect(c.goal).toEqual(goal);
    expect(c.body.yaw).toBe(yaw);
    expect(c.buildings[0]).toEqual(tower);
    const flank = c.buildings[1];
    if (flank) {
      const main = c.buildings[0]!;
      const right = -(goal.z - start.z) * (flank.x - main.x) + (goal.x - start.x) * (flank.z - main.z);
      expect(right > 0 ? "left" : "right").toBe(lane);
      expect(c.world.structs.count).toBe(2);
    } else expect(lane).toBe("open");
    while (!c.done) {
      nativeBaseline(c, keys);
      c.step(keys);
    }
    expect(c.success).toBe(true);
    if (lane !== "open") expect(c.crossedSide).toBe(lane);
  }
});

test("a wider detour past the closed side counts as taking the long route", () => {
  const c = new NativeCourse(), keys = new BodyKeys();
  c.reset(4, 40001, true);
  const main = c.buildings[0]!, flank = c.buildings[1]!;
  c.body.x = flank.x + Math.sign(flank.x - main.x) * (flank.halfX + 2);
  c.body.z = flank.z + Math.sign(flank.z - main.z) * (flank.halfZ + 2);
  c.body.x += 0.01 * Math.sign(c.goal.x - c.start.x);
  c.body.z += 0.01 * Math.sign(c.goal.z - c.start.z);
  c.step(keys);
  expect(c.done).toBe(false);
  expect(c.crossedSide).toBe("right");
  expect(c.contacts).toBe(0);
});

test("the shipped native flyer finishes cleanly across the street curriculum", async () => {
  const weights = await Bun.file(new URL("../../server/flight-weights/suit-native.json", import.meta.url)).json();
  const net = readNet(weights, NATIVE_LAYOUT);
  if (typeof net === "string") throw new Error(net);
  const c = new NativeCourse(), player = new NativePlayer(net);
  const layouts = { left: 0, right: 0 }, short = { left: 0, right: 0 };
  for (let stage = 0; stage < 5; stage++) {
    let clean = 0;
    for (let seed = 40001; seed <= 40016; seed++) {
      c.reset(stage, seed, true);
      let pitch = 0;
      while (!c.done) {
        const keys = player.keys(c.world, c.body, c.goal, pitch, c.ticks);
        pitch = keys.pitch;
        c.step(keys);
      }
      const arrived = c.success && c.contacts === 0 && c.hardLandings === 0;
      if (arrived) clean++;
      if (stage === 4 && c.lane !== "open") {
        layouts[c.lane]++;
        if (arrived && c.crossedSide === c.lane) short[c.lane]++;
      }
    }
    expect(clean, `clean arrivals on stage ${stage + 1}`).toBeGreaterThanOrEqual(14);
  }
  for (const lane of ["left", "right"] as const) {
    expect(short[lane], `clean short ${lane} routes`).toBeGreaterThan(layouts[lane] / 2);
  }
});
