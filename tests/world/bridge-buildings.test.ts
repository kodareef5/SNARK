// A bridge deck through a building: the building opens along the deck's way only, and its storeys over the deck stay.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pieceMiddle, RUIN_SHAPES, type RuinShape } from "../../content/ruins.ts";
import { bridgeHoles, deckCut, type Corridor } from "../../tools/mapworld/bridges.ts";
import { Mason, type Frame } from "../../tools/mapworld/ruin-geometry.ts";
import { layout } from "../../tools/mapworld/ruin-layouts.ts";
import type { Rule } from "../../tools/mapworld/ruin-vocabulary.ts";
import type { StaticPiece } from "../../tools/mapworld/statics.ts";

const defaults = JSON.parse(readFileSync(join(import.meta.dir, "../../tools/mapworld/rules/default.json"), "utf8")) as { forms: Record<string, Rule["form"]>; assemblies: Rule["assemblies"] };
const rule: Rule = { recipe: "apartment", height: 24, finish: "concrete", feature: "frame", holes: 0, wall: 1, bay: 8, matched: [], provisional: true, form: defaults.forms.apartment, formName: "apartment", assemblies: defaults.assemblies };
const frame: Frame = { x: 128, z: 128, yaw: 0, c: 1, s: 0, width: 32, depth: 32, rings: [[[-16, -16], [16, -16], [16, 16], [-16, 16], [-16, -16]]] };
/** A road deck 8 m wide at `y` straight through the block along x at `z`, as makeBridges lays its corridors. */
const deck = (y: number, z = 128): Corridor[] => Array.from({ length: 16 }, (_, i) => ({ a: [100 + i * 3.5, z], b: [103.5 + i * 3.5, z], width: 10, low: y - .5, high: y + 3.5, deck: true }));

const stair = (p: StaticPiece): boolean => /_(flight|step|landing)_/.test(p.kind);
function box(p: StaticPiece, z = 128): { foot: number; top: number; inDeck: (y0: number, y1: number) => boolean } {
  const shape = p.kind.split("_")[1] as RuinShape, [w, h, d] = RUIN_SHAPES[shape], middle = pieceMiddle(shape, p.y);
  const a = p.yaw * Math.PI / 180, across = Math.abs(Math.sin(a)) * w / 2 + Math.abs(Math.cos(a)) * d / 2;
  return { foot: middle - h / 2, top: middle + h / 2, inDeck: (y0, y1) => Math.abs(p.z - z) < 4 + across - .01 && middle + h / 2 > y0 + .01 && middle - h / 2 < y1 - .01 };
}

function laid(corridors: Corridor[]): Mason {
  const m = new Mason(bridgeHoles(frame, corridors, 0, rule.height), 0);
  layout(m, rule, { seed: 5, playable: 6, detail: 0 });
  deckCut(m, corridors, rule.height);
  return m;
}

test("a deck through a building's corridor leaves the storeys above it", () => {
  const whole = laid([]), opened = laid(deck(8));
  // No hole is cut through the building's height for it.
  expect(bridgeHoles(frame, deck(8), 0, rule.height).rings).toHaveLength(1);
  // Nothing of the building stands in the deck's way, from a body's height under it to its headroom.
  expect(opened.pieces.filter((p) => box(p).inDeck(5, 11.5))).toEqual([]);
  // What was under the deck and over its headroom, within its width, still stands, but for stairs it broke.
  const over = (m: Mason) => m.pieces.filter((p) => !stair(p) && box(p).inDeck(11.5, 100) && box(p).foot >= 11.5 - .01).length;
  const under = (m: Mason) => m.pieces.filter((p) => !stair(p) && box(p).inDeck(-1, 5) && box(p).top <= 5 + .01).length;
  expect(over(whole)).toBeGreaterThan(20);
  expect(over(opened)).toBe(over(whole));
  expect(under(opened)).toBe(under(whole));
  // A stair the deck took a flight from goes with its route; the others keep every flight.
  expect(opened.routes.length).toBe(opened.stairsAt.length);
  for (const route of opened.routes) {
    const flights = opened.pieces.filter((p) => p.kind.includes("_flight_") && Math.abs(p.x - route.x) <= 4.2 && Math.abs(p.z - route.z) <= 4.2);
    expect(flights.length).toBe(route.floors);
  }
});

test("a deck near the ground clipping a building opens only that storey's edge", () => {
  // Through the outer bay, clear of the stair cores.
  const whole = laid([]), opened = laid(deck(.25, 138));
  expect(opened.pieces.filter((p) => box(p, 138).inDeck(-.25, 3.75))).toEqual([]);
  const over = (m: Mason) => m.pieces.filter((p) => !stair(p) && box(p, 138).inDeck(3.75, 100) && box(p, 138).foot >= 3.75 - .01).length;
  expect(over(whole)).toBeGreaterThan(20);
  expect(over(opened)).toBe(over(whole));
  expect(opened.routes).toEqual(whole.routes);
  expect(opened.pieces.filter(stair)).toHaveLength(whole.pieces.filter(stair).length);
});
