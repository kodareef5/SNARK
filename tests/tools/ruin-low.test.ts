// Low buildings as the ruins lay them (tools/mapworld/ruin-layouts.ts), and as a street through one leaves them once the
// clearance, the openings and the settling after them have run (ruin-clearance.ts, ruin-settle.ts): nothing floats.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flatWorld } from "../fixtures/world.ts";
import { unreached, type FloodPiece } from "../../tools/mapworld/floating.ts";
import { clearCirculation } from "../../tools/mapworld/ruin-clearance.ts";
import { compactWalls, Mason, reserveRoutes, worldPoint, type Frame } from "../../tools/mapworld/ruin-geometry.ts";
import { layout } from "../../tools/mapworld/ruin-layouts.ts";
import { floating, settle } from "../../tools/mapworld/ruin-settle.ts";
import type { Rule, Vocabulary } from "../../tools/mapworld/ruin-vocabulary.ts";
import type { RuinRecord } from "../../tools/mapworld/ruins.ts";
import type { StaticPiece } from "../../tools/mapworld/statics.ts";

const defaults = JSON.parse(readFileSync(join(import.meta.dir, "../../tools/mapworld/rules/default.json"), "utf8")) as Pick<Vocabulary, "forms" | "damage" | "assemblies" | "interiors">;
const reg = flatWorld().reg;
const FALLS = ["facade", "shear", "pancake", "burnt", "hanging"];
const box = (width: number, depth: number): Frame => ({ x: 512, z: 512, yaw: 0, c: 1, s: 0, width, depth, rings: [[[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2], [-width / 2, -depth / 2]]] });
const rule = (recipe: string, form: string, height: number, bay: number, collapse: string): Rule => ({
  recipe, height, finish: "concrete", feature: "frame", holes: 0.35, wall: 0.35, bay, matched: [], provisional: true,
  form: defaults.forms[form], formName: form, collapse, damage: defaults.damage[collapse], assemblies: defaults.assemblies, interiors: defaults.interiors,
});
/** A building of `recipe` and `form` on a plain rectangle, laid and its routes and walls done as ruins.ts does them. */
function laid(recipe: string, form: string, height: number, width: number, depth: number, bay: number, collapse: string, seed: number): Mason {
  const m = new Mason(box(width, depth), 0);
  layout(m, rule(recipe, form, height, bay, collapse), { seed, playable: 8, detail: 0 });
  reserveRoutes(m);
  compactWalls(m);
  return m;
}
const flood = (pieces: readonly StaticPiece[]): FloodPiece[] => pieces.map((p) => ({ kind: reg.index.get(p.kind)!, x: p.x, y: p.y, z: p.z, cos: Math.cos((p.yaw * Math.PI) / 180), sin: Math.sin((p.yaw * Math.PI) / 180), ground: 0 }));
const lids = (pieces: readonly StaticPiece[], far: boolean): string[] => unreached(reg, flood(pieces), 0, far).map((i) => `${pieces[i]!.kind.split("_")[1]}@${pieces[i]!.y.toFixed(1)}`);

test("a shed's or a hall's monitor stands on its roof near and far in every fall", () => {
  let monitors = 0;
  for (const [recipe, form, height, width, depth, bay] of [["shed", "warehouse", 4, 157, 46, 8], ["shed", "warehouse", 8, 96, 48, 8], ["shed", "warehouse", 8, 40, 24, 4], ["theatre", "hall", 4, 28, 12, 8], ["hall", "hall", 8, 60, 40, 8]] as const) {
    for (const collapse of FALLS) for (let seed = 0; seed < 8; seed++) {
      const m = laid(recipe, form, height, width, depth, bay, collapse, seed), label = `${recipe} ${width}x${depth} ${collapse} ${seed}`;
      monitors += m.pieces.filter((p) => p.kind.includes("_zpitch8_")).length;
      expect([label, lids(m.pieces, false), lids(m.pieces, true)]).toEqual([label, [], []]);
    }
  }
  expect(monitors).toBeGreaterThan(100);
});

test("a shed too small to keep a closed bay holds its monitor up close", () => {
  // Every bay of its ground storey is a way in or a loading bay, beams and fins the far city leaves out: from afar its
  // roof stands on nothing, as any storey on open bays does.
  for (const [width, depth] of [[29, 14], [11, 9]] as const) for (const collapse of FALLS) for (let seed = 0; seed < 8; seed++) {
    const m = laid("shed", "warehouse", 4, width, depth, 8, collapse, seed), label = `${width}x${depth} ${collapse} ${seed}`;
    expect([label, lids(m.pieces, false)]).toEqual([label, []]);
  }
});

test("a sheared or pancaked building's storeys stand near and far", () => {
  // A shopping street large enough to be laid on 8 m bays, which wear its shop fronts.
  for (const [recipe, form, height, width, depth, bay] of [["shop", "shop", 20, 112, 220, 4], ["apartment", "office", 12, 113, 55, 8], ["civic", "civic", 8, 59, 31, 8], ["hall", "hall", 24, 120, 96, 8], ["civic", "civic", 12, 96, 88, 8]] as const) {
    for (const collapse of ["shear", "pancake"]) for (let seed = 0; seed < 8; seed++) {
      const m = laid(recipe, form, height, width, depth, bay, collapse, seed), label = `${recipe} ${width}x${depth} ${collapse} ${seed}`;
      expect([label, lids(m.pieces, false), lids(m.pieces, true)]).toEqual([label, [], []]);
    }
  }
});

