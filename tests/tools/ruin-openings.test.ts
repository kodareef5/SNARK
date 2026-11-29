// What a street through a building leaves standing (tools/mapworld/ruin-openings.ts): a portal on piers under a
// building it passes through, a clean cut where nothing can carry the storeys over it, and no building where no wall is left.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUIN_SHAPES, ruinKind, type RuinShape } from "../../content/ruins.ts";
import { readPassages, type Passage } from "../../tools/mapworld/passages.ts";
import { clearCirculation } from "../../tools/mapworld/ruin-clearance.ts";
import { LEAST_SHARE, PORTAL_SPAN, settleStairs, uprightMetres } from "../../tools/mapworld/ruin-openings.ts";
import type { RuinRecord } from "../../tools/mapworld/ruins.ts";
import type { StaticPiece } from "../../tools/mapworld/statics.ts";

const folders: string[] = [];
afterAll(() => { for (const f of folders) rmSync(f, { recursive: true, force: true }); });

const piece = (shape: RuinShape, x: number, y: number, z: number, yaw = 0): StaticPiece => ({ kind: ruinKind(shape), x, y, z, yaw });
const shapeOf = (p: StaticPiece): RuinShape => p.kind.split("_")[1] as RuinShape;
const foot = (p: StaticPiece): number => p.y - RUIN_SHAPES[shapeOf(p)][1] / 2;
const top = (p: StaticPiece): number => p.y + RUIN_SHAPES[shapeOf(p)][1] / 2;

/**
 * A building of 4 m bays round (cx, cz), its floor at 0: walls round every storey, a fin inside at every second bay's
 * corner, a slab over every bay of each. The walls along x are turned 0, those along z a quarter.
 */
function block(cols: number, rows: number, storeys: number, cx = 128, cz = 128): StaticPiece[] {
  const out: StaticPiece[] = [], [w, d] = [cols * 4, rows * 4];
  for (let level = 0; level < storeys; level++) {
    for (let i = 0; i < cols; i++) for (const side of [-1, 1]) out.push(piece("wall4", cx - w / 2 + 2 + i * 4, level * 4 + 1.4, cz + (side * d) / 2));
    for (let j = 0; j < rows; j++) for (const side of [-1, 1]) out.push(piece("wall4", cx + (side * w) / 2, level * 4 + 1.4, cz - d / 2 + 2 + j * 4, 90));
    for (let i = 2; i < cols; i += 2) for (let j = 2; j < rows; j += 2) out.push(piece("fin4", cx - w / 2 + i * 4, level * 4 + 2, cz - d / 2 + j * 4));
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) out.push(piece("floor4", cx - w / 2 + 2 + i * 4, level * 4 + 3.8, cz - d / 2 + 2 + j * 4));
  }
  return out;
}
const record = (pieces: readonly StaticPiece[], cols: number, rows: number, more: Partial<RuinRecord> = {}): RuinRecord =>
  ({ id: 1, firstPiece: 0, blocks: pieces.length, x: 128, y: 0, z: 128, yaw: 0, width: cols * 4, depth: rows * 4, height: 8, approaches: [], entries: [], rooms: [], escapes: [], routes: [], wings: [], falls: [], ...more }) as unknown as RuinRecord;
/** A street along x at `z`, or along z at `x`, right through the map's middle. */
const alongX = (z: number, width: number): Passage => ({ points: [{ x: 96, y: 0, z }, { x: 160, y: 0, z }], width });
const alongZ = (x: number, width: number): Passage => ({ points: [{ x, y: 0, z: 96 }, { x, y: 0, z: 160 }], width });

/** Metres on the plan from a piece's box to (x, z). */
function gap(p: StaticPiece, x: number, z: number): number {
  const [w, , d] = RUIN_SHAPES[shapeOf(p)], a = (p.yaw * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)], [dx, dz] = [x - p.x, z - p.z];
  return Math.hypot(Math.max(Math.abs(dx * c - dz * s) - w / 2, 0), Math.max(Math.abs(dx * s + dz * c) - d / 2, 0));
}
/** The pieces overhead with nothing standing from the ground within 6 m, as the audit counts them. */
const hanging = (pieces: readonly StaticPiece[]): StaticPiece[] => {
  const standing = pieces.filter((p) => foot(p) <= 1.2 && top(p) >= 2.4);
  return pieces.filter((p) => foot(p) >= 2 && foot(p) <= 4.6 && !standing.some((s) => gap(p, s.x, s.z) <= 6));
};
const piers = (pieces: readonly StaticPiece[]): StaticPiece[] => pieces.filter((p) => shapeOf(p).startsWith("pier"));

