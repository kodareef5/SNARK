// What grows in a city's ruins keeps off what the city built (tools/mapworld/ruin-growth.ts).

import { expect, test } from "bun:test";
import { chunkCount } from "../../shared/coords.ts";
import { mapHeightfield, mapNodes, type MapData, type NodeScatter } from "../../shared/world/mapfile.ts";
import { growRuins } from "../../tools/mapworld/ruin-growth.ts";
import { flatMap } from "../fixtures/map.ts";
import { coreRegistry } from "../fixtures/world.ts";

/** The nodes standing within `reach` of the line z = 64 across a map. */
function onLine(map: MapData, reach: number): number {
  const reg = coreRegistry(), source = mapNodes(map, mapHeightfield(map), reg)!, out = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  let n = 0;
  for (let chunk = 0; chunk < chunkCount(map.dims); chunk++) for (let slot = 0; slot < source.perChunk; slot++) {
    source.at(chunk, slot, out as never);
    if (out.kind && Math.abs(out.z - 64) < reach) n++;
  }
  return n;
}

test("nothing grows on a bridge's deck laid at the ground's height", () => {
  const scatter: NodeScatter = { seed: 5, perChunk: 60, kinds: [["core:rock", 1]], allowCell: 0, allow: null };
  const map = flatMap(2, { nodes: [scatter] }), reg = coreRegistry();
  const site = { ground: { grid: { x0: 0, z0: 0, nx: 65 }, district: new Uint8Array(65 * 65), surface: new Uint8Array(65 * 65) }, world: { districts: [] }, growthRoutes: [] } as never;
  const growth = { canopy: {}, canopyBase: {} } as never;
  const deck = { status: "built", width: 8, deck: [{ x: 0, y: .05, z: 64, yaw: 0, gap: false }, { x: 128, y: .05, z: 64, yaw: 0, gap: false }] };
  const bare = growRuins(map, reg, site, growth), decked = growRuins(map, reg, site, growth, [deck]);
  expect(onLine({ ...map, nodes: bare.layers }, 4)).toBeGreaterThan(5);
  expect(onLine({ ...map, nodes: decked.layers }, 4)).toBe(0);
});
