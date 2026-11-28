// Where a street's line runs through a building's footprint (tools/mapworld/streets/yield.ts): a small way shifts
// sideways, narrows or ends at the wall; a through street keeps its line and the building opens along it; the same for
// every reader of the roads and whatever else the data holds. What the data painted for a way that is gone is taken up.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gridAt } from "../../tools/mapworld/base.ts";
import { readPassages } from "../../tools/mapworld/passages.ts";
import type { Site } from "../../tools/mapworld/statics.ts";
import { roadIndex } from "../../tools/mapworld/street-cars.ts";
import { readStreetGraph } from "../../tools/mapworld/street-graph.ts";
import { readRuns } from "../../tools/mapworld/streets/fit.ts";
import { takeUp } from "../../tools/mapworld/streets/paint.ts";
import { goneOf, readFootprints, readRoads, yieldRoads, type RoadFeature } from "../../tools/mapworld/streets/yield.ts";

const folders: string[] = [];
afterAll(() => { for (const f of folders) rmSync(f, { recursive: true, force: true }); });

type Rect = readonly [west: number, south: number, east: number, north: number];
/** A service way 5.3 m wide, as the street data writes one. */
const road = (id: string, line: number[][], more: Record<string, unknown> = {}): RoadFeature => ({
  geometry: { type: "LineString", coordinates: line },
  properties: { id, mtfcc: "S1640", highway: "service", lanes: 1, width_m: 5.3, bridge: false, tunnel: false, ...more },
});
const block = (id: number, [w, s, e, n]: Rect): object => ({ type: "Feature", properties: { id }, geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } });

/** A street of two lanes 8.6 m wide: a local one, and one that keeps its line. */
const LOCAL = { mtfcc: "S1400", highway: "residential", lanes: 2, width_m: 8.6 }, THROUGH = { ...LOCAL, highway: "tertiary" };

/** A work folder of these roads and footprints, the footprints numbered from 1, with other files of base/ by name. */
function folder(roads: readonly RoadFeature[], blocks: readonly Rect[], labels?: Record<string, object>, more: Record<string, unknown> = {}): string {
  const source = mkdtempSync(join(tmpdir(), "snark-yield-"));
  folders.push(source);
  mkdirSync(join(source, "base"));
  writeFileSync(join(source, "base/roads.geojson"), JSON.stringify({ type: "FeatureCollection", features: roads.map((r) => ({ type: "Feature", ...r })) }));
  writeFileSync(join(source, "base/buildings.geojson"), JSON.stringify({ type: "FeatureCollection", features: blocks.map((b, k) => block(k + 1, b)) }));
  if (labels) { mkdirSync(join(source, "blocks")); writeFileSync(join(source, "blocks/labels.json"), JSON.stringify(labels)); }
  for (const [name, value] of Object.entries(more)) writeFileSync(join(source, "base", name), JSON.stringify(value));
  return source;
}

const same = (e: number, n: number): [number, number] => [e, n];
const runsOf = (f: RoadFeature): number[][][] => (f.geometry.type === "MultiLineString" ? (f.geometry.coordinates as number[][][]) : [f.geometry.coordinates as number[][]]);
/** The least distance from a line to a rectangle, 0 inside it, looked at every quarter metre. */
function gap(line: number[][], [w, s, e, n]: Rect): number {
  let least = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1] as [number, number], [bx, bz] = line[i] as [number, number], steps = Math.ceil(Math.hypot(bx - ax, bz - az) * 4);
    for (let k = 0; k <= steps; k++) {
      const x = ax + ((bx - ax) * k) / steps, z = az + ((bz - az) * k) / steps;
      least = Math.min(least, Math.hypot(Math.max(w - x, 0, x - e), Math.max(s - z, 0, z - n)));
    }
  }
  return least;
}

const STREET = [[0, 0], [100, 0]];
/** A building whose north wall stands 2 m past the street's line, and one the street runs through the middle of. */
const BESIDE: Rect = [30, -20, 70, 2], ACROSS: Rect = [30, -20, 70, 20];

