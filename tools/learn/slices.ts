// Squares of built cities to train city flights on (tools/learn/cityroutes.ts draws routes over them): from each built
// map the densest windows of tall pieces, cut as the Miami slice is cut (tests/fixtures/cityslice.ts), structures only.
//
//   bun tools/learn/slices.ts <map.snmap> <city> [windows=3] [side=9]   -> var/learn/slices/<city>-<cx>-<cz>.gz

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { parseMap } from "../../shared/world/mapfile.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { cutSlice } from "../../tests/fixtures/cityslice.ts";

/** Metres over the ground a piece's centre stands for it to count as tall. */
const TALL = 8;

if (import.meta.main) {
  const [path, city] = [process.argv[2]!, process.argv[3]!];
  const windows = Number(process.argv[4] ?? 3), side = Number(process.argv[5] ?? 9);
  const map = parseMap(new Uint8Array(readFileSync(path)), false), reg = coreRegistry();
  const t = map.statics, X = map.dims.chunksX, Z = map.dims.chunksZ, samples = CHUNK_SIZE / TERRAIN_CELL, nx = X * samples + 1;
  const structure = t.kinds.map((id) => {
    const k = reg.index.get(id);
    return k !== undefined && reg.defs[k]?.type === "structure";
  });
  const score = new Float64Array(X * Z);
  for (let c = 0; c < X * Z; c++) {
    const cx = c % X, cz = Math.floor(c / X);
    const ground = map.minY + map.heights[(cz * samples + samples / 2) * nx + cx * samples + samples / 2]! * map.stepY;
    for (let r = t.first[c]!; r < t.first[c + 1]!; r++) if (structure[t.kind[r]!] && t.y[r]! - ground > TALL) score[c]!++;
  }
  // Window sums by a table of sums from the corner.
  const S = new Float64Array((X + 1) * (Z + 1));
  for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++) S[(z + 1) * (X + 1) + x + 1] = score[z * X + x]! + S[z * (X + 1) + x + 1]! + S[(z + 1) * (X + 1) + x]! - S[z * (X + 1) + x]!;
  const sum = (x: number, z: number): number => S[(z + side) * (X + 1) + x + side]! - S[z * (X + 1) + x + side]! - S[(z + side) * (X + 1) + x]! + S[z * (X + 1) + x]!;
  const taken: [number, number][] = [];
  mkdirSync("var/learn/slices", { recursive: true });
  for (let k = 0; k < windows; k++) {
    let best = -1, bx = 0, bz = 0;
    for (let z = 0; z + side <= Z; z++) for (let x = 0; x + side <= X; x++) {
      if (taken.some(([tx, tz]) => Math.abs(tx - x) < side && Math.abs(tz - z) < side)) continue;
      const v = sum(x, z);
      if (v > best) [best, bx, bz] = [v, x, z];
    }
    if (best <= 0) break;
    taken.push([bx, bz]);
    const bytes = cutSlice(map, bx, bz, side, (id) => {
      const i = reg.index.get(id);
      return i !== undefined && reg.defs[i]?.type === "structure";
    });
    const out = `var/learn/slices/${city}-${bx}-${bz}.gz`;
    writeFileSync(out, bytes);
    console.log(`${out}: ${best} tall pieces, ${bytes.length} bytes`);
  }
}
