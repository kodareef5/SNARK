// The helicopter's flight lab (tools/flight/heli-lab.ts): a scene drawn from its seed plays the same twice, through the
// game, and the families are drawn the same each time.

import { expect, test } from "bun:test";
import { LABS } from "../../tools/flight/crafts.ts";
import { HELI_FAMILIES, heliScene } from "../../tools/flight/heli-scenes.ts";
import { measureScene } from "../../tools/flight/heli-model-lab.ts";

test("the helicopter is a lab craft with its six families", () => {
  expect(LABS.heli!.families).toEqual(["slalom", "pad", "orbit", "street", "points", "pen"]);
});

test("a scene is drawn the same from its seed", () => {
  for (const f of HELI_FAMILIES.filter((f) => f !== "street")) expect(heliScene(f, 3)).toEqual(heliScene(f, 3));
});

test("a landing on a pad plays the same twice", () => {
  const a = LABS.heli!.play("pad", 1, "pilot"), b = LABS.heli!.play("pad", 1, "pilot");
  expect(a.faults).toEqual([]);
  expect(a.arrived).toBe(true);
  expect(b).toEqual(a);
});

test("the baseline plays the same twice", () => {
  expect(LABS.heli!.play("pad", 2, "base")).toEqual(LABS.heli!.play("pad", 2, "base"));
});

test("from a pad's states the model ends near the real step and picks as it would", () => {
  const samples = measureScene("pad", 1, 120);
  expect(samples.length).toBeGreaterThan(2);
  const place = samples.flatMap((s) => s.pairs.map((p) => p.place)).filter((v) => v === v).sort((a, b) => a - b);
  expect(place[Math.floor(place.length / 2)]!).toBeLessThan(0.5);
  for (const s of samples) expect(s.regret).toBeLessThan(1);
});

test("the cheat's slalom is a family, counted for time low and time hovering", () => {
  const p = LABS.heli!.play("points", 1, "pilot");
  expect(p.arrived).toBe(true);
  expect(p.low).toBe(0);
  expect(p.hover).toBe(0);
});