test("a street 2 m inside a footprint is shifted clear, its ends where they were", () => {
  const source = folder([road("osm:1:0", STREET)], [BESIDE]);
  const [run, more] = readRuns(source, same);
  expect(more).toBeUndefined();
  const line = Array.from({ length: run!.xz.length / 2 }, (_, k) => [run!.xz[k * 2]!, run!.xz[k * 2 + 1]!]);
  expect(line[0]).toEqual([0, 0]);
  expect(line.at(-1)).toEqual([100, 0]);
  // Its whole width clear of the wall, by a shift no greater than the six metres a line may move.
  expect(gap(line, BESIDE)).toBeGreaterThanOrEqual(2.65 - 0.02);
  expect(Math.max(...line.map((p) => Math.abs(p[1]!)))).toBeLessThanOrEqual(6);
  expect(run!.half).toBe(2.65);
  expect(run!.yielded).toBe("shifted");
});

test("the fit, the street graph and the parked cars read one yielded line", () => {
  const source = folder([road("osm:1:0", STREET)], [BESIDE]);
  const line = runsOf(readRoads(source)[0]!)[0]!;
  expect(gap(line, BESIDE)).toBeGreaterThan(2.6);
  const ends = (segments: readonly { ax: number; az: number; bx: number; bz: number }[]): number[][] => [[segments[0]!.ax, segments[0]!.az], ...segments.map((s) => [s.bx, s.bz])];
  expect(ends(readStreetGraph(source, same).segments)).toEqual(line);
  expect(ends(roadIndex({ source, toLattice: same } as unknown as Site).segments)).toEqual(line);
  expect(Array.from(readRuns(source, same)[0]!.xz)).toEqual(line.flat());
});

test("a street that cannot clear a building ends at the wall on each side", () => {
  const source = folder([road("osm:1:0", STREET)], [ACROSS]);
  const [f] = readRoads(source);
  const [west, east, none] = runsOf(f!);
  expect(none).toBeUndefined();
  expect(f!.properties.yielded).toBe("cut");
  // Half a metre short of each wall, and nothing between.
  expect(west![0]).toEqual([0, 0]);
  expect(west!.at(-1)![0]).toBeCloseTo(29.5, 1);
  expect(east![0]![0]).toBeCloseTo(70.5, 1);
  expect(east!.at(-1)).toEqual([100, 0]);
  expect(gap([...west!], ACROSS)).toBeGreaterThanOrEqual(0.49);
  expect(gap([...east!], ACROSS)).toBeGreaterThanOrEqual(0.49);
  // Each end is a dead end of the graph, and what stands along the far part keeps its metres along the whole piece.
  const graph = readStreetGraph(source, same);
  expect(graph.nodeAt(29.5, 0)?.ways.length).toBe(1);
  expect(graph.nodeAt(70.5, 0)?.ways.length).toBe(1);
  expect(graph.segments.map((s) => Math.round(s.along))).toEqual([0, 71]);
  expect(roadIndex({ source, toLattice: same } as unknown as Site).segments.map((s) => Math.round(s.from))).toEqual([0, 71]);
});

test("a street clear of buildings is untouched, bit for bit", () => {
  const clear = [[0.1234567890123, 10.000000000001], [33.3333333333333, 10.1], [100.7, 9.87654321]];
  const source = folder([road("osm:1:0", clear), road("osm:2:0", STREET)], [BESIDE]);
  const written = (JSON.parse(readFileSync(join(source, "base/roads.geojson"), "utf8")) as { features: RoadFeature[] }).features;
  const read = readRoads(source);
  expect(JSON.stringify(read[0])).toBe(JSON.stringify(written[0]));
  expect(JSON.stringify(read[1])).not.toBe(JSON.stringify(written[1]));
  expect([...yieldRoads(written, readFootprints(source)).changed.keys()]).toEqual([1]);
  const run = readRuns(source, same)[0]!;
  expect(Array.from(run.xz)).toEqual(clear.flat());
  expect(run.yielded).toBeNull();
});

