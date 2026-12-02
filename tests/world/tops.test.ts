// The height map of what is built (shared/world/tops.ts): tops by a ray down, undersides by a ray up, the dilated copy,
// the free tests, and a tile cast again when a piece in reach is taken away.
import { expect, test } from "bun:test";
import { Tops } from "../../shared/world/tops.ts";
import { flatWorld } from "../fixtures/world.ts";

const w = flatWorld(2), pillar = w.kind("core:pillar"), ceiling = w.kind("core:ceiling");
const pillarTop = 3 + w.reg.halfY[pillar]!;
w.structs.add(pillar, 41, 3, 41, 0, 0, 1000);
// A deck held 6 m up over x 70 to 76, z 40 to 46.
for (const x of [71.5, 74.5]) for (const z of [41.5, 44.5]) w.structs.add(ceiling, x, 6, z, 0, 0, 1000);
const deckTop = 6 + w.reg.halfY[ceiling]!, deckUnder = 6 - w.reg.halfY[ceiling]!;

test("a top is the highest built surface, none where nothing is built", () => {
  const t = new Tops(w);
  expect(t.topAt(41, 41)).toBeCloseTo(pillarTop, 0);
  expect(t.topAt(41, 41)).toBeGreaterThanOrEqual(pillarTop);
  expect(t.topAt(20, 20)).toBe(-Infinity);
  expect(t.underAt(20, 20)).toBe(Infinity);
  expect(t.topAt(73, 43)).toBeCloseTo(deckTop, 0);
});

test("a deck has room under it, a pillar none", () => {
  const t = new Tops(w);
  expect(t.underAt(73, 43)).toBeCloseTo(deckUnder, 0);
  expect(t.underAt(73, 43)).toBeLessThanOrEqual(deckUnder);
  expect(t.underAt(41, 41)).toBe(-Infinity);
  // Under the deck, over it, and in it.
  expect(t.free(73, 1, 43, 0.3, 1.8)).toBe(true);
  expect(t.free(73, deckTop + 0.2, 43, 0.3, 1.8)).toBe(true);
  expect(t.free(73, 5, 43, 0.3, 1.8)).toBe(false);
});

test("the dilated copy keeps a cell of room about the built", () => {
  const t = new Tops(w);
  // A cell beside the pillar's: free in the map, not in its dilated copy.
  expect(t.free(43, 1, 41, 0.3, 1.8)).toBe(true);
  expect(t.freeWide(43, 1, 41, 1.8)).toBe(false);
  expect(t.freeWide(47, 1, 41, 1.8)).toBe(true);
  expect(t.topAt(43, 41, true)).toBeGreaterThanOrEqual(pillarTop);
});

test("a line past the pillar is free, one through it is not", () => {
  const t = new Tops(w);
  expect(t.lineFree(30, 2, 41, 55, 2, 41, 0.3, 1.8)).toBe(false);
  expect(t.lineFree(30, 2, 47, 55, 2, 47, 0.3, 1.8)).toBe(true);
  expect(t.lineFree(30, pillarTop + 1, 41, 55, pillarTop + 1, 41, 0.3, 1.8)).toBe(true);
  // Under the deck at 2 m, and up through it.
  expect(t.lineFree(60, 2, 43, 90, 2, 43, 0.3, 1.8)).toBe(true);
  expect(t.lineFree(60, 2, 43, 90, 9, 43, 0.3, 1.8)).toBe(false);
});

test("a tile is cast where pieces stand only, and again when one is taken", () => {
  const w2 = flatWorld(2);
  const ref = w2.structs.add(pillar, 41, 3, 41, 0, 0, 1000);
  const t = new Tops(w2);
  t.tile(1, 1);
  expect(t.counts.casts).toBe(0);
  t.tile(0, 0);
  expect(t.counts.casts).toBeGreaterThan(0);
  expect(t.counts.casts).toBeLessThan(40);
  expect(t.refresh(0, 0, 127, 127)).toBe(2);
  expect(t.refresh(0, 0, 127, 127)).toBe(0);
  w2.structs.remove(ref);
  expect(t.refresh(0, 0, 127, 127)).toBeGreaterThan(0);
  expect(t.topAt(41, 41)).toBe(-Infinity);
});