test("a street through a wide building runs under it between piers: the storeys above stay and nothing hangs", () => {
  // 24 m square, two storeys; a street 6 m wide west to east through its middle.
  const pieces = block(6, 6, 2), r = record(pieces, 6, 6), upper = pieces.filter((p) => foot(p) >= 3).length;
  clearCirculation(pieces, [r], 0, [], [], [alongX(128, 6)]);
  const stood = piers(pieces);
  expect(stood.length).toBeGreaterThanOrEqual(4);
  // Each just outside the street's cleared width, its box a centimetre clear of it, from the floor to the slab it carries.
  for (const p of stood) expect([Math.abs(Math.abs(p.z - 128) - 4.07) < 0.01, foot(p), top(p)]).toEqual([true, 0, 4]);
  expect(new Set(stood.map((p) => Math.sign(p.z - 128))).size).toBe(2);
  expect(pieces.filter((p) => foot(p) >= 3).length).toBe(upper);
  // A storey high under it, across the street's whole width.
  expect(pieces.filter((p) => Math.abs(p.z - 128) < 3 && foot(p) < 3.3 && top(p) > 0.38)).toEqual([]);
  expect(hanging(pieces)).toEqual([]);
  expect(r.blocks).toBe(pieces.length);
});

test("a street along a narrow building leaves no building: no piece, door, way or room", () => {
  // 40 by 8 m, one storey; a street 8.6 m wide along its length takes every wall.
  const pieces = block(10, 2, 1);
  const way = { street: { x: 128, y: 0, z: 100 }, door: { x: 128, y: 0, z: 124 }, core: { x: 128, y: 0, z: 128 }, ramp: 1 };
  const r = record(pieces, 10, 2, { approaches: [way], entries: [{ x: 128, y: 0, z: 124, yaw: 0, coreX: 128, coreZ: 128 }], rooms: [{ kind: "room", points: [{ x: 120, y: 0, z: 128 }, { x: 136, y: 0, z: 128 }] }] });
  clearCirculation(pieces, [r], 0, [], [], [alongX(128, 8.6)]);
  expect(pieces).toEqual([]);
  expect([r.blocks, r.approaches, r.entries, r.rooms, r.routes]).toEqual([0, [], [], [], []]);
});

test("a street too wide to span cuts a building through: nothing is left over it and both sides stand", () => {
  // 40 by 24 m, two storeys; a street 15.2 m wide south to north through its middle.
  const pieces = block(10, 6, 2), r = record(pieces, 10, 6);
  expect(15.2 + 0.92).toBeGreaterThan(PORTAL_SPAN);
  clearCirculation(pieces, [r], 0, [], [], [alongZ(128, 15.2)]);
  expect(pieces.filter((p) => Math.abs(p.x - 128) < 7.6 && top(p) > 0.38)).toEqual([]);
  for (const side of [-1, 1]) {
    const part = pieces.filter((p) => Math.sign(p.x - 128) === side);
    expect(part.filter((p) => shapeOf(p) === "wall4" && foot(p) === 0).length).toBeGreaterThan(8);
    expect(part.filter((p) => foot(p) >= 7).length).toBeGreaterThan(8);
    // The cut edge stands on piers of its own.
    expect(piers(part).length).toBeGreaterThanOrEqual(2);
  }
  expect(hanging(pieces)).toEqual([]);
});

test("a street that clips a building's side takes what is over it there, and the rest stands", () => {
  // 24 m square, two storeys; a street 8.6 m wide along its south wall, its middle a metre inside.
  const pieces = block(6, 6, 2), r = record(pieces, 6, 6);
  clearCirculation(pieces, [r], 0, [], [], [alongX(117, 8.6)]);
  // Nothing over the street at any storey, bar the slabs on the ground.
  expect(pieces.filter((p) => Math.abs(p.z - 117) < 4.3 && top(p) > 0.38)).toEqual([]);
  expect(pieces.filter((p) => foot(p) >= 7).length).toBeGreaterThan(20);
  expect(piers(pieces).every((p) => p.z > 117 + 4.3)).toBe(true);
  expect(hanging(pieces)).toEqual([]);
});