test("a folder with no footprints gives its roads as they are written", () => {
  const source = folder([road("osm:1:0", STREET)], []);
  rmSync(join(source, "base/buildings.geojson"));
  expect(runsOf(readRoads(source)[0]!)).toEqual([STREET]);
});

test("an alley between two buildings moves to the middle and narrows to the room there", () => {
  // Walls 4 m apart, the line a metre inside the southern one.
  const south: Rect = [30, -20, 70, 1], north: Rect = [30, 5, 70, 25];
  const [f] = readRoads(folder([road("osm:1:0", STREET)], [south, north]));
  const line = runsOf(f!)[0]!;
  expect(gap(line, south)).toBeCloseTo(2, 1);
  expect(gap(line, north)).toBeCloseTo(2, 1);
  expect(f!.properties.width_m).toBe(4);
  expect(f!.properties.yielded).toBe("shifted narrowed");
});

test("a street squeezed past a wall for a short way keeps its width", () => {
  const south: Rect = [45, -20, 55, 1], north: Rect = [45, 5, 55, 25];
  const [f] = readRoads(folder([road("osm:1:0", STREET)], [south, north]));
  expect(gap(runsOf(f!)[0]!, south)).toBeCloseTo(2, 1);
  expect(f!.properties.width_m).toBe(5.3);
  expect(f!.properties.yielded).toBe("shifted");
});

test("a junction in a wall moves clear with every street that meets there", () => {
  // Three ways meet 0.3 m inside the north wall of a building.
  const wall: Rect = [40, -30, 80, 0.3];
  const read = readRoads(folder([road("osm:1:0", [[0, 0], [50, 0]]), road("osm:2:0", [[50, 0], [50, 60]]), road("osm:3:0", [[50, 0], [100, 0]])], [wall]));
  const [a, b, c] = read.map((f) => runsOf(f)[0]!);
  expect(a!.at(-1)).toEqual(b![0]!);
  expect(c![0]).toEqual(b![0]!);
  expect(b![0]![0]).toBeCloseTo(50, 6);
  expect(b![0]![1]).toBeCloseTo(1.8, 6);
  for (const line of [a!, b!, c!]) expect(gap(line, wall)).toBeGreaterThanOrEqual(1.5 - 0.02);
  expect(a![0]).toEqual([0, 0]);
  expect(c!.at(-1)).toEqual([100, 0]);
});

test("a street marked bridge, tunnel or passage is left as it is", () => {
  for (const mark of [{ bridge: true }, { tunnel: true }, { passage: true }, { tunnel_kind: "building_passage" }]) {
    const read = readRoads(folder([road("osm:1:0", STREET, mark)], [ACROSS]));
    expect(runsOf(read[0]!)).toEqual([STREET]);
    expect(read[0]!.properties.yielded).toBeUndefined();
  }
});

test("a street that meets a passage inside a building's wall stays joined to it", () => {
  // The passage starts 2 m inside the wall; the street reaches it from outside.
  const read = readRoads(folder([road("osm:1:0", [[0, 0], [32, 0]]), road("osm:1:1", [[32, 0], [70, 0]], { passage: true })], [ACROSS]));
  expect(runsOf(read[0]!)).toEqual([[[0, 0], [32, 0]]]);
  expect(runsOf(read[1]!)).toEqual([[[32, 0], [70, 0]]]);
  // With no passage there, the same street ends at the wall.
  const alone = readRoads(folder([road("osm:1:0", [[0, 0], [32, 0]])], [ACROSS]));
  expect(runsOf(alone[0]!)[0]!.at(-1)![0]).toBeCloseTo(29.5, 1);
});

test("a way that meets a parking structure is left as it is", () => {
  for (const label of [{ kind: "parking_garage", primary_use: "Unclassified" }, { kind: "office", primary_use: "Parking" }]) {
    const source = folder([road("osm:1:0", STREET)], [ACROSS], { "1": label });
    expect(runsOf(readRoads(source)[0]!)).toEqual([STREET]);
  }
});

