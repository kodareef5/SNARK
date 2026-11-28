// A building of parts as the ruins lay it (tools/mapworld/ruin-layouts.ts, ruins.ts, labels.ts): each part at its own
// height in one building, one corner it fails from, one tower's top; and the rules a building's height meets.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gridAt } from "../../tools/mapworld/base.ts";
import { makeHeaps, type Building } from "../../tools/mapworld/heaps.ts";
import { hostRoot, polygonFacts, resolveLabels, type BuildingLabel, type Facts, type LabelData } from "../../tools/mapworld/labels.ts";
import { contextualize } from "../../tools/mapworld/ruin-context.ts";
import { Mason, tilesOf, type Frame } from "../../tools/mapworld/ruin-geometry.ts";
import { failureCorner, layout } from "../../tools/mapworld/ruin-layouts.ts";
import { extendRules, ruleFor, type Rule, type RulePart, type Vocabulary } from "../../tools/mapworld/ruin-vocabulary.ts";
import { partsInFrame } from "../../tools/mapworld/ruins.ts";
import type { Footprint } from "../../tools/mapworld/statics.ts";

const root = join(import.meta.dir, "../..");
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"));
/** The shared rules with the tables every city starts from, and one district row. */
const vocabulary = (over: unknown = {}): Vocabulary => extendRules(extendRules(read("tools/mapworld/rules/default.json"), read("tools/maps/rules/tables.json")), {
  districts: { default: { finish: ["concrete"], fallback: "apartment" } }, compositions: {}, ...(over as object),
}) as Vocabulary;
const v = vocabulary();
const square = (width: number, depth: number, yaw = 0): Frame => ({ x: 128, z: 128, yaw, c: Math.cos(yaw * Math.PI / 180), s: Math.sin(yaw * Math.PI / 180), width, depth, rings: [[[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2], [-width / 2, -depth / 2]]] });
const box = (u0: number, v0: number, u1: number, v1: number): [number, number][] => [[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]];
const tower = (height: number, collapse: string, more: Partial<Rule> = {}): Rule => ({
  recipe: "tower", height, finish: "concrete", feature: "frame", holes: 0.35, wall: 0.35, bay: 8, matched: [], provisional: true,
  form: v.forms.office, formName: "office", collapse, damage: v.damage[collapse], assemblies: v.assemblies, interiors: v.interiors, ...more,
});
const local = (m: Mason, p: { x: number; z: number }): [number, number] => [p.x - m.frame.x, p.z - m.frame.z];
const CROWNS = new Set(["zscreen", "zplant", "zplanttop"]);

test("a building's parts stand at their own heights, failing from one corner", () => {
  const frame = square(72, 48);
  const parts: RulePart[] = [{ ring: box(10, -14, 36, 14), height: 120 }, { ring: box(-36, -14, -10, 14), height: 80 }];
  let crowned = 0, tallest = 0;
  for (const collapse of ["hanging", "shear"]) for (let seed = 0; seed < 16; seed++) {
    const m = new Mason(frame, 0);
    const rule = tower(120, collapse, { parts, rest: 12 });
    layout(m, rule, { seed, playable: 12, detail: 0 });
    const top = (keep: (u: number) => boolean): number => Math.max(...m.pieces.filter((p) => keep(local(m, p)[0])).map((p) => p.y));
    // The tall part to the east, the lower to the west, the podium of three storeys between them; a failure may tear
    // the tall part's top down, never raise another.
    expect([seed, top((u) => u < 10) < 96, top((u) => u < -14) > 60, top((u) => Math.abs(u) < 6) < 24]).toEqual([seed, true, true, true]);
    tallest = Math.max(tallest, top((u) => u > 14));
    // Only the tallest part wears a tower's top.
    expect(m.pieces.filter((p) => CROWNS.has(p.kind.split("_")[1]!) && local(m, p)[0] < 0)).toEqual([]);
    crowned += m.pieces.some((p) => CROWNS.has(p.kind.split("_")[1]!)) ? 1 : 0;
    // Every fall is within reach of the one corner the building fails from.
    const [cu, cv] = failureCorner(m, tilesOf(frame, 8), rule, seed);
    const reach = Math.min(72 + 8, 48 + 8) * rule.damage!.radius + 8;
    expect(m.falls.filter((f) => Math.hypot(f.u - cu, f.v - cv) > reach)).toEqual([]);
  }
  expect([crowned > 0, tallest > 118]).toEqual([true, true]);
});