test("a stair in the street goes with its route, and a room over the cut with its floor", () => {
  const pieces = block(10, 6, 2);
  // A stair at the building's middle, and two rooms upstairs: one over the street, one in the east part.
  pieces.push(piece("flight", 126.5, 2, 127.5), piece("landing", 128, 3.8, 131));
  const r = record(pieces, 10, 6, {
    routes: [{ x: 128, y: 0, z: 128, yaw: 0, floors: 1 }],
    rooms: [{ kind: "room", points: [{ x: 126, y: 4, z: 122 }, { x: 130, y: 4, z: 122 }] }, { kind: "room", points: [{ x: 142, y: 4, z: 122 }, { x: 146, y: 4, z: 122 }] }],
  });
  clearCirculation(pieces, [r], 0, [], [], [alongZ(128, 15.2)]);
  expect(pieces.filter((p) => shapeOf(p) === "flight" || shapeOf(p) === "landing")).toEqual([]);
  expect(r.routes).toEqual([]);
  expect(r.rooms.map((room) => room.points[0]!.x)).toEqual([142]);
});

test("a building a street passes by is left as it was, and one with no passage is not settled", () => {
  const far = block(6, 6, 2), kept = far.length;
  clearCirculation(far, [record(far, 6, 6)], 0, [], [], [alongX(60, 8.6)]);
  expect(far.length).toBe(kept);
  const plain = block(6, 6, 2);
  clearCirculation(plain, [record(plain, 6, 6)], 0);
  expect(plain.length).toBe(kept);
});

test("a passage is kept clear as a way is, and knows every street's carriageway by it", () => {
  const source = mkdtempSync(join(tmpdir(), "snark-openings-"));
  folders.push(source);
  mkdirSync(join(source, "base"));
  const line = (id: string, coordinates: number[][], more: object): object => ({ geometry: { type: "LineString", coordinates }, properties: { id, width_m: 6, bridge: false, tunnel: false, mtfcc: "S1400", highway: "tertiary", ...more } });
  writeFileSync(join(source, "base/roads.geojson"), JSON.stringify({ features: [line("osm:1:0", [[0, 0], [40, 0]], { passage: true }), line("osm:2:0", [[20, -30], [20, 30]], {}), line("osm:3:0", [[0, 500], [40, 500]], {})] }));
  const growthRoutes: { points: { x: number; y: number; z: number }[]; width: number }[] = [];
  const [passage, none] = readPassages({ source, toLattice: (e, n) => [e, n], groundAt: () => 2, growthRoutes });
  expect(none).toBeUndefined();
  expect(growthRoutes.map((g) => [g.width, g.points.length, g.points[0]!.y])).toEqual([[6, 11, 2]]);
  // On the cross street 10 m off the passage, and beside it; not 6 m from any.
  expect([passage!.onStreet!(20, 10, 0.4), passage!.onStreet!(23.2, 10, 0.4), passage!.onStreet!(26, 10, 0.4), passage!.onStreet!(10, 3.2, 0.4)]).toEqual([true, true, false, true]);
});

test("a stair cut back to the storey it still reaches loses the flights over it; one reaching none goes", () => {
  // The street takes the roof west of two stairs in the east part: each led onto it from its top landing.
  const pieces = block(10, 6, 2);
  // A stair turned a quarter, so its landings lie east and west of it: two storeys at z = 122, one at z = 134.
  const stair = (z: number, floors: number, yaw: number): StaticPiece[] =>
    Array.from({ length: floors }, (_, f) => [piece("flight", 140, f * 4 + 2, z), piece("landing", 140 + (yaw === 90 ? 1 : -1) * (f % 2 === 0 ? 3 : -3), f * 4 + 3.8, z, 90)]).flat();
  pieces.push(...stair(122, 2, 90), ...stair(134, 1, 270));
  const r = record(pieces, 10, 6, { routes: [{ x: 140, y: 0, z: 122, yaw: 90, floors: 2 }, { x: 140, y: 0, z: 134, yaw: 270, floors: 1 }] });
  clearCirculation(pieces, [r], 0, [], [], [alongZ(128, 15.2)]);
  // The first is walked to its first landing and east onto that storey's floor; the second led only west, over the street.
  expect(r.routes).toEqual([{ x: 140, y: 0, z: 122, yaw: 90, floors: 1 }]);
  expect(pieces.filter((p) => shapeOf(p) === "flight" || shapeOf(p) === "landing").map((p) => [shapeOf(p), p.z, top(p)])).toEqual([["flight", 122, 4], ["landing", 122, 4]]);
});