test("a street yields the same whatever other rows and footprints the data holds", () => {
  const street = road("osm:5:0", [[0, 0], [100, 0]]);
  const alone = yieldRoads([street], [{ rings: [[[30, -20], [70, -20], [70, 2], [30, 2], [30, -20]]], parking: false }]).changed.get(0)!;
  // More streets before it, in another order, and buildings far off, as a wider cut holds.
  const others = [road("osm:9:0", [[0, 500], [100, 500]]), road("osm:8:0", [[300, 0], [300, 90]])];
  const far = [[1000, 1000, 1040, 1040], [30, 480, 70, 502], BESIDE].map(([w, s, e, n]) => ({ rings: [[[w!, s!], [e!, s!], [e!, n!], [w!, n!], [w!, s!]]], parking: false }));
  const wider = yieldRoads([...others, street], far);
  expect(JSON.stringify(wider.changed.get(2))).toBe(JSON.stringify(alone));
});

test("a run after a cut keeps its number and its metres when another cut is made before it", () => {
  const first: Rect = [20, -20, 30, 20], second: Rect = [60, -20, 70, 20];
  const last = (blocks: Rect[]) => readRuns(folder([road("osm:1:0", STREET)], blocks), same).at(-1)!;
  const [one, two] = [last([second]), last([first, second])];
  expect(two.run).toBe(one.run);
  expect(Array.from(two.xz)).toEqual(Array.from(one.xz));
  expect(readRuns(folder([road("osm:1:0", STREET)], [first, second]), same).map((r) => r.run)).toEqual([0, 31000, 71000]);
});

test("a piece wholly inside a building is dropped, and its row stays in its place", () => {
  const source = folder([road("osm:1:0", [[40, 0], [60, 0]]), road("osm:2:0", [[0, 30], [100, 30]])], [ACROSS]);
  const read = readRoads(source);
  expect(read.length).toBe(2);
  expect(runsOf(read[0]!)).toEqual([]);
  expect(read[0]!.properties.yielded).toBe("dropped");
  expect(readRuns(source, same).map((r) => r.line)).toEqual([1]);
  expect(readStreetGraph(source, same).pieces.map((p) => p.id)).toEqual(["osm:1:0", "osm:2:0"]);
});

test("a through street keeps its line, and the building opens along the run inside", () => {
  const source = folder([road("osm:1:0", STREET, THROUGH)], [ACROSS]);
  const [f] = readRoads(source);
  expect(runsOf(f!)).toEqual([STREET]);
  expect(f!.properties.yielded).toBe("opens");
  expect(f!.properties.passage_why).toBe("through street");
  // From half its width before the wall to half its width past the far one.
  const [inside, none] = f!.properties.passage_runs as number[][][];
  expect(none).toBeUndefined();
  expect(inside![0]![0]).toBeGreaterThanOrEqual(24);
  expect(inside![0]![0]).toBeLessThanOrEqual(26);
  expect(inside!.at(-1)![0]).toBeGreaterThanOrEqual(74);
  expect(inside!.at(-1)![0]).toBeLessThanOrEqual(76);
  // The ruins read it as they read a tagged passage, across the street's width.
  const [passage, more] = readPassages({ source, toLattice: same, groundAt: () => 0 });
  expect(more).toBeUndefined();
  expect(passage!.width).toBe(8.6);
  expect([passage!.points[0]!.x, passage!.points.at(-1)!.x]).toEqual([inside![0]![0]!, inside!.at(-1)![0]!]);
  const [run] = readRuns(source, same);
  expect(Array.from(run!.xz)).toEqual(STREET.flat());
  expect([run!.yielded, run!.passage]).toEqual(["opens", "through street"]);
});

