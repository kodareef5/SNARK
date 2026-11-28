// A way to a door and the neighbours' walls (tools/mapworld/ruin-access.ts, ruin-clearance.ts): the planner keeps a way
// off every other outline where it can, and a way a neighbour's wall still stands in is given up, not cleared through it.

import { expect, test } from "bun:test";
import { ruinKind, type RuinShape } from "../../content/ruins.ts";
import { gridAt } from "../../tools/mapworld/base.ts";
import { S } from "../../tools/mapworld/ground.ts";
import { know } from "../../tools/mapworld/known.ts";
import { gradeRoadEntrances, type RoadEntrance } from "../../tools/mapworld/bridge-earthwork.ts";
import { accessPlanner, entranceTops, hugs, NEIGHBOUR_CLEAR } from "../../tools/mapworld/ruin-access.ts";
import { clearCirculation } from "../../tools/mapworld/ruin-clearance.ts";
import { Mason, type Frame } from "../../tools/mapworld/ruin-geometry.ts";
import type { RuinRecord } from "../../tools/mapworld/ruins.ts";
import type { Site, StaticPiece } from "../../tools/mapworld/statics.ts";

/** A rectangle's ring as its points' x and z. */
const ring = (x0: number, z0: number, x1: number, z1: number): number[] => [x0, z0, x1, z0, x1, z1, x0, z1, x0, z0];

test("a way hugs an outline it runs within half a metre of, or crosses; one further off does not", () => {
  const neighbour = [ring(10, 0, 20, 30)];
  expect(NEIGHBOUR_CLEAR).toBe(0.5);
  expect(hugs({ x: 9.7, z: -10 }, { x: 9.7, z: 40 }, neighbour)).toBe(true);
  expect(hugs({ x: 9.4, z: -10 }, { x: 9.4, z: 40 }, neighbour)).toBe(false);
  expect(hugs({ x: 0, z: 15 }, { x: 30, z: 15 }, neighbour)).toBe(true);
  // Past its corner by less than half a metre; and with no room asked, only a crossing counts.
  expect(hugs({ x: 0, z: 30.3 }, { x: 30, z: 30.3 }, neighbour)).toBe(true);
  expect(hugs({ x: 0, z: 30.3 }, { x: 30, z: 30.3 }, neighbour, 0)).toBe(false);
  expect(hugs({ x: 0, z: 29 }, { x: 30, z: 29 }, neighbour, 0)).toBe(true);
});

test("a door takes the street whose way keeps off a neighbour's wall; with no other street, the way along it", () => {
  // A door at 132, 148 on level ground, a street sample 24 m north of it and one 8 m west of that, and a neighbour whose
  // wall runs 0.4 m beside the straight way: none of its samples is on the way.
  const grid = gridAt([0, 0, 256, 256]), n = grid.nx * grid.nz;
  const at = (x: number, z: number): number => Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2);
  const frame: Frame = { x: 128, z: 128, yaw: 0, c: 1, s: 0, width: 40, depth: 40, rings: [[[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]]] };
  const plan = (streets: readonly [number, number][], wall: number | null): { x: number; z: number } | null => {
    const surface = new Uint8Array(n), height = new Float32Array(n).fill(10), owner = new Int32Array(n).fill(-1);
    for (const [x, z] of streets) surface[at(x, z)] = S.STREET;
    if (wall !== null) for (let z = 152; z <= 168; z += 2) for (let x = Math.ceil(wall / 2) * 2; x <= 144; x += 2) owner[at(x, z)] = 1;
    const footprints = [null, { building: { rings: wall === null ? [] : [[[wall, 151], [144, 151], [144, 169], [wall, 169], [wall, 151]]] } }];
    const site = { ground: { grid, surface, height, water: new Uint8Array(n), heaps: { owner } }, groundAt: () => 10, footprints, toLattice: (e: number, north: number) => [e, north] } as unknown as Site;
    const m = new Mason(frame, 10);
    m.entries.push({ x: 132, y: 10, z: 148, yaw: 0, coreX: 132, coreZ: 144 });
    return accessPlanner(site, [], [], new Set())(m, 0)[0]?.street ?? null;
  };
  const both: [number, number][] = [[132, 172], [124, 172]];
  expect(plan(both, null)).toMatchObject({ x: 132, z: 172 });
  expect(plan(both, 132.4)).toMatchObject({ x: 124, z: 172 });
  // With 2 m between the way and the wall the nearer street is taken.
  expect(plan(both, 134)).toMatchObject({ x: 132, z: 172 });
  expect(plan([[132, 172]], 132.4)).toMatchObject({ x: 132, z: 172 });
});

const piece = (shape: RuinShape, x: number, y: number, z: number, yaw = 0): StaticPiece => ({ kind: ruinKind(shape), x, y, z, yaw });

