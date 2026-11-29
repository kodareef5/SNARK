// Named places composed by the ruins (tools/mapworld/ruin-layouts.ts compose): what holds their tops and decks up.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flatWorld } from "../fixtures/world.ts";
import { unreached, type FloodPiece } from "../../tools/mapworld/floating.ts";
import { Mason, type Frame } from "../../tools/mapworld/ruin-geometry.ts";
import { layout } from "../../tools/mapworld/ruin-layouts.ts";
import type { Composition, Rule, Vocabulary } from "../../tools/mapworld/ruin-vocabulary.ts";

const root = join(import.meta.dir, "../..");
const defaults = JSON.parse(readFileSync(join(root, "tools/mapworld/rules/default.json"), "utf8")) as Pick<Vocabulary, "forms" | "damage" | "assemblies" | "interiors">;
const vegas = JSON.parse(readFileSync(join(root, "assets/source/maps/las-vegas/compositions.json"), "utf8")) as Record<string, Composition>;
const reg = flatWorld().reg;
const square = (side: number): Frame => ({ x: 1024, z: 1024, yaw: 0, c: 1, s: 0, width: side, depth: side, rings: [[[-side / 2, -side / 2], [side / 2, -side / 2], [side / 2, side / 2], [-side / 2, side / 2], [-side / 2, -side / 2]]] });

/** The pieces of composition `name` on a square of `side` metres, `height` tall, as the flood reads them. */
function composed(name: string, side: number, height: number, collapse: string, seed: number): { m: Mason; pieces: FloodPiece[] } {
  const rule = { recipe: "monument", height, finish: "rust", feature: "frame", holes: 0.35, wall: 0.35, bay: 8, matched: [], provisional: true, form: defaults.forms.office, formName: "office", collapse, damage: defaults.damage[collapse], assemblies: defaults.assemblies, interiors: defaults.interiors, compositions: { [name]: vegas[name]! } } as unknown as Rule;
  const m = new Mason(square(side), 0);
  layout(m, rule, { seed, playable: 8, detail: 0 }, name);
  const pieces = m.pieces.map((p) => ({ kind: reg.index.get(p.kind)!, x: p.x, y: p.y, z: p.z, cos: Math.cos((p.yaw * Math.PI) / 180), sin: Math.sin((p.yaw * Math.PI) / 180), ground: 0 }));
  expect(pieces.every((p) => p.kind !== undefined)).toBe(true);
  return { m, pieces };
}

test("a covered stadium's roof rests on its glazed wall, near and far", () => {
  for (const collapse of ["hanging", "shear", "lost-top"]) for (let seed = 0; seed < 4; seed++) {
    const { pieces } = composed("covered-stadium", 256, 68, collapse, seed);
    expect([collapse, seed, unreached(reg, pieces, 0, false).length, unreached(reg, pieces, 0, true).length]).toEqual([collapse, seed, 0, 0]);
  }
});

test("a lattice tower's decks rest on its rings, its rings on its legs, its spire on top", () => {
  for (const collapse of ["hanging", "lost-top"]) for (let seed = 0; seed < 4; seed++) {
    const { m, pieces } = composed("lattice-tower", 64, 165, collapse, seed);
    expect([collapse, seed, unreached(reg, pieces, 0, false)]).toEqual([collapse, seed, []]);
    // The spire's foot is no higher than the legs' tops.
    const legTop = Math.max(...m.pieces.filter((p) => p.kind.includes("_fin8_")).map((p) => p.y + 4));
    const spire = m.pieces.find((p) => p.kind.includes("_fin16_"))!;
    expect(spire.y - 8).toBeLessThanOrEqual(legTop + 0.01);
  }
});