test("a room or a way out that crosses the cut between two floors that stand is none", () => {
  const pieces = block(10, 6, 2);
  const across = { points: [{ x: 116, y: 8, z: 122 }, { x: 142, y: 8, z: 122 }] }, east = { points: [{ x: 140, y: 8, z: 122 }, { x: 146, y: 8, z: 122 }] };
  const r = record(pieces, 10, 6, { escapes: [across, east], rooms: [{ kind: "room", ...across }, { kind: "room", ...east }] });
  clearCirculation(pieces, [r], 0, [], [], [alongZ(128, 15.2)]);
  expect(r.escapes).toEqual([east]);
  expect(r.rooms.map((room) => room.points[0]!.x)).toEqual([140]);
});

test("an opened building left under a quarter of its ground storey's uprights goes whole", () => {
  expect(LEAST_SHARE).toBe(0.25);
  // 16 by 8 m, one storey, 48 m of walls. A street 12 m wide takes all but the east wall's 8 m, a sixth: no building.
  const pieces = block(4, 2, 1), r = record(pieces, 4, 2, { entries: [{ x: 128, y: 0, z: 124, yaw: 0, coreX: 128, coreZ: 128 }] });
  clearCirculation(pieces, [r], 0, [], [], [alongZ(126, 12)]);
  expect(pieces).toEqual([]);
  expect([r.blocks, r.entries]).toEqual([0, []]);
  // One 8.6 m wide leaves 16 m of them, a third: the rest stands.
  const more = block(4, 2, 1), s = record(more, 4, 2);
  clearCirculation(more, [s], 0, [], [], [alongZ(125, 8.6)]);
  expect(more.filter((p) => shapeOf(p) === "wall4").length).toBe(4);
  expect(s.blocks).toBe(more.length);
});

test("over an open street a piece goes or stays by the reach the ground storey is cleared by", () => {
  // A wall across the building's middle on each storey, its west end 0.06 m into the cleared reach of a wide street, and
  // one a metre further east; and a beam over the upper storey placed as each.
  const pieces = block(10, 6, 2);
  for (const x of [138, 139]) pieces.push(piece("wall4", x, 1.4, 128), piece("wall4", x, 5.4, 128), piece("beam8", x + 2, 7.7, 128));
  const r = record(pieces, 10, 6);
  clearCirculation(pieces, [r], 0, [], [], [alongZ(128, 15.2)]);
  const at = (shape: RuinShape, y: number): number[] => pieces.filter((p) => shapeOf(p) === shape && p.y === y && p.z === 128).map((p) => p.x);
  expect([at("wall4", 1.4), at("wall4", 5.4), at("beam8", 7.7)]).toEqual([[139], [139], [141]]);
});

test("a pier taller than 12 m stands under a floor 16 m up, where walls stop short of it", () => {
  // A ground storey 16 m high: its walls 2.8 m, its floor at 15.6 m. A wall beside the street holds no side under it.
  const pieces = block(6, 6, 1).filter((p) => shapeOf(p) !== "floor4");
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) pieces.push(piece("floor4", 118 + i * 4, 15.8, 118 + j * 4));
  pieces.push(piece("wall4", 130, 1.4, 123.5));
  const r = record(pieces, 6, 6);
  clearCirculation(pieces, [r], 0, [], [], [alongX(128, 6)]);
  const stood = piers(pieces);
  expect(stood.length).toBeGreaterThanOrEqual(8);
  for (const p of stood) expect([shapeOf(p), foot(p), top(p)]).toEqual(["pier16", 0, 16]);
  expect(stood.some((p) => p.x === 130 && p.z < 128)).toBe(true);
  // The floor over the street stays, carried on them.
  expect(pieces.filter((p) => shapeOf(p) === "floor4" && Math.abs(p.z - 128) < 3).length).toBe(12);
});

