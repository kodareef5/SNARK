// The glider's flight lab (tools/flight/glider-lab.ts): its scenes are plain data drawn from their seeds, and a play of
// one ends the same each time.

import { expect, test } from "bun:test";
import { LABS } from "../../tools/flight/crafts.ts";
import { GLIDER_FAMILIES, gliderScene, reach, heightFor } from "../../tools/flight/glider-scenes.ts";

test("the same seed draws the same scene, and another seed another", () => {
  for (const f of GLIDER_FAMILIES) {
    expect(JSON.stringify(gliderScene(f, 4))).toBe(JSON.stringify(gliderScene(f, 4)));
    expect(JSON.stringify(gliderScene(f, 4))).not.toBe(JSON.stringify(gliderScene(f, 5)));
  }
});

test("a scene's start height is the one its reach needs", () => {
  for (const d of [5, 20, 120]) expect(reach(heightFor(d))).toBeCloseTo(d, 6);
});

test("a dive under a deck plays the same twice, pilot and baseline", () => {
  const lab = LABS.glider!;
  for (const mode of ["pilot", "base"] as const) {
    const a = lab.play("dive", 3, mode), b = lab.play("dive", 3, mode);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.faults).toEqual([]);
  }
});

test("a way through the streets plays the same twice and lands", () => {
  const a = LABS.glider!.play("streets", 2, "pilot"), b = LABS.glider!.play("streets", 2, "pilot");
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  expect([a.arrived, a.contacts, a.faults]).toEqual([true, 0, []]);
});

test("under a low deck it dives in late and floats on to the landing beyond", () => {
  const a = LABS.glider!.play("dive", 7, "pilot");
  expect([a.arrived, a.contacts, a.health]).toEqual([true, 0, 0]);
});

test("far over a spot near by it spirals down at trim and lands, never standing still", () => {
  const a = LABS.glider!.play("steep", 3, "pilot");
  expect([a.arrived, a.contacts, a.still]).toEqual([true, 0, 0]);
  expect(a.pulses!).toBeLessThan(0.1);
  expect(a.kept!).toBeGreaterThan(0.9);
});