test("a way a neighbour's wall stands in is given up with what was laid for it, and the wall stays", () => {
  // A house with a wall along x = 100 from z = 100 to 116, and a neighbour's way to its door up that wall.
  const house = (): StaticPiece[] => [0, 1, 2, 3].map((k) => { const p = piece("wall4", 100, 1.4, 102 + k * 4, 90); know(p, 0, k, 0); return p; });
  const records = (pieces: StaticPiece[], wayX: number): RuinRecord[] => {
    const way = { street: { x: wayX, y: 0, z: 90 }, door: { x: wayX, y: 0, z: 124 }, core: { x: wayX, y: 0, z: 128 }, ramp: 1 };
    // The slabs the planner laid along the way: pieces no tile placed.
    pieces.push(piece("floor4", wayX, -0.2, 106), piece("floor4", wayX, -0.2, 110));
    const a = { id: 1, firstPiece: 0, blocks: 4, x: 104, y: 0, z: 108, yaw: 0, width: 8, depth: 16, approaches: [], entries: [], rooms: [], escapes: [], routes: [] };
    const b = { id: 2, firstPiece: 4, blocks: 2, x: wayX, y: 0, z: 130, yaw: 0, width: 8, depth: 8, approaches: [way], entries: [], rooms: [], escapes: [], routes: [] };
    return [a, b] as unknown as RuinRecord[];
  };
  const along = house(), close = records(along, 99.6);
  clearCirculation(along, close, 0);
  expect(along.map((p) => p.kind.split("_")[1])).toEqual(["wall4", "wall4", "wall4", "wall4"]);
  expect([close[1]!.approaches, close[1]!.blocks]).toEqual([[], 0]);
  // Two metres off the wall the way stays, and so does everything else.
  const clear = house(), off = records(clear, 98);
  clearCirculation(clear, off, 0);
  expect([clear.length, off[1]!.approaches.length, off[1]!.blocks]).toEqual([6, 1, 2]);
});

test("a neighbour's lobby and shop front stand in a way as its walls do: the way is given up", () => {
  // A house fronted along x = 100 by a lobby and a shop, 8 m each, and a neighbour's way up the front 0.4 m off it.
  const pieces = [piece("zlobby", 100, 2, 104, 90), piece("zstore", 100, 2, 112, 90)];
  pieces.forEach((p, k) => know(p, 0, k, 0));
  const way = { street: { x: 99.6, y: 0, z: 90 }, door: { x: 99.6, y: 0, z: 124 }, core: { x: 99.6, y: 0, z: 128 }, ramp: 1 };
  pieces.push(piece("floor4", 99.6, -0.2, 108));
  const records = [{ id: 1, firstPiece: 0, blocks: 2, x: 104, y: 0, z: 108, yaw: 0, width: 8, depth: 16, approaches: [], entries: [], rooms: [], escapes: [], routes: [] }, { id: 2, firstPiece: 2, blocks: 1, x: 99.6, y: 0, z: 130, yaw: 0, width: 8, depth: 8, approaches: [way], entries: [], rooms: [], escapes: [], routes: [] }] as unknown as RuinRecord[];
  clearCirculation(pieces, records, 0);
  expect(pieces.map((p) => p.kind.split("_")[1])).toEqual(["zlobby", "zstore"]);
  expect([records[1]!.approaches, records[1]!.blocks]).toEqual([[], 0]);
});

test("a way whose leg from the door in to the core a neighbour's wall stands in is given up", () => {
  // The house's wall along x = 100; the neighbour's door at x = 98, its core 8 m in, through that wall.
  const pieces = [0, 1, 2, 3].map((k) => { const p = piece("wall4", 100, 1.4, 102 + k * 4, 90); know(p, 0, k, 0); return p; });
  const way = { street: { x: 90, y: 0, z: 108 }, door: { x: 98, y: 0, z: 108 }, core: { x: 106, y: 0, z: 108 }, ramp: 1 };
  const records = [{ id: 1, firstPiece: 0, blocks: 4, x: 104, y: 0, z: 108, yaw: 0, width: 8, depth: 16, approaches: [], entries: [], rooms: [], escapes: [], routes: [] }, { id: 2, firstPiece: 4, blocks: 0, x: 94, y: 0, z: 108, yaw: 0, width: 8, depth: 8, approaches: [way], entries: [], rooms: [], escapes: [], routes: [] }] as unknown as RuinRecord[];
  clearCirculation(pieces, records, 0);
  expect([pieces.length, records[1]!.approaches]).toEqual([4, []]);
});