test("a through street opens a parking structure too; beside a wall it does not enter it is as it was", () => {
  const garage = readRoads(folder([road("osm:1:0", STREET, THROUGH)], [ACROSS], { "1": { kind: "parking_garage" } }));
  expect(garage[0]!.properties.yielded).toBe("opens");
  // 0.3 m off the wall: near it, not through it.
  const beside = readRoads(folder([road("osm:1:0", STREET, THROUGH)], [[30, -20, 70, -0.3]]));
  expect(beside[0]!.properties.yielded).toBeUndefined();
  expect(beside[0]!.properties.passage_runs).toBeUndefined();
});

test("a local street keeps its line where no shift of 2 m clears its whole width", () => {
  const [f] = readRoads(folder([road("osm:1:0", STREET, LOCAL)], [BESIDE]));
  expect(runsOf(f!)).toEqual([STREET]);
  expect(f!.properties.width_m).toBe(8.6);
  expect(f!.properties.yielded).toBe("opens");
});

test("a narrow local street shifts up to 2 m clear of the wall, and is not narrowed", () => {
  // 3 m wide, its line 0.3 m inside the wall: 2 m puts its whole width clear.
  const wall: Rect = [30, -20, 70, 0.3];
  const [f] = readRoads(folder([road("osm:1:0", STREET, { ...LOCAL, width_m: 3 })], [wall]));
  const line = runsOf(f!)[0]!;
  expect(gap(line, wall)).toBeGreaterThanOrEqual(1.5 - 0.02);
  expect(Math.max(...line.map((p) => Math.abs(p[1]!)))).toBeLessThanOrEqual(2);
  expect([f!.properties.width_m, f!.properties.yielded]).toEqual([3, "shifted"]);
  // A metre inside, 2 m is not enough: it keeps its line and the building opens.
  const deeper = readRoads(folder([road("osm:1:0", STREET, { ...LOCAL, width_m: 3 })], [[30, -20, 70, 1]]));
  expect(runsOf(deeper[0]!)).toEqual([STREET]);
  expect(deeper[0]!.properties.yielded).toBe("opens");
});

/** A street bending at (100, 0) toward (180, 40), and a block whose corner its line runs a metre inside for 12 m. */
const BEND = [[0, 0], [100, 0], [180, 40]], CORNER: Rect = [85, -20, 97, 1];
/** The furthest a line strays from another, looked at every quarter metre. */
function strays(line: number[][], from: number[][]): number {
  let most = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1] as [number, number], [bx, bz] = line[i] as [number, number], steps = Math.ceil(Math.hypot(bx - ax, bz - az) * 4);
    for (let k = 0; k <= steps; k++) {
      const x = ax + ((bx - ax) * k) / steps, z = az + ((bz - az) * k) / steps;
      let near = Infinity;
      for (let j = 1; j < from.length; j++) {
        const [cx, cz] = from[j - 1] as [number, number], ex = from[j]![0]! - cx, ez = from[j]![1]! - cz;
        const t = Math.max(0, Math.min(1, ((x - cx) * ex + (z - cz) * ez) / (ex * ex + ez * ez)));
        near = Math.min(near, Math.hypot(x - cx - ex * t, z - cz - ez * t));
      }
      most = Math.max(most, near);
    }
  }
  return most;
}

test("a street clipping a building's corner on a bend shifts clear, its ends kept", () => {
  for (const kind of [LOCAL, THROUGH]) {
    const source = folder([road("osm:1:0", BEND, kind)], [CORNER]);
    const [f] = readRoads(source);
    const line = runsOf(f!)[0]!;
    expect([line[0], line.at(-1)]).toEqual([[0, 0], [180, 40]]);
    // Its line half a metre off the wall, by no more than 2.5 m; its width as it was and nothing opened.
    expect(gap(line, CORNER)).toBeGreaterThanOrEqual(0.5 - 0.02);
    expect(strays(line, BEND)).toBeLessThanOrEqual(2.5 + 0.01);
    expect([f!.properties.yielded, f!.properties.width_m, f!.properties.passage_runs]).toEqual(["shifted clip", 8.6, undefined]);
    expect(yieldRoads([road("osm:1:0", BEND, kind)], readFootprints(source)).count).toMatchObject({ shifted: 1, clips: 1, opened: 0 });
  }
  // The same line whatever else the data holds.
  const street = road("osm:5:0", BEND, THROUGH), corner = { rings: [[[85, -20], [97, -20], [97, 1], [85, 1], [85, -20]]], parking: false };
  const far = { rings: [[[1000, 1000], [1040, 1000], [1040, 1040], [1000, 1040], [1000, 1000]]], parking: false };
  const wider = yieldRoads([road("osm:9:0", [[0, 500], [100, 500]]), street], [far, corner]).changed.get(1);
  expect(JSON.stringify(wider)).toBe(JSON.stringify(yieldRoads([street], [corner]).changed.get(0)));
});

