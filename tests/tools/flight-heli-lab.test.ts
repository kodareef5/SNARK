// The helicopter's flight lab (tools/flight/heli-lab.ts): a scene drawn from its seed plays the same twice, through the
// game, and the families are drawn the same each time.

import { expect, test } from "bun:test";
import { LABS } from "../../tools/flight/crafts.ts";
import { HELI_FAMILIES, heliScene } from "../../tools/flight/heli-scenes.ts";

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