test("a low hanging or burnt building's roofs stand near and far", () => {
  let failed = 0;
  for (const [recipe, form, height, width, depth] of [["apartment", "office", 12, 75, 10], ["apartment", "office", 8, 41, 11], ["apartment", "apartment", 16, 24, 16], ["civic", "civic", 12, 96, 88]] as const) {
    for (const collapse of ["hanging", "burnt"]) for (let seed = 0; seed < 8; seed++) {
      const m = laid(recipe, form, height, width, depth, 8, collapse, seed), label = `${recipe}/${form} ${width}x${depth} ${collapse} ${seed}`;
      failed += m.falls.length;
      expect([label, lids(m.pieces, false), lids(m.pieces, true)]).toEqual([label, [], []]);
    }
  }
  expect(failed).toBeGreaterThan(20);
});

test("what a street through a building leaves with nothing under it goes after it", () => {
  // A street 12 m wide across a station and across an office of flats: the openings take what is over it and leave
  // a failed bay's roof beside it on a pier too short to reach it.
  let hung = 0;
  for (const [recipe, form, height, width, depth, collapse, seed, at, wide] of [["station", "station", 8, 26, 9, "shear", 2, -8, 12], ["apartment", "office", 12, 75, 10, "hanging", 0, -8, 12], ["apartment", "office", 12, 75, 10, "hanging", 1, 8, 10]] as const) {
    const m = laid(recipe, form, height, width, depth, 8, collapse, seed), f = m.frame, label = `${recipe} ${collapse} ${seed}`;
    const record = { id: 1, firstPiece: 0, blocks: m.pieces.length, x: f.x, y: 0, z: f.z, yaw: 0, width, depth, height, approaches: [], entries: m.entries, rooms: m.rooms, escapes: m.escapes, routes: m.routes, wings: m.wings, falls: m.falls } as unknown as RuinRecord;
    const points = [-depth / 2 - 20, depth / 2 + 20].map((v) => { const [x, z] = worldPoint(f, at, v); return { x, y: 0, z }; });
    const pieces = m.pieces.slice(), laidHanging = floating(reg, pieces, [record]);
    clearCirculation(pieces, [record], 0, m.assemblies, [], [{ points, width: wide }]);
    hung += lids(pieces, false).length;
    settle(reg, pieces, [record], laidHanging);
    expect([label, lids(pieces, false), lids(pieces, true), record.blocks]).toEqual([label, [], [], pieces.length]);
  }
  // The street left lids hanging before the settling took them.
  expect(hung).toBeGreaterThan(4);
});

test("settling takes only what floats anew and keeps each building's run of pieces", () => {
  // Two buildings of a bay on four walls with a roof; the first also has a plate 10 m up with nothing under it, and a
  // crate of no building's lies between their runs.
  const at = (shape: string, x: number, y: number, z: number, yaw = 0): StaticPiece => ({ kind: `core:zruin_${shape}_concrete`, x, y, z, yaw });
  const bay = (x: number): StaticPiece[] => [at("wall8", x, 1.4, -4), at("wall8", x, 1.4, 4), at("wall8", x - 4, 1.4, 0, 90), at("wall8", x + 4, 1.4, 0, 90), at("floor8", x, 2.8 - 0.2, 0)];
  const first = [...bay(0), at("floor8", 0, 10, 0)], second = bay(40), crate: StaticPiece = { kind: "core:crate", x: 20, y: 0, z: 0, yaw: 0 };
  const pieces = [...first, crate, ...second];
  // A room on each roof, and one on the plate.
  const room = (x: number, y: number): RuinRecord["rooms"][number] => ({ kind: "rooms", points: [{ x: x - 2, y, z: 0 }, { x: x + 2, y, z: 0 }] });
  const records = [{ firstPiece: 0, blocks: first.length, y: 0, rooms: [room(0, 2.8), room(0, 10.2)], escapes: [], routes: [] }, { firstPiece: first.length + 1, blocks: second.length, y: 0, rooms: [room(40, 2.8)], escapes: [], routes: [] }] as unknown as RuinRecord[];
  // A plate laid floating by its layout stays; the same plate left floating by a later pass goes, and the room on it.
  expect(settle(reg, pieces.slice(), records.map((r) => ({ ...r })), new Set([first[5]!]))).toEqual({});
  expect(settle(reg, pieces, records, new Set())).toEqual({ "core:zruin_floor8_concrete": 1 });
  expect(pieces).toEqual([...first.slice(0, 5), crate, ...second]);
  expect(records.map((r) => [r.firstPiece, r.blocks, r.rooms.map((q) => q.points[0]!.y)])).toEqual([[0, 5, [2.8]], [6, 5, [2.8]]]);
});
