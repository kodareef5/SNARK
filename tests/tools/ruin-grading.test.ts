// A building's grading leaves the streets alone (tools/mapworld/ruins.ts, passages.ts): a street through a building runs
// straight between the streets at its walls, and the cuts round a building's rooms and ways stop at the street's ground.

import { expect, test } from "bun:test";
import { gridAt } from "../../tools/mapworld/base.ts";
import { S } from "../../tools/mapworld/ground.ts";
import { DEPART, gradePassages, passageBand, type Passage } from "../../tools/mapworld/passages.ts";
import { gradeApproaches } from "../../tools/mapworld/ruin-access.ts";
import { frameOfRings, tilesOf, worldPoint, type Frame } from "../../tools/mapworld/ruin-geometry.ts";
import { cutToFloors, dropUnfloored, groundWalks, heldRings, levelFloor, type RuinRecord } from "../../tools/mapworld/ruins.ts";
import type { Site } from "../../tools/mapworld/statics.ts";

const grid = gridAt([0, 0, 256, 256]), n = grid.nx * grid.nz;
const at = (x: number, z: number): number => Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2);
/** Building 0's footprint, 40 by 32 m round (120, 128). */
const frame: Frame = { x: 120, z: 128, yaw: 0, c: 1, s: 0, width: 40, depth: 32, rings: [[[-20, -16], [20, -16], [20, 16], [-20, 16], [-20, -16]]] };

/** Open ground rising 0.1 m a metre to the east, with building 0's floor from x 100 to 140 and z 112 to 144. */
function hillside(): Site {
  const height = new Float32Array(n), surface = new Uint8Array(n).fill(S.OPEN), owner = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) height[i] = 10 + 0.1 * (grid.x1 - (i % grid.nx) * 2);
  for (let z = 112; z <= 144; z += 2) for (let x = 100; x <= 140; x += 2) {
    surface[at(x, z)] = S.FLOOR;
    owner[at(x, z)] = 0;
  }
  return { ground: { grid, height, surface, water: new Uint8Array(n), lakes: null, heaps: { owner } } } as unknown as Site;
}
/** A mound 2 m high under the building's middle, so a straight grade is not the ground as it lay. */
function mound(site: Site): void {
  const { height } = site.ground;
  for (let z = 112; z <= 144; z += 2) for (let x = 110; x <= 130; x += 2) height[at(x, z)] = height[at(x, z)]! + 2;
}
const along = (to: number): Passage => ({ points: [{ x: 90, y: 0, z: 128 }, { x: to, y: 0, z: 128 }], width: 6 });

test("a passage on a slope runs straight wall to wall, near its floor; the floor beside stays level", () => {
  const site = hillside(), { height, surface } = site.ground;
  mound(site);
  // A street 6 m wide along z = 128 that runs through the building from west to east.
  for (let x = 80; x <= 160; x += 2) for (const z of [126, 128, 130]) if (surface[at(x, z)] !== S.FLOOR) surface[at(x, z)] = S.STREET;
  const passage = along(150);
  levelFloor(site, frame, 0, 20, passageBand(grid, [passage]));
  // The floor is levelled but for the street's band, which keeps its mound until it is graded.
  expect([height[at(120, 124)]!, height[at(120, 126)]!]).toEqual([20, 24]);
  gradePassages(site, [passage], new Map([[0, 20]]));
  // The street is at 19.8 m a sample west of the west wall and at 24.2 m a sample east of the east wall; inside, never
  // more than DEPART off the floor's 20 m.
  expect(DEPART).toBe(1.25);
  for (let x = 100; x <= 140; x += 2) for (const z of [126, 128, 130]) expect(height[at(x, z)]!).toBeCloseTo(Math.min(21.25, 19.8 + 0.1 * (x - 98)), 4);
  for (let x = 100; x <= 140; x += 2) for (const z of [112, 124, 132, 144]) expect(height[at(x, z)]).toBe(20);
  expect(height[at(96, 128)]!).toBeCloseTo(19.6, 4);
});

test("a passage ending inside a building has its band floored with the rest; over none it keeps its ground", () => {
  const site = hillside(), { height, surface } = site.ground;
  mound(site);
  const before = Float32Array.from(height);
  gradePassages(site, [along(150)], new Map());
  expect(height).toEqual(before);
  gradePassages(site, [along(116)], new Map([[0, 20]]));
  for (const i of passageBand(grid, [along(116)])) expect(height[i]).toBe(surface[i] === S.FLOOR ? 20 : before[i]!);
});