test("a deep, long or straight run keeps its line and opens the building", () => {
  // 3 m inside; 1 m inside for 57 m; and the clip on a street that runs straight past it.
  for (const [line, block] of [[BEND, [85, -20, 97, 3]], [BEND, [40, -20, 97, 1]], [[[0, 0], [200, 0]], CORNER]] as [number[][], Rect][]) {
    const [f] = readRoads(folder([road("osm:1:0", line, THROUGH)], [block]));
    expect(runsOf(f!)).toEqual([line]);
    expect(f!.properties.yielded).toBe("opens");
  }
});

test("a clip with no room to shift keeps its line and opens the building", () => {
  // A building over the street's far side, and a side street joining 3 m past the clip.
  const over = readRoads(folder([road("osm:1:0", BEND, THROUGH)], [CORNER, [80, 2.5, 105, 20]]));
  const joined = readRoads(folder([road("osm:1:0", BEND, THROUGH), road("osm:2:0", [[100, 0], [100, -60]], THROUGH)], [CORNER]));
  for (const [f] of [over, joined]) {
    expect(runsOf(f!)).toEqual([BEND]);
    expect(f!.properties.yielded).toBe("opens");
  }
});

test("a local street of one lane yields as a small way does", () => {
  const [f] = readRoads(folder([road("osm:1:0", STREET, { ...LOCAL, lanes: 1 })], [ACROSS]));
  expect(f!.properties.yielded).toBe("cut");
  expect(runsOf(f!).length).toBe(2);
});

test("a small way's mouth on a through street under a building stays joined; a long run inside ends at the wall", () => {
  const avenue = road("osm:1:0", [[0, 0], [50, 0], [100, 0]], THROUGH), alley = [[50, 60], [50, 0]];
  // A station 6 m deep over the avenue: the alley's last 3 m are under it.
  const thin = readRoads(folder([avenue, road("osm:2:0", alley)], [[30, -3, 70, 3]]));
  expect(runsOf(thin[1]!)).toEqual([alley]);
  expect(thin[0]!.properties.yielded).toBe("opens");
  // A block 40 m deep: the alley stops at its wall.
  const deep = readRoads(folder([avenue, road("osm:2:0", alley)], [ACROSS]));
  expect(runsOf(deep[1]!).length).toBe(1);
  expect(runsOf(deep[1]!)[0]!.at(-1)![1]).toBeCloseTo(20.5, 1);
});

test("a small way that serves a lot's stalls is not cut", () => {
  const aisle = { mtfcc: "S1780" };
  const source = folder([road("osm:1:0", STREET, aisle)], [ACROSS], undefined, { "stalls.json": [{ lot: "a", e: 50, n: 6, fe: 50, fn: 3 }] });
  expect(runsOf(readRoads(source)[0]!)).toEqual([STREET]);
  expect(yieldRoads([road("osm:1:0", STREET, aisle)], readFootprints(source), [[50, 3]]).count).toMatchObject({ stalls: 1, cut: 0, dropped: 0 });
  expect(yieldRoads([road("osm:1:0", STREET, aisle)], readFootprints(source), []).count).toMatchObject({ stalls: 0, cut: 1 });
});