test("a door's way keeps off the uprights of a building planned before it, outline or none", () => {
  // As above, with no neighbour's outline: a wall planned before stands 0.6 m beside the straight way north.
  const grid = gridAt([0, 0, 256, 256]), n = grid.nx * grid.nz;
  const at = (x: number, z: number): number => Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2);
  const frame: Frame = { x: 128, z: 128, yaw: 0, c: 1, s: 0, width: 40, depth: 40, rings: [[[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]]] };
  const plan = (stood: boolean): { x: number; z: number } | null => {
    const surface = new Uint8Array(n);
    for (const [x, z] of [[132, 172], [124, 172]] as const) surface[at(x, z)] = S.STREET;
    const site = { ground: { grid, surface, height: new Float32Array(n).fill(10), water: new Uint8Array(n), heaps: { owner: new Int32Array(n).fill(-1) } }, groundAt: () => 10, footprints: [], toLattice: (e: number, north: number) => [e, north] } as unknown as Site;
    const planner = accessPlanner(site, [], [], new Set());
    if (stood) {
      const before = new Mason({ x: 0, z: 0, yaw: 0, c: 1, s: 0, width: 4, depth: 4, rings: [[[200, 200], [201, 200], [201, 201], [200, 200]]] }, 10);
      before.put("wall4", 132.6, 1.4, 160, "concrete", 90);
      planner.stand(before, 1);
    }
    const m = new Mason(frame, 10);
    m.entries.push({ x: 132, y: 10, z: 148, yaw: 0, coreX: 132, coreZ: 144 });
    return planner(m, 0)[0]?.street ?? null;
  };
  expect(plan(false)).toMatchObject({ x: 132, z: 172 });
  expect(plan(true)).toMatchObject({ x: 124, z: 172 });
});

test("a door's way that a highway's ground would bury is not planned", () => {
  // As above, with ground at 10 m but a highway's strip 1 m higher across the straight way north, which no grading cuts.
  const grid = gridAt([0, 0, 256, 256]), n = grid.nx * grid.nz;
  const at = (x: number, z: number): number => Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2);
  const frame: Frame = { x: 128, z: 128, yaw: 0, c: 1, s: 0, width: 40, depth: 40, rings: [[[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]]] };
  const plan = (bank: number): { x: number; z: number } | null => {
    const surface = new Uint8Array(n), height = new Float32Array(n).fill(10);
    for (const [x, z] of [[132, 172], [124, 172]] as const) surface[at(x, z)] = S.STREET;
    for (let z = 158; z <= 162; z += 2) for (let x = 130; x <= 134; x += 2) [surface[at(x, z)], height[at(x, z)]] = [S.HIGHWAY, 10 + bank];
    const site = { ground: { grid, surface, height, water: new Uint8Array(n), heaps: { owner: new Int32Array(n).fill(-1) } }, groundAt: (x: number, z: number) => height[at(x, z)]!, footprints: [], toLattice: (e: number, north: number) => [e, north] } as unknown as Site;
    const m = new Mason(frame, 10);
    m.entries.push({ x: 132, y: 10, z: 148, yaw: 0, coreX: 132, coreZ: 144 });
    return accessPlanner(site, [], [], new Set())(m, 0)[0]?.street ?? null;
  };
  // Half a metre under it is a step up and down; a metre is a ramp buried under a road.
  expect(plan(0.5)).toMatchObject({ x: 132, z: 172 });
  expect(plan(1)).toMatchObject({ x: 124, z: 172 });
});

test("a door's way over a bridge's road ground a step off its level is not planned", () => {
  // As above, the strip across the straight way north now a bridge's road ground, kept from grading, under the way's level.
  const grid = gridAt([0, 0, 256, 256]), n = grid.nx * grid.nz;
  const at = (x: number, z: number): number => Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2);
  const frame: Frame = { x: 128, z: 128, yaw: 0, c: 1, s: 0, width: 40, depth: 40, rings: [[[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]]] };
  const plan = (under: number): { x: number; z: number } | null => {
    const surface = new Uint8Array(n), height = new Float32Array(n).fill(10), kept = new Set<number>();
    for (const [x, z] of [[132, 172], [124, 172]] as const) surface[at(x, z)] = S.STREET;
    for (let z = 158; z <= 162; z += 2) for (let x = 130; x <= 134; x += 2) { kept.add(at(x, z)); height[at(x, z)] = 10 - under; }
    const site = { ground: { grid, surface, height, water: new Uint8Array(n), heaps: { owner: new Int32Array(n).fill(-1) } }, groundAt: (x: number, z: number) => height[at(x, z)]!, footprints: [], toLattice: (e: number, north: number) => [e, north] } as unknown as Site;
    const m = new Mason(frame, 10);
    m.entries.push({ x: 132, y: 10, z: 148, yaw: 0, coreX: 132, coreZ: 144 });
    return accessPlanner(site, [], [], kept)(m, 0)[0]?.street ?? null;
  };
  expect(plan(0.3)).toMatchObject({ x: 132, z: 172 });
  expect(plan(0.6)).toMatchObject({ x: 124, z: 172 });
});