test("cuts round a room and a corridor lower the floor, not the street or sidewalk", () => {
  const site = hillside(), { height, surface } = site.ground;
  // North of the wall at z = 144 a sidewalk, then a street with a crossing from x 108 to 112; a yard sample at x 114.
  for (let x = 96; x <= 144; x += 2) {
    surface[at(x, 146)] = S.SIDEWALK;
    surface[at(x, 148)] = x >= 108 && x <= 112 ? S.CROSSWALK : S.STREET;
  }
  surface[at(114, 146)] = S.OPEN;
  const before = Float32Array.from(height);
  // A room's point on the wall and a way from a door in the wall to its core, at 15 m, under all the ground round them.
  const record = { y: 15, rooms: [{ kind: "lobby", points: [{ x: 110, y: 15, z: 144 }] }], routes: [],
    approaches: [{ street: { x: 130, y: 15, z: 160 }, door: { x: 130, y: 15, z: 144 }, core: { x: 130, y: 15, z: 136 }, ramp: 1 }] } as unknown as RuinRecord;
  cutToFloors(site, [record], new Set([at(108, 140)]));
  const kept = (x: number, z: number): boolean => height[at(x, z)] === before[at(x, z)];
  // The room reaches two samples round its point, the way one round each of its points.
  for (let x = 106; x <= 114; x += 2) {
    expect(kept(x, 148)).toBe(true);
    expect(kept(x, 146)).toBe(x !== 114);
    for (const z of [140, 142, 144]) expect(height[at(x, z)]).toBe(x === 108 && z === 140 ? before[at(x, z)]! : 15);
  }
  for (let x = 128; x <= 132; x += 2) {
    expect(kept(x, 146)).toBe(true);
    for (let z = 134; z <= 144; z += 2) expect(height[at(x, z)]).toBe(15);
  }
});

test("a way to a door graded across a highway's bank leaves the highway's ground as it was", () => {
  const site = hillside(), { height, surface } = site.ground;
  // A highway on a bank 6 m high along z = 160, north of building 0's door at (120, 144).
  for (let x = 80; x <= 160; x += 2) for (const z of [158, 160, 162]) { surface[at(x, z)] = S.HIGHWAY; height[at(x, z)] = height[at(x, z)]! + 6; }
  const bank = [158, 160, 162].map((z) => height[at(120, z)]!);
  const way = { street: { x: 120, y: height[at(120, 170)]!, z: 170 }, door: { x: 120, y: 20, z: 144 }, core: { x: 120, y: 20, z: 136 }, ramp: 1 };
  gradeApproaches(site, [way], 0, new Set(), true);
  expect([158, 160, 162].map((z) => height[at(120, z)]!)).toEqual(bank);
  // Without the street ground spared, the same way cuts the bank.
  gradeApproaches(site, [way], 0, new Set());
  expect(Math.min(...[158, 160, 162].map((z) => height[at(120, z)]!))).toBeLessThan(Math.min(...bank));
});

test("a crossing painted over a highway is spared with it: a way's grade leaves no ridge", () => {
  // A road along z = 160 with a crosswalk across it at x 120 and 122, under a way rising 4 m to building 0's door.
  const crossing = (road: number): number[] => {
    const site = hillside(), { height, surface } = site.ground;
    for (let x = 80; x <= 160; x += 2) for (const z of [158, 160, 162]) surface[at(x, z)] = x === 120 || x === 122 ? S.CROSSWALK : road;
    const street = { x: 121, y: height[at(120, 170)]!, z: 170 }, before = [120, 122].map((x) => height[at(x, 160)]!);
    gradeApproaches(site, [{ street, door: { x: 121, y: street.y + 4, z: 144 }, core: { x: 121, y: street.y + 4, z: 136 }, ramp: 1 }], 0, new Set(), true);
    return [120, 122].map((x, k) => Math.round((height[at(x, 160)]! - before[k]!) * 100) / 100);
  };
  expect(crossing(S.HIGHWAY)).toEqual([0, 0]);
  // Over a street, which a way grades as it meets it, the crossing is graded with the rest.
  expect(Math.min(...crossing(S.STREET))).toBeGreaterThan(1);
});

test("a passage's stretch a ground storey is walked across stays at its floor", () => {
  const passage = along(150);
  // A room of the ground storey crossing the street's band, a way from a door to its core along it, and a room upstairs.
  const room = (y: number) => ({ kind: "suites", points: [{ x: 120, y, z: 118 }, { x: 120, y, z: 138 }] });
  const way = { street: { x: 96, y: 20, z: 128 }, door: { x: 100, y: 20, z: 128 }, core: { x: 116, y: 20, z: 128 }, ramp: 1 };
  const walks = (rooms: object[], approaches: object[]): Set<number> => groundWalks(grid, [{ y: 20, rooms, escapes: [], approaches }] as unknown as RuinRecord[]);
  const graded = (walked: Set<number>): number[] => {
    const site = hillside();
    levelFloor(site, frame, 0, 20, passageBand(grid, [passage]));
    gradePassages(site, [passage], new Map([[0, 20]]), walked);
    return [108, 130].map((x) => Math.round(site.ground.height[at(x, 128)]! * 100) / 100);
  };
  // Unwalked, it runs from 19.8 m at the west wall, under DEPART over the floor.
  expect(graded(new Set())).toEqual([20.8, 21.25]);
  for (const walked of [walks([room(20)], []), walks([], [way])]) expect(graded(walked)).toEqual([20, 20]);
  expect(walks([room(24)], []).size).toBe(0);
});

