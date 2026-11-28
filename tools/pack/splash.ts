// The meshes water thrown up is drawn on (client/core/render/splash-meshes.ts), made here and drawn flat: a tube a unit
// across and a unit up for a crown, the same closed at its top for a column, and a strip for a hull's bow sheet. The
// splash program shapes them from each instance's age, and reads a tube vertex's colour byte as where it is round it.

import { CARD_MESH } from "../../client/core/render/splash-flipbook.ts";
import { SPLASH_MESHES, SPLASH_TURN } from "../../client/core/render/splash-meshes.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

/**
 * A tube of `columns` round it and `rings` up it, from 0 to 1 along +Z, at (cos, sin) round. The seam's column is there
 * twice, so a turn runs from 0 to SPLASH_TURN without a jump. `closed` makes its last ring a point: the column's head.
 */
function tube(columns: number, rings: number, closed: boolean, error: number, branches = 1): SourceLod {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const row = columns + 1;
  for (let branch = 0; branch < branches; branch++) {
    const base = branch * rings * row;
    for (let j = 0; j < rings; j++) {
      const v = j / (rings - 1);
      for (let k = 0; k <= columns; k++) {
        const a = (k / columns) * 2 * Math.PI;
        // A separate height band selects each spurt while all three travel in one draw.
        positions.push(Math.cos(a), Math.sin(a), 2 * branch + v);
        colors.push(Math.round((k / columns) * SPLASH_TURN));
      }
    }
    for (let j = 0; j + 1 < rings; j++) {
      for (let k = 0; k < columns; k++) {
        const a = base + j * row + k, b = a + 1, c = a + row, d = c + 1;
        indices.push(a, c, b);
        if (!closed || j + 2 < rings) indices.push(b, c, d);
      }
    }
  }
  return { positions: Float32Array.from(positions), colors: Uint8Array.from(colors), indices: Uint32Array.from(indices), error };
}

/** A strip `along` by `across` points over the unit square, x along the water's flight and y across the sheet. */
function strip(along: number, across: number, error: number): SourceLod {
  const positions: number[] = [], indices: number[] = [];
  for (let j = 0; j < across; j++) for (let k = 0; k < along; k++) positions.push(k / (along - 1), j / (across - 1), 0);
  for (let j = 0; j + 1 < across; j++) {
    for (let k = 0; k + 1 < along; k++) {
      const a = j * along + k, b = a + 1, c = a + along, d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  return { positions: Float32Array.from(positions), colors: new Uint8Array(positions.length / 3), indices: Uint32Array.from(indices), error };
}

/** Ids are those client/core/render/splash-meshes.ts finds. */
export function splashMeshes(): SourceMesh[] {
  const [crown, column, ribbon] = SPLASH_MESHES;
  return [
    // Added angular samples resolve the small folds at the near rim.
    { id: crown, lods: [tube(96, 9, false, 0), tube(48, 6, false, 0.035), tube(16, 4, false, 0.09)] },
    // Three short streams emerge around the collapsing cavity.
    { id: column, lods: [tube(12, 9, true, 0, 3), tube(8, 6, true, 0.03, 3), tube(6, 4, true, 0.08, 3)] },
    // 78, 28 and 8 triangles.
    { id: ribbon, lods: [strip(14, 4, 0), strip(8, 3, 0.03), strip(5, 2, 0.08)] },
  ];
}

/** A baked splash's card (client/core/render/splash-flipbook.ts): the unit square, x across and y up. */
export function cardMeshes(): SourceMesh[] {
  return [{ id: CARD_MESH, lods: [strip(2, 2, 0)] }];
}
