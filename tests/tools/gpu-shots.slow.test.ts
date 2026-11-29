import { expect, test } from "bun:test";
import { SOURCES, heldShots, notes, pics, turretShots } from "../../tools/snap/gpu-shots.ts";

const source = (key: string) => SOURCES.find((s) => s.key === key)!;

test("a held shot is taken drawn, 60 ms on and at its impact, by its shooter and from the side", () => {
  const from = pics.length;
  const shots = heldShots("medium", 13, [source("rifle")]);
  const mine = pics.slice(from);
  expect(notes.filter((n) => n.includes("no shot was drawn"))).toEqual([]);
  expect(mine.map((p) => `${p.view} ${p.strip} ${p.moment}`).sort()).toEqual(["first person", "from 6 m to the side"].flatMap((v) => ["ground", "wall"].flatMap((s) => ["60 ms", "fire", "impact"].map((m) => `${v} ${s} ${m}`))).sort());
  for (const p of mine) {
    if (p.moment === "fire") expect(p.ms).toBe(0);
    if (p.moment === "60 ms") expect(p.ms).toBeGreaterThanOrEqual(60);
    if (p.moment === "impact") expect(p.ms).toBeGreaterThanOrEqual(84);
  }
  expect(shots.map((s) => s.read.length)).toEqual([6, 6]);
});

test("a turret's shot is taken when the watcher's view reaches the tick it fired", () => {
  const from = pics.length;
  turretShots("medium", 13, [source("turret_auto")]);
  const mine = pics.slice(from);
  expect(mine).toHaveLength(6);
  expect(mine.filter((p) => p.moment === "fire").map((p) => p.ms)).toEqual([0, 0]);
});