test("a tower standing in its own outline fills it to the edges", () => {
  const frame = square(48, 48);
  for (let seed = 0; seed < 4; seed++) {
    const m = new Mason(frame, 0);
    layout(m, tower(120, "shear", { whole: true }), { seed, playable: 12, detail: 0 });
    const edge = m.pieces.filter((p) => p.y > 90 && Math.max(...local(m, p).map(Math.abs)) > 18);
    expect([seed, edge.length > 0]).toEqual([seed, true]);
  }
});

test("a part's outline follows its building's frame, turned as it is", () => {
  const frame = square(40, 20, 90);
  // Lattice x runs west, so a point east of the centre is at a lower x.
  const toLattice = (e: number, n: number): [number, number] => [128 - e, 128 + n];
  const [ring] = partsInFrame([{ ring: [[10, 0], [0, 5]], height: 40 }], frame, toLattice);
  expect(ring!.ring.map(([u, z]) => [Math.round(u * 1e6) / 1e6 + 0, Math.round(z * 1e6) / 1e6 + 0])).toEqual([[0, -10], [-5, 0]]);
});

const footprint = (row: number, polygon = 0): Footprint => ({
  building: { id: row * 4 + polygon, row, polygon, rings: [box(0, 0, 20, 20)], area: 400, perimeter: 80, e: 0, n: 0, height: null, use: null },
  ruin: { building: null as never, kind: 1, storeys: 1, crest: 1, district: 0 }, district: null,
} as unknown as Footprint);
const label = (more: Partial<BuildingLabel> = {}): BuildingLabel => ({ name: "Test", also: [], kind: null, height_m: null, height_from: null, levels: null, address: null, use: "", primary_use: "", uses: {}, area_m2: 400, e: 0, n: 0, ...more });

test("a building past the city's tallest stops the build, named", () => {
  const facts: Facts = { label: label({ height_m: 400, name: "Too Tall" }), kind: "tower", height: 400, kindFrom: "label", heightFrom: "osm", neighbours: [] };
  // A tower retains 0.72 of its height in the tables.
  expect(() => ruleFor(footprint(1), v, facts)).toThrow(/Too Tall would stand 288 m, over budgets\.maxHeight 208/);
  const parted: Facts = { ...facts, height: 120, label: label({ height_m: 120, parts: [{ ring: box(0, 0, 10, 10), height_m: 300 }] }) };
  expect(() => ruleFor(footprint(1), v, parted)).toThrow(/would stand 216 m/);
});

test("a tall building's fall is the rules' tall entry", () => {
  const frame = square(32, 32);
  const fall = (rules: Vocabulary, height: number): string => contextualize(tower(height, "shear"), frame, [], Infinity, null, rules).collapse!;
  expect(fall(v, 80)).toBe("hanging");
  expect(fall(vocabulary({ event: { tall: { above: 100, lostTopOver: 0.48 } } }), 80)).not.toMatch(/hanging|lost-top/);
  expect(fall(vocabulary({ event: { tall: { above: 60, lostTopOver: 0.1 } } }), 80)).toBe("lost-top");
});

test("storeys stand four metres each where a building has no height", () => {
  const data: LabelData = { labels: { "1": label({ levels: 10 }) }, places: [], research: new Map(), researchFrom: new Map(), fingerprint: "", enrichment: [] };
  expect(resolveLabels(new Map([[1, footprint(1)]]), data, v).get(1)!.height).toBe(40);
  const heaps = makeHeaps({ grid: gridAt([0, 0, 64, 64]), buildings: [{ ...footprint(1).building, rings: [box(10, 10, 30, 30)], height: 40, e: 20, n: 20 } as Building], districtOf: () => ({ index: 0, tall: 0, industrial: false }), ground: new Float32Array(33 * 33), road: new Uint8Array(33 * 33), water: new Uint8Array(33 * 33) });
  expect(heaps.ruins[0]!.storeys).toBe(10);
});

test("a polygon of a footprint of several takes its own height, and a tower its host's ground", () => {
  const facts: Facts = { label: label({ height_m: 40, polygons: [{ height_m: 10, rest_m: 10 }, { height_m: 40, rest_m: 40 }] }), kind: "office", height: 40, kindFrom: "label", heightFrom: "osm", neighbours: [] };
  expect([polygonFacts(facts, 0).height, polygonFacts(facts, 1).height, polygonFacts(facts, 2).height]).toEqual([10, 40, 40]);
  const labels = { "1": label(), "2": label({ host: 1 }), "3": label({ host: 2 }), "4": label({ host: 4 }) };
  expect([1, 2, 3, 4, 5].map((row) => hostRoot(labels, row))).toEqual([1, 1, 1, 4, 5]);
});
