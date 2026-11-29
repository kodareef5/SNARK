// The street graph a city's pieces stand in (tools/mapworld/street-graph.ts): which of the walk network's crossings it keeps.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readStreetGraph } from "../../tools/mapworld/street-graph.ts";

const folders: string[] = [];
afterAll(() => { for (const f of folders) rmSync(f, { recursive: true, force: true }); });

/** A work folder of these roads and walks, in the data's metres, which the graph takes as its own. */
function folder(roads: { id: string; line: number[][]; width: number }[], walks: object[]): string {
  const source = mkdtempSync(join(tmpdir(), "snark-street-graph-"));
  folders.push(source);
  mkdirSync(join(source, "base"));
  const features = roads.map((r) => ({ type: "Feature", geometry: { type: "LineString", coordinates: r.line }, properties: { id: r.id, mtfcc: "S1400", highway: "residential", lanes: 2, width_m: r.width } }));
  writeFileSync(join(source, "base/roads.geojson"), JSON.stringify({ type: "FeatureCollection", features }));
  writeFileSync(join(source, "base/walks.geojson"), JSON.stringify({ type: "FeatureCollection", features: walks }));
  return source;
}
const same = (e: number, n: number): [number, number] => [e, n];
/** A crossing from a to b, made by rule as the street data makes one at a signal (drawn false) or drawn by a mapper. */
const crossing = (a: number[], b: number[], drawn = false): object => ({ type: "Feature", geometry: { type: "LineString", coordinates: [a, b] }, properties: { kind: "crossing", drawn, width_m: 3, signal: true } });

test("a crossing made on a junction's node is dropped and one on an arm is kept", () => {
  // A street 8.6 m wide east to west and an avenue 14 m wide north to south, crossing at (0, 0), each in two pieces.
  const roads = [[-100, 0], [100, 0], [0, -100], [0, 100]].map(([e, n], k) => ({ id: `osm:${k}:0`, line: [[e!, n!], [0, 0]], width: n === 0 ? 8.6 : 14 }));
  const graph = readStreetGraph(folder(roads, [
    // Across the street through the junction's node, as at a signal mapped there, and 5 m east, still in the avenue.
    crossing([0, -5.3], [0, 5.3]), crossing([5, -5.3], [5, 5.3]),
    // Across the street 20 m east, on its arm.
    crossing([20, -5.3], [20, 5.3]),
    // Across the avenue 5 m north: past the street's kerb, though nearer the node than the avenue's half width.
    crossing([-8, 5], [8, 5]),
    // One a mapper drew in the junction is the mapper's.
    crossing([-8, -3], [8, -3], true),
  ]), same);
  const middles = graph.crossings.map((c) => [(c.ax + c.bx) / 2, (c.az + c.bz) / 2]);
  expect(middles).toEqual([[20, 0], [0, 5], [0, -3]]);
  expect(graph.onCrossing(0, 0, 0)).toBe(false);
  expect(graph.onCrossing(20, 0, 0)).toBe(true);
});
