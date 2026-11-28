// A coast for Cast's boats and helicopters: 8 by 8 chunks, land 1.5 m up in the west with a beach along its edge, the sea
// in the east, 2 m deep at the foot of the quay wall and 6 m further out, and a headland 40 m wide that runs out into the
// sea, so a boat from the south must go round it to reach the quay north of it.

import { CHUNK_SIZE } from "../../shared/coords.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import type { MapData } from "../../shared/world/mapfile.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";

export const COAST = {
  chunks: 8,
  /** The shore runs along x = shore; the land is `land` metres up, the sea's bed falls to `deep` below the sea. */
  shore: 200,
  land: 1.5,
  deep: -6,
  /** The beach: sand from x = beach to the shore. */
  beach: 160,
  /** The headland: land from the shore to x = tip, between z = from and z = to. */
  headland: { tip: 380, from: 236, to: 276 },
  /** A quay north of the headland, on the land at the water's edge, and the survivor's place on the land. */
  quay: { x: 196, z: 330 },
  spawn: { x: 100, z: 300 },
} as const;

const MIN_Y = -32, STEP_Y = 1 / 256;

/** The coast's ground at (x, z). */
export function coastGround(x: number, z: number): number {
  const { shore, land, deep, headland } = COAST;
  // Metres to the nearest land: the main shore or the headland. A quay wall: 2 m of water at its foot, deepest 10 m out.
  const off = Math.min(Math.max(0, x - shore), Math.hypot(Math.max(0, x - headland.tip, shore - x), Math.max(0, headland.from - z, z - headland.to)));
  return off <= 0 ? land : Math.max(deep, -2 - off * 0.4);
}

export function coastMap(): MapData {
  const { chunks, beach, shore } = COAST;
  const n = (chunks * CHUNK_SIZE) / TERRAIN_CELL + 1;
  const heights = new Uint16Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) heights[j * n + i] = Math.round((coastGround(i * TERRAIN_CELL, j * TERRAIN_CELL) - MIN_Y) / STEP_Y);
  // A wheel's ground, a class each two samples a side: sand along the shore.
  const gx = (n + 1) >> 1;
  const ground = new Uint8Array(gx * gx);
  for (let j = 0; j < gx; j++) for (let i = 0; i < gx; i++) {
    const x = i * 2 * TERRAIN_CELL;
    if (x >= beach && x < shore) ground[j * gx + i] = GROUND_CLASS.SAND;
  }
  return {
    id: "test:coast", dims: { chunksX: chunks, chunksZ: chunks }, minY: MIN_Y, stepY: STEP_Y, seaLevel: 0,
    heights, tint: new Uint8Array(n * n).fill(1), ground, statics: [], nodes: [],
    spawns: [{ name: "Shore", x: COAST.spawn.x, z: COAST.spawn.z, yaw: 0 }],
  };
}