test("where a pier is refused the place beside it stands one, and the storeys stay over the street", () => {
  // 64 m long, two storeys; a street 6 m wide along it, whose piers may not stand 4 m east of its middle at 122.
  const pieces = block(16, 6, 2), r = record(pieces, 16, 6);
  clearCirculation(pieces, [r], 0, [], [], [{ ...alongX(128, 6), onStreet: (x) => Math.abs(x - 122) < 1 }]);
  expect(piers(pieces).filter((p) => p.x === 118).length).toBe(2);
  expect(piers(pieces).filter((p) => p.x === 122)).toEqual([]);
  // Every slab over the street stands, on both storeys.
  expect(pieces.filter((p) => shapeOf(p) === "floor4" && Math.abs(p.z - 128) < 3).length).toBe(64);
});

test("a door to a stair the street took goes, with its way and what was laid for it", () => {
  const pieces = block(10, 6, 2);
  pieces.push(piece("flight", 126.5, 2, 127.5), piece("landing", 128, 3.8, 131), piece("floor4", 128, -0.2, 108));
  const toStair = { street: { x: 128, y: 0, z: 100 }, door: { x: 128, y: 0, z: 116 }, core: { x: 128, y: 0, z: 128 }, ramp: 1 };
  const toEast = { street: { x: 170, y: 0, z: 128 }, door: { x: 148, y: 0, z: 128 }, core: { x: 144, y: 0, z: 128 }, ramp: 1 };
  const east = { x: 148, y: 0, z: 128, yaw: 90, coreX: 144, coreZ: 128 };
  const r = record(pieces, 10, 6, { routes: [{ x: 128, y: 0, z: 128, yaw: 0, floors: 1 }], approaches: [toStair, toEast], entries: [{ x: 128, y: 0, z: 116, yaw: 0, coreX: 128, coreZ: 128 }, east] });
  clearCirculation(pieces, [r], 0, [], [], [alongZ(128, 15.2)]);
  expect([r.routes, r.entries, r.approaches]).toEqual([[], [east], [toEast]]);
  expect(pieces.filter((p) => p.z === 108)).toEqual([]);
});

test("the uprights a storey stands on are measured as the support rule measures them", () => {
  const counted = ["zlobby", "zstore", "zshutter", "zstorecut", "zdeck", "zgate", "wall4", "pier16", "fin4"].map(uprightMetres);
  expect(counted).toEqual([8, 8, 8, 8, 8, 8, 4, 1.2, 1.2]);
  expect(["sill8", "beam8", "floor8", "zparapet8", "trim8", "flight"].map(uprightMetres)).toEqual([0, 0, 0, 0, 0, 0]);
});

test("a stair whose exit floor a cut took is cut back to the storey it reaches, or goes with its door", () => {
  // A stair of two flights in the tile round (128, 128), its exit floors past its first and second landings.
  const stair = [piece("floor8", 128, -0.2, 128), piece("flight", 126.5, 2, 127.5), piece("landing", 128, 3.8, 131), piece("flight", 129.5, 6, 128.5, 180), piece("landing", 128, 7.8, 125)];
  const first = piece("floor4", 130, 3.8, 134), second = piece("floor4", 126, 7.8, 122);
  const laid = (gone: readonly StaticPiece[]) => {
    const before = [...stair, first, second];
    const m = { pieces: before.filter((p) => !gone.includes(p)), routes: [{ x: 128, y: 0, z: 128, yaw: 0, floors: 2 }], stairsAt: [{ i: 1, j: 1, floors: 2, escape: false }], entries: [{ x: 128, y: 0, z: 136, yaw: 0, coreX: 128, coreZ: 128 }], alternatives: [], base: 0 };
    return { m, left: settleStairs(m, before) };
  };
  const cut = laid([second]);
  expect([cut.left, cut.m.routes, cut.m.stairsAt[0]!.floors, cut.m.entries.length]).toEqual([{ shortened: 1, stairs: 0, doors: 0 }, [{ x: 128, y: 0, z: 128, yaw: 0, floors: 1 }], 1, 1]);
  expect(cut.m.pieces.filter((p) => shapeOf(p) === "flight" || shapeOf(p) === "landing").map((p) => top(p))).toEqual([4, 4]);
  const gone = laid([first, second]);
  expect([gone.left, gone.m.routes, gone.m.entries]).toEqual([{ shortened: 0, stairs: 1, doors: 1 }, [], []]);
  expect(gone.m.pieces.map(shapeOf)).toEqual(["floor8"]);
});
