// A way through the air round what is built, for a pilot held short of a place it cannot reach straight, round one side
// or over the top (shared/flight/pilot.ts): a search over a grid of cells round the body and the place, each one a body
// fits in, each step between two a body fits half way along, the nearest the place first. It is bounded, runs only when
// a pilot is held, and its arrays are made once.

import { capsuleFree, type CollisionWorld } from "../world/collide.ts";
import { castWorld } from "../world/ray.ts";

/** The most cells a grid may have, and cells a search may open before it gives up. */
const MOST = 1 << 16;
const OPEN_MOST = 3000;
/** How much more the way left counts than the way come: a little longer a way, found opening far fewer cells. */
const GREED = 1.5;
/** Metres of grid round the body and the place, and above the higher of them. */
const ROUND = 16;
const ABOVE = 24;

const state = new Uint8Array(MOST);
const cost = new Float32Array(MOST);
const from = new Int32Array(MOST);
const heap = new Int32Array(MOST);
const key = new Float32Array(MOST);

/** The way found: its points (middles of the body), as x, y, z. */
export const way = { n: 0, x: new Float64Array(64), y: new Float64Array(64), z: new Float64Array(64), opened: 0 };

/**
 * Finds the shortest way through free cells for a body of radius `r` and height `h` from its middle at (x0, y0, z0) to
 * within `reach` of (x1, y1, z1), into `way` from the start's cell to the end's; false where none is found in bounds.
 */
export function findWay(w: CollisionWorld, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, h: number, reach: number): boolean {
  way.n = way.opened = 0;
  const hf = w.hf;
  const minX = Math.max(r, Math.min(x0, x1) - ROUND), maxX = Math.min(hf.sizeX - r, Math.max(x0, x1) + ROUND);
  const minZ = Math.max(r, Math.min(z0, z1) - ROUND), maxZ = Math.min(hf.sizeZ - r, Math.max(z0, z1) + ROUND);
  const minY = Math.min(y0, y1) - 3, maxY = Math.max(y0, y1) + ABOVE;
  // Cells about a body's height, larger where the grid would be too many.
  let cell = 2;
  let nx = 0, ny = 0, nz = 0;
  for (;;) {
    nx = Math.ceil((maxX - minX) / cell) + 1;
    ny = Math.ceil((maxY - minY) / cell) + 1;
    nz = Math.ceil((maxZ - minZ) / cell) + 1;
    if (nx * ny * nz <= MOST) break;
    cell *= 1.25;
  }
  const n = nx * ny * nz;
  state.fill(0, 0, n);
  const half = h * 0.5;
  // 0 unknown, 1 free, 2 blocked, 3 free and done with, 4 free and on the heap.
  const free = (c: number): boolean => {
    if (state[c] === 0) {
      const i = c % nx, k = Math.floor(c / nx) % nz, j = Math.floor(c / (nx * nz));
      const x = minX + i * cell, feet = minY + j * cell - half, z = minZ + k * cell, ground = hf.heightAt(x, z);
      state[c] = feet >= ground - 0.01 && capsuleFree(w, x, Math.max(feet, ground + 0.05), z, r, h) ? 1 : 2;
    }
    return state[c] !== 2;
  };
  const at = (x: number, y: number, z: number): number => {
    const i = Math.round((x - minX) / cell), j = Math.round((y - minY) / cell), k = Math.round((z - minZ) / cell);
    return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : (j * nz + k) * nx + i;
  };
  const toGoal = (c: number): number => {
    const x = minX + (c % nx) * cell, y = minY + Math.floor(c / (nx * nz)) * cell, z = minZ + (Math.floor(c / nx) % nz) * cell;
    return Math.sqrt((x - x1) * (x - x1) + (y - y1) * (y - y1) + (z - z1) * (z - z1));
  };
  let size = 0;
  const push = (c: number, f: number): void => {
    key[c] = f;
    let i = size++;
    heap[i] = c;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (key[heap[p]!]! <= f) break;
      heap[i] = heap[p]!;
      i = p;
    }
    heap[i] = c;
  };
  const pop = (): number => {
    const top = heap[0]!, last = heap[--size]!;
    if (size > 0) {
      let i = 0;
      const f = key[last]!;
      for (;;) {
        const a = 2 * i + 1;
        if (a >= size) break;
        const m = a + 1 < size && key[heap[a + 1]!]! < key[heap[a]!]! ? a + 1 : a;
        if (key[heap[m]!]! >= f) break;
        heap[i] = heap[m]!;
        i = m;
      }
      heap[i] = last;
    }
    return top;
  };
  const start = at(x0, y0, z0);
  if (start < 0) return false;
  state[start] = 4;
  cost[start] = 0;
  from[start] = -1;
  push(start, GREED * toGoal(start));
  let opened = 0, end = -1;
  while (size > 0 && opened < OPEN_MOST && size < MOST - 27) {
    const c = pop();
    if (state[c] === 3) continue;
    state[c] = 3;
    opened++;
    if (toGoal(c) <= reach) {
      end = c;
      break;
    }
    const i = c % nx, k = Math.floor(c / nx) % nz, j = Math.floor(c / (nx * nz)), g = cost[c]!;
    for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) for (let di = -1; di <= 1; di++) {
      if (di === 0 && dj === 0 && dk === 0) continue;
      const ii = i + di, jj = j + dj, kk = k + dk;
      if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue;
      const o = (jj * nz + kk) * nx + ii;
      if (state[o] === 3 || !free(o)) continue;
      const len = Math.sqrt(di * di + dj * dj + dk * dk), step = cell * len, ng = g + step;
      if (state[o] === 4 && ng >= cost[o]!) continue;
      // A wall thinner than a cell may stand between two free ones: the body must fit half way, and the line between
      // them meet nothing.
      const mx = minX + (i + di * 0.5) * cell, mz = minZ + (k + dk * 0.5) * cell, mfeet = minY + (j + dj * 0.5) * cell - half, ground = hf.heightAt(mx, mz);
      if (mfeet < ground - 0.01 || !capsuleFree(w, mx, Math.max(mfeet, ground + 0.05), mz, r, h)) continue;
      if (castWorld(w, minX + i * cell, minY + j * cell, minZ + k * cell, di / len, dj / len, dk / len, step, true) !== 0) continue;
      cost[o] = ng;
      from[o] = c;
      state[o] = 4;
      push(o, ng + GREED * toGoal(o));
    }
  }
  way.opened = opened;
  if (end < 0) return false;
  let len = 0;
  for (let c = end; c >= 0; c = from[c]!) len++;
  // Too long a way to keep is cut to its last cells' spacing: every k-th cell, ending at the end.
  const every = Math.max(1, Math.ceil(len / way.x.length));
  let m = Math.ceil(len / every);
  way.n = m;
  let idx = 0;
  for (let c = end; c >= 0; c = from[c]!, idx++) {
    if (idx % every !== 0) continue;
    m--;
    way.x[m] = minX + (c % nx) * cell;
    way.y[m] = minY + Math.floor(c / (nx * nz)) * cell;
    way.z[m] = minZ + (Math.floor(c / nx) % nz) * cell;
  }
  return true;
}