test("a ground room's point by a sidewalk is walked at its floor: the samples it lies between are cut", () => {
  const site = hillside(), { height, surface } = site.ground;
  for (let x = 96; x <= 144; x += 2) surface[at(x, 146)] = S.SIDEWALK;
  const before = Float32Array.from(height);
  // A room's point a metre in from the wall at z = 144, between the floor's samples and the sidewalk's.
  const record = { y: 15, rooms: [{ kind: "suites", points: [{ x: 110, y: 15, z: 145 }, { x: 110, y: 15, z: 135 }] }], routes: [], approaches: [] } as unknown as RuinRecord;
  cutToFloors(site, [record], new Set());
  expect([height[at(110, 146)], height[at(108, 146)]]).toEqual([15, 15]);
  expect([height[at(112, 146)], height[at(106, 146)]]).toEqual([before[at(112, 146)], before[at(106, 146)]]);
});

test("a rubble room's way over its heaps is the ground storey's too, which a passage stays at the floor under", () => {
  const rubble = { kind: "rubble", points: [{ x: 120, y: 20, z: 118 }, { x: 120, y: 20.7, z: 124 }, { x: 120, y: 21.1, z: 130 }, { x: 120, y: 20, z: 138 }] };
  const walked = groundWalks(grid, [{ y: 20, rooms: [rubble], escapes: [], approaches: [] }] as unknown as RuinRecord[]);
  expect([at(120, 130), at(120, 134)].every((i) => walked.has(i))).toBe(true);
});

test("a ground room with no floor under a point is given up: water, or a road's ground over it", () => {
  // Water north of z = 140 and a road's ground half a metre up east of x = 150; a slab at the floor over the water at 130.
  const groundAt = (x: number, z: number): number => (z > 140 ? 18 : x > 150 ? 20.5 : 20);
  const room = (x: number, z: number, y = 20) => ({ kind: "suites", points: [{ x, y, z }, { x: x + 2, y, z }] });
  const slab = { kind: "core:zruin_floor4_concrete", x: 131, y: 19.8, z: 145, yaw: 0 };
  const record = { y: 20, firstPiece: 0, blocks: 1, rooms: [room(120, 145), room(130, 145), room(155, 120), room(120, 120), room(120, 145, 21.1)], escapes: [] } as unknown as RuinRecord;
  expect(dropUnfloored({ groundAt }, [slab], [record])).toBe(2);
  expect(record.rooms.map((r) => [r.points[0]!.x, r.points[0]!.z, r.points[0]!.y])).toEqual([[130, 145, 20], [120, 120, 20], [120, 145, 21.1]]);
});

test("a footprint drawn round a whole other is laid round it, as round a courtyard", () => {
  const square = (e0: number, n0: number, e1: number, n1: number): number[][] => [[e0, n0], [e1, n0], [e1, n1], [e0, n1], [e0, n0]];
  const footprint = (id: number, ring: number[][]) => ({ building: { id, rings: [ring], area: (ring[1]![0]! - ring[0]![0]!) * (ring[2]![1]! - ring[1]![1]!), e: (ring[0]![0]! + ring[1]![0]!) / 2, n: (ring[1]![1]! + ring[2]![1]!) / 2 } });
  // A site's outline round a building wholly in it, one standing a metre past its edge, one half across it, and one apart.
  const footprints = [footprint(1, square(0, 0, 100, 81)), footprint(2, square(20, 20, 40, 40)), footprint(3, square(60, 51, 80, 82)), footprint(4, square(90, 30, 120, 50)), footprint(5, square(200, 0, 210, 10))];
  const held = heldRings(footprints as never);
  expect([...held.keys()]).toEqual([1]);
  expect(held.get(1)).toEqual([square(20, 20, 40, 40), square(60, 51, 80, 82)]);
  // No tile of the outline's stands on a building it holds.
  const frame = frameOfRings([square(0, 0, 100, 81), ...held.get(1)!]);
  const middles = tilesOf(frame, 4).map((t) => worldPoint(frame, t.u, t.v));
  expect(middles.length).toBeGreaterThan(300);
  expect(middles.some(([e, n]) => e > 20 && e < 40 && n > 20 && n < 40)).toBe(false);
});

test("a passage leaves the ground a bridge's road runs onto its deck over as it lay", () => {
  const site = hillside(), { height, surface } = site.ground;
  mound(site);
  for (let x = 80; x <= 160; x += 2) for (const z of [126, 128, 130]) if (surface[at(x, z)] !== S.FLOOR) surface[at(x, z)] = S.STREET;
  const passage = along(150), road = new Set([at(110, 128), at(112, 128)]);
  levelFloor(site, frame, 0, 20, passageBand(grid, [passage]));
  const before = Float32Array.from(height);
  gradePassages(site, [passage], new Map([[0, 20]]), new Set(), road);
  for (const i of road) expect(height[i]).toBe(before[i]!);
  expect(height[at(120, 128)]).not.toBe(before[at(120, 128)]!);
});
