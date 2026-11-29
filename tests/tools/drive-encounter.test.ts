import { expect, test } from "bun:test";
import { Driver, type CarState, type Turn } from "../../server/cast/drive.ts";
import type { CastWorld } from "../../server/cast/world.ts";
import { guardHeld } from "../../tools/decide/drive-audit.ts";
import { ENCOUNTER_SHAPES, play, streetScene } from "../../tools/decide/streets.ts";

// Seeds 1 and 2 only are played: the rest are kept for comparing frozen drivers.
const DRAWN = Array.from({ length: 40 }, (_, i) => i + 1);

test("an encounter faces a shut way with its goal behind, people about and one stepper", () => {
  const shapes = new Set<string>();
  for (const seed of DRAWN) {
    const s = streetScene("encounter", seed), fx = Math.sin(s.start.yaw), fz = Math.cos(s.start.yaw);
    shapes.add(s.shape!);
    expect(ENCOUNTER_SHAPES as readonly string[]).toContain(s.shape!);
    expect((s.goal.x - s.start.x) * fx + (s.goal.z - s.start.z) * fz).toBeLessThan(-5);
    const people = s.others.filter((o) => o.kind === "person");
    expect(people.filter((o) => o.steps).length).toBe(1);
    expect(people.filter((o) => o.path).length).toBeGreaterThanOrEqual(1);
    expect(people.filter((o) => !o.path && !o.steps).length).toBeGreaterThanOrEqual(1);
    const st = people.find((o) => o.steps)!.steps!;
    expect([st.back >= 2, st.back <= 4]).toEqual([true, true]);
    if (s.shape === "lane") expect(s.others.some((o) => o.kind === "parked")).toBe(true);
  }
  expect(shapes.size).toBe(ENCOUNTER_SHAPES.length);
});

test("held-out encounter seeds are refused unless asked for", () => {
  expect(() => guardHeld([["encounter", 101]], false)).toThrow(/held out/);
  expect(() => guardHeld([["encounter", 101]], true)).not.toThrow();
  expect(() => guardHeld([["corner", 101], ["encounter", 2]], false)).not.toThrow();
});

/** Holds still for its first second, then backs slowly. */
class Backer extends Driver {
  private from = -1;
  override turn(_w: CastWorld, tick: number, _car: CarState, _tx: number, _tz: number): Turn {
    if (this.from < 0) this.from = tick;
    const back = tick - this.from >= 30;
    [this.moveX, this.moveZ, this.handbrake] = [0, back ? -50 : 0, !back];
    return "drive";
  }
}

/** Holds its car where it stands. */
class Still extends Driver {
  override turn(_w: CastWorld, _tick: number, _car: CarState, _tx: number, _tz: number): Turn {
    [this.moveX, this.moveZ, this.handbrake] = [0, 0, true];
    return "drive";
  }
}

test("the stepper sets off as the car first backs, and not before", () => {
  const s = streetScene("encounter", 2), stop = (t: number) => t >= 8 * 30;
  const backed = play(s, { driver: () => new Backer(), stop }).drive.encounter!;
  expect(backed.stepAt).toBeGreaterThan(1);
  expect(backed.stepAt).toBeLessThan(2.5);
  expect(backed.backTop).toBeGreaterThan(0.3);
  const still = play(s, { driver: () => new Still(), stop }).drive;
  expect(still.encounter!.stepAt).toBe(-1);
  expect(Number.isNaN(still.encounter!.nearest)).toBe(true);
  expect([still.encounter!.out, still.encounter!.looked]).toEqual([false, true]);
  expect(still.minds!.stillClear).toBe(0);
});