test("a door laid twice is walked in by one way", () => {
  const grid = gridAt([0, 0, 256, 256]), n = grid.nx * grid.nz;
  const at = (x: number, z: number): number => Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2);
  const frame: Frame = { x: 128, z: 128, yaw: 0, c: 1, s: 0, width: 40, depth: 40, rings: [[[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]]] };
  const surface = new Uint8Array(n);
  for (const [x, z] of [[132, 172], [124, 172]] as const) surface[at(x, z)] = S.STREET;
  const site = { ground: { grid, surface, height: new Float32Array(n).fill(10), water: new Uint8Array(n), heaps: { owner: new Int32Array(n).fill(-1) } }, groundAt: () => 10, footprints: [], toLattice: (e: number, north: number) => [e, north] } as unknown as Site;
  const m = new Mason(frame, 10);
  // Two stacks' lanes end at one door, each to its own core.
  m.entries.push({ x: 132, y: 10, z: 148, yaw: 0, coreX: 132, coreZ: 144 }, { x: 132, y: 10, z: 148, yaw: 0, coreX: 124, coreZ: 140 });
  expect(accessPlanner(site, [], [], new Set())(m, 0).map((a) => [a.door.x, a.door.z, a.core.z])).toEqual([[132, 148, 144]]);
});

test("a door's way under a road's entrance the ruins will raise is not planned", () => {
  // As above, with a road's entrance running east from 136, 166: the ground under its first slabs is raised to their top.
  const grid = gridAt([0, 0, 256, 256]), n = grid.nx * grid.nz;
  const at = (x: number, z: number): number => Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2);
  const frame: Frame = { x: 128, z: 128, yaw: 0, c: 1, s: 0, width: 40, depth: 40, rings: [[[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]]] };
  const site = (): Site => {
    const surface = new Uint8Array(n), height = new Float32Array(n).fill(10);
    for (const [x, z] of [[132, 172], [124, 172]] as const) surface[at(x, z)] = S.STREET;
    return { ground: { grid, surface, height, water: new Uint8Array(n), gaps: new Uint8Array(n), heaps: { owner: new Int32Array(n).fill(-1) } }, groundAt: (x: number, z: number) => height[at(x, z)]!, footprints: [], toLattice: (e: number, north: number) => [e, north] } as unknown as Site;
  };
  const entrance = (top: number): RoadEntrance => ({ x: 136, y: top, z: 166, dx: 1, dz: 0, width: 4, slabs: [138, 142, 146, 150].map((x) => piece("floor4", x, top - 0.2, 166)) });
  const plan = (top: number): { x: number; z: number } | null => {
    const m = new Mason(frame, 10), s = site();
    m.entries.push({ x: 132, y: 10, z: 148, yaw: 0, coreX: 132, coreZ: 144 });
    return accessPlanner(s, [], [], new Set(), entranceTops(s, [entrance(top)]))(m, 0)[0]?.street ?? null;
  };
  // Raised 0.3 m it is a step; 1 m buries the straight way.
  expect(plan(10.3)).toMatchObject({ x: 132, z: 172 });
  expect(plan(11)).toMatchObject({ x: 124, z: 172 });
  // The raise foreseen is the one the entrance's earthwork makes.
  const s = site(), tops = entranceTops(s, [entrance(11)]);
  gradeRoadEntrances(s, [entrance(11)]);
  for (let i = 0; i < n; i++) {
    const t = tops.get(i)?.tops[0];
    expect(s.ground.height[i]).toBeCloseTo(t ? 10 + (t.top - 0.02 - 10) * t.fade : 10, 4);
  }
});

test("a building's ways leave each other's slabs where one runs under the other", () => {
  // Way 0 rises from 0 to 0.5 m north along x = 100; way 1 runs east at 0.5 m on a slab over way 0's foot.
  const ways = [
    { street: { x: 100, y: 0, z: 100 }, door: { x: 100, y: 0.5, z: 116 }, core: { x: 100, y: 0.5, z: 120 }, ramp: 0.5 },
    { street: { x: 92, y: 0.5, z: 102 }, door: { x: 108, y: 0.5, z: 102 }, core: { x: 108, y: 0.5, z: 110 }, ramp: 1 },
  ];
  const left = (tiled: boolean): number => {
    const pieces = [piece("floor4", 100, 0.3, 102)];
    if (tiled) know(pieces[0]!, 0, 0, 0);
    clearCirculation(pieces, [{ id: 1, firstPiece: 0, blocks: 1, x: 104, y: 0.5, z: 112, yaw: 0, width: 8, depth: 8, approaches: ways, entries: [], rooms: [], escapes: [], routes: [] }] as unknown as RuinRecord[], 0);
    return pieces.length;
  };
  expect(left(false)).toBe(1);
  // A slab of the building's own tiles there stands in the low way and is taken.
  expect(left(true)).toBe(0);
});