test("a small way runs on through a footprint the ruins lay nothing on", () => {
  // 3 m by 1.2 m: no 4 m tile, no wall and no heap of rubble fits.
  const [f] = readRoads(folder([road("osm:1:0", STREET)], [[45, -0.6, 48, 0.6]]));
  expect(runsOf(f!)).toEqual([STREET]);
  expect(f!.properties.yielded).toBeUndefined();
  // 12 m by 3 m keeps a row of walls down its middle: the way still yields to it.
  const [walled] = readRoads(folder([road("osm:1:0", STREET)], [[40, -1.5, 52, 1.5]]));
  expect(walled!.properties.yielded).toBeDefined();
});

test("a small way runs on through a named place the ruins keep as ground", () => {
  const source = folder([road("osm:1:0", STREET)], [ACROSS]);
  mkdirSync(join(source, "ruins"));
  writeFileSync(join(source, "ruins/places.json"), JSON.stringify([{ id: "seats", name: "Seats", footprint: 1, layout: "ground" }]));
  expect(runsOf(readRoads(source)[0]!)).toEqual([STREET]);
});

/** An avenue along n = 0 and an alley north from it to n = 64, a block across the alley from n = 30 to 60. */
const ALLEY = [[0, 0], [0, 64]], OVER: Rect = [-20, 30, 20, 60];
const corner = (more: Record<string, unknown> = {}): string => folder([road("osm:1:0", [[-90, 0], [0, 0], [90, 0]], THROUGH), road("osm:2:0", ALLEY)], [OVER], undefined, more);

test("the street and the crossing the data painted for a way that is gone are taken up", () => {
  const source = corner();
  // The alley ends at the wall; what is left past the block is under 6 m and dropped with it.
  const [left, none] = runsOf(readRoads(source)[1]!);
  expect(none).toBeUndefined();
  expect(left!.at(-1)![1]).toBeCloseTo(29.5, 1);
  const grid = gridAt([-100, -100, 100, 100]), at = (e: number, n: number): number => ((100 - n) / 2) * grid.nx + (e + 100) / 2;
  const roads = new Uint8Array(grid.nx * grid.nz), use = new Uint8Array(roads.length);
  for (let n = -100; n <= 100; n += 2) for (let e = -100; e <= 100; e += 2) {
    if (Math.abs(n) <= 4 || (Math.abs(e) <= 2 && n >= 0 && n <= 64)) roads[at(e, n)] = 1;
  }
  // A crossing over the alley's far end, and one over the part that stays.
  for (const e of [-4, -2, 0, 2, 4]) [use[at(e, 62)], use[at(e, 10)]] = [2, 2];
  const gone = goneOf(source)!;
  const taken = takeUp(gone.bands, gone.own, gone.walked, grid, roads, use);
  expect([roads[at(0, 40)], roads[at(2, 32)], roads[at(0, 62)], use[at(0, 62)]]).toEqual([0, 0, 0, 0]);
  expect([roads[at(0, 20)], roads[at(0, 28)], roads[at(0, 0)], roads[at(40, 0)], roads[at(40, 4)], use[at(0, 10)]]).toEqual([1, 1, 1, 1, 1, 2]);
  expect(taken.road).toBeGreaterThan(30);
  expect(taken.crossing).toBeGreaterThanOrEqual(3);
  expect(taken.walk).toBe(0);
});

test("a crossing and a stop sign on a way that is gone go with it; those on what stays are kept", () => {
  const crossing = (n: number): object => ({ type: "Feature", geometry: { type: "LineString", coordinates: [[-4, n], [4, n]] }, properties: { kind: "crossing", drawn: false, width_m: 3 } });
  const stop = (n: number): object => ({ e: 0, n, kind: "stop", approaches: [{ road: "osm:2:0", travel: [0, -1] }] });
  const graph = readStreetGraph(corner({ "walks.geojson": { features: [crossing(62), crossing(10)] }, "controls.json": [stop(62), stop(6)] }), same);
  expect(graph.crossings.map((c) => c.az)).toEqual([10]);
  expect(graph.marked.map((m) => [m.z, m.governs.length])).toEqual([[6, 1]]);
});
