// A building's row in the map's buildings section after a street opened it (tools/mapworld/ruins.ts stairsLeft): its
// stairs, the storeys walked and its roof as the clearance left its record's stair routes.

import { expect, test } from "bun:test";
import type { SiteBuilding } from "../../tools/mapworld/buildings.ts";
import { stairsLeft, type LaidStair } from "../../tools/mapworld/ruins.ts";

/** A tower of 12 storeys, 8 walked, with a core's stair and its escape beside it, each of 8 flights. */
function tower(): { was: SiteBuilding; stairs: LaidStair[] } {
  const stairs = [{ i: 2, j: 3, escape: false }, { i: 3, j: 3, escape: true }].map((stair, n) => ({ route: { x: 100 + n * 8, y: 0, z: 100, yaw: 0, floors: 8 }, stair: { ...stair, floors: 8 }, floors: 8 }));
  const was = { id: 1, storeys: 12, playable: 8, roof: true, stairs: stairs.map((s) => s.stair) } as unknown as SiteBuilding;
  return { was, stairs };
}

test("a building whose stairs the street left whole keeps its row as it was", () => {
  const { was, stairs } = tower();
  expect(stairsLeft(was, stairs, { blocks: 400, routes: stairs.map((s) => s.route) })).toBe(was);
});

test("a stair cut back and one gone leave the stairs, storeys walked and roof that remain", () => {
  const { was, stairs } = tower();
  stairs[0]!.route.floors = 3;
  const row = stairsLeft(was, stairs, { blocks: 400, routes: [stairs[0]!.route] });
  expect([row.stairs, row.playable, row.roof]).toEqual([[{ i: 2, j: 3, escape: false, floors: 3 }], 3, false]);
});

test("a building with no stair left walks its ground storey, and an emptied one walks none", () => {
  const { was, stairs } = tower();
  expect([stairsLeft(was, stairs, { blocks: 400, routes: [] })].map((row) => [row.stairs, row.playable, row.roof])).toEqual([[[], 1, false]]);
  expect([stairsLeft(was, stairs, { blocks: 0, routes: [] })].map((row) => [row.stairs, row.playable, row.roof])).toEqual([[[], 0, false]]);
});
