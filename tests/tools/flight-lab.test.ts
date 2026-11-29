// The flight lab (tools/flight): its scenes come out the same from a seed, a scene plays the same twice, and the audit
// counts what a change gained and lost scene by scene.
import { expect, test } from "bun:test";
import { versus } from "../../tools/flight/audit.ts";
import { play } from "../../tools/flight/lab.ts";
import type { Played } from "../../tools/flight/played.ts";
import { FAMILIES, scene } from "../../tools/flight/scenes.ts";

test("every family draws the same scene twice from a seed, and others from others", () => {
  for (const f of FAMILIES) {
    expect(JSON.stringify(scene(f, 3))).toBe(JSON.stringify(scene(f, 3)));
    expect(JSON.stringify(scene(f, 3))).not.toBe(JSON.stringify(scene(f, 4)));
  }
});

test("a slalom plays the same twice, through every gate with nothing struck", () => {
  const a = play(scene("slalom", 2), "pilot"), b = play(scene("slalom", 2), "pilot");
  expect(b).toEqual(a);
  expect([a.arrived, a.gates, a.of, a.contacts, a.faults]).toEqual([true, a.of, a.of, 0, []]);
});

/** A play of `family` `seed` that arrived or not, with `contacts`. */
const played = (family: string, seed: number, arrived: boolean, contacts = 0): Played => ({
  family, seed, mode: "pilot", gates: arrived ? 1 : 0, of: 1, arrived, seconds: arrived ? 5 : NaN, bound: 4, contacts, worst: 0, health: 0,
  reserve: 0, stamina: 0, switches: 0, turn: 0, stopped: 0, decisions: 0, steps: 0, faults: [], hash: 0,
});

test("the audit names the scenes a change gained and lost, by family", () => {
  const then = [played("slalom", 1, true), played("slalom", 2, false), played("roof", 1, true)];
  const now = [played("slalom", 1, false), played("slalom", 2, true, 2), played("roof", 1, true)];
  const lines = versus(now, then);
  expect(lines[0]).toBe("gained 1, lost 1, contacts +2, stopped +0.0 s");
  expect(lines.find((l) => l.includes("slalom"))).toContain("gained 1 (2), lost 1 (1)");
});
