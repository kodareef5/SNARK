// A tower as the ruins lay it (tools/mapworld/ruin-layouts.ts): nothing of its top floats near or far, no storey of it
// stands open all round, and a failed bay's roof is held by a bay beside it.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flatWorld } from "../fixtures/world.ts";
import { openBands, unreached, type FloodPiece } from "../../tools/mapworld/floating.ts";
import { compactWalls, Mason, reserveRoutes, tilesOf, type Frame } from "../../tools/mapworld/ruin-geometry.ts";
import { layout } from "../../tools/mapworld/ruin-layouts.ts";
import type { Composition, Rule, Vocabulary } from "../../tools/mapworld/ruin-vocabulary.ts";
import { RUIN_SHAPES } from "../../content/ruins.ts";

const root = join(import.meta.dir, "../..");
const defaults = JSON.parse(readFileSync(join(root, "tools/mapworld/rules/default.json"), "utf8")) as Pick<Vocabulary, "forms" | "damage" | "assemblies" | "interiors">;
const reg = flatWorld().reg;
const square = (width: number, depth: number): Frame => ({ x: 128, z: 128, yaw: 0, c: 1, s: 0, width, depth, rings: [[[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2], [-width / 2, -depth / 2]]] });
// A 72 m footprint: a tower body 40 m across on a podium of two storeys round it.
const frame = square(72, 72);
const rule = (height: number, collapse: string): Rule => ({
  recipe: "tower", height, finish: "concrete", feature: "frame", holes: 0.35, wall: 0.35, bay: 8, matched: [], provisional: true,
  form: defaults.forms.office, formName: "office", collapse, damage: defaults.damage[collapse], assemblies: defaults.assemblies, interiors: defaults.interiors,
});
const shape = (kind: string): string => kind.split("_")[1]!;

interface Laid { readonly label: string; readonly m: Mason; readonly pieces: FloodPiece[] }
let laid: Laid[] | null = null;
/** Each tower once: office, at four heights with their walked storeys, three falls and sixteen seeds. */
function towers(): Laid[] {
  if (laid) return laid;
  laid = [];
  for (const [height, walked] of [[40, 8], [44, 8], [56, 12], [128, 16]] as const) for (const collapse of ["hanging", "burnt", "shear"]) for (let seed = 0; seed < 16; seed++) {
    const m = new Mason(frame, 0);
    layout(m, rule(height, collapse), { seed, playable: walked, detail: 0 });
    reserveRoutes(m);
    compactWalls(m);
    const pieces = m.pieces.map((p) => ({ kind: reg.index.get(p.kind)!, x: p.x, y: p.y, z: p.z, cos: Math.cos((p.yaw * Math.PI) / 180), sin: Math.sin((p.yaw * Math.PI) / 180), ground: 0 }));
    expect(pieces.every((p) => p.kind !== undefined)).toBe(true);
    laid.push({ label: `${collapse} ${height} m seed ${seed}`, m, pieces });
  }
  return laid;
}

test("nothing of a tower's top floats near or far, whatever its fall", () => {
  for (const { label, pieces } of towers()) {
    expect([label, unreached(reg, pieces, 0, false)]).toEqual([label, []]);
    expect([label, unreached(reg, pieces, 0, true)]).toEqual([label, []]);
  }
});

test("no storey of a tower stands open along its outside under one standing over it", () => {
  const skin = { x: frame.x, z: frame.z, c: frame.c, s: frame.s, cols: frame.width / 8, rows: frame.depth / 8, bay: 8, base: 0 };
  for (const { label, pieces } of towers()) {
    expect([label, openBands(reg, pieces, skin, false)]).toEqual([label, []]);
    expect([label, openBands(reg, pieces, skin, true)]).toEqual([label, []]);
  }
});

test("a hanging or burnt bay's roof stands no higher than its highest neighbour", () => {
  let failed = 0;
  for (const { label, m } of towers()) {
    // A tile's roof: the top of the highest floor plate over its middle.
    const plates = m.pieces.filter((p) => /^floor(8|16)$/.test(shape(p.kind)));
    const roof = (u: number, v: number): number => Math.max(0, ...plates.filter((p) => [p.x - frame.x - u, p.z - frame.z - v].every((d) => Math.abs(d) < RUIN_SHAPES[shape(p.kind) as "floor8"][0] / 2 - 1)).map((p) => p.y + 0.2));
    for (const fall of m.falls.filter((f) => f.mode === "hanging" || f.mode === "burnt")) {
      failed++;
      const highest = Math.max(...[[8, 0], [-8, 0], [0, 8], [0, -8]].map(([du, dv]) => roof(fall.u + du!, fall.v + dv!)));
      expect([label, fall.u, fall.v, roof(fall.u, fall.v) <= highest + 1e-6]).toEqual([label, fall.u, fall.v, true]);
    }
  }
  expect(failed).toBeGreaterThan(100);
});

test("a lost top's crown sits on its cut shaft, and a stack under 16 m is not cut", () => {
  const belfry = (JSON.parse(readFileSync(join(root, "assets/source/maps/miami/compositions.json"), "utf8")) as Record<string, Composition>).belfry!;
  const f = square(32, 40);
  // Its shaft's tiles, the middle two by three; the base of two storeys stands round them.
  const inShaft = (t: { u: number; v: number }): boolean => Math.abs(t.u) < 8 && Math.abs(t.v) < 12;
  const shaft = tilesOf(f, 8).filter(inShaft), base = tilesOf(f, 8).filter((t) => !inShaft(t));
  expect([shaft.length, base.length]).toEqual([6, 14]);
  for (let seed = 0; seed < 8; seed++) {
    const m = new Mason(f, 0);
    layout(m, { ...rule(80, "lost-top"), compositions: { belfry } }, { seed, playable: 8, detail: 0 }, "belfry");
    const plates = m.pieces.filter((p) => /^floor(8|16)$/.test(shape(p.kind)));
    const covers = (p: { x: number; z: number }, t: { u: number; v: number }, half: number): boolean => Math.abs(p.x - f.x - t.u) < half && Math.abs(p.z - f.z - t.v) < half;
    // The top of the highest floor plate over the middle of any of `tiles`.
    const roof = (tiles: { u: number; v: number }[]): number => Math.max(...plates.filter((p) => tiles.some((t) => covers(p, t, RUIN_SHAPES[shape(p.kind) as "floor8"][0] / 2 - 1))).map((p) => p.y + 0.2));
    // The shaft of 60 m is cut, and the crown's lowest course of blocks stands on what is left of it, over its tiles.
    const top = roof(shaft);
    expect(top).toBeLessThan(60);
    const crown = m.pieces.filter((p) => shape(p.kind) === "crown");
    const foot = Math.min(...crown.map((p) => p.y - RUIN_SHAPES.crown[1] / 2));
    expect([seed, foot]).toEqual([seed, expect.closeTo(top, 6)]);
    expect(crown.filter((p) => p.y - RUIN_SHAPES.crown[1] / 2 < foot + 1e-6).every((p) => shaft.some((t) => covers(p, t, 4)))).toBe(true);
    // The base round the shaft keeps its two storeys.
    expect(roof(base)).toBeCloseTo(8, 6);
  }
});
