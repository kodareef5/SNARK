// The flight lab's oracle: a search over a grid of cells in the air round a scene, each one a body fits in and each step
// between two a body fits half way along (so no thin wall is passed through), for the
// shortest way from where a flyer starts to the place it makes for. A scene it finds no way through is the lab's fault,
// not the pilot's; the way it finds is the scene's bound at the suit's cruise.

import { capsuleFree, type CollisionWorld } from "../../shared/world/collide.ts";

/** Metres a cell is on a side, and how far round the start and the goal the grid reaches, and above the higher. */
const CELL_SIZE = 1.5;
const MARGIN_SIZE = 30;
const ABOVE_SIZE = 40;

/**
 * Metres of the shortest way through free cells for a body of radius `r` and height `h` from feet (x0, y0, z0) to within
 * `reach` of feet (x1, y1, z1), or NaN where there is none. `grid` may change the cell and how far the grid reaches.
 */
export function flightWay(w: CollisionWorld, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, h: number, reach: number, grid: { cell?: number; margin?: number; above?: number } = {}): number {
  const CELL = grid.cell ?? CELL_SIZE, MARGIN = grid.margin ?? MARGIN_SIZE, ABOVE = grid.above ?? ABOVE_SIZE;
  const minX = Math.max(r, Math.min(x0, x1) - MARGIN), minZ = Math.max(r, Math.min(z0, z1) - MARGIN);
  const maxX = Math.min(w.hf.sizeX - r, Math.max(x0, x1) + MARGIN), maxZ = Math.min(w.hf.sizeZ - r, Math.max(z0, z1) + MARGIN);
  const minY = Math.min(y0, y1) - 2, maxY = Math.max(y0, y1) + ABOVE;
  const nx = Math.ceil((maxX - minX) / CELL) + 1, nz = Math.ceil((maxZ - minZ) / CELL) + 1, ny = Math.ceil((maxY - minY) / CELL) + 1;
  const n = nx * ny * nz;
  // 0 unknown, 1 free, 2 blocked; and the best metres found to each cell.
  const state = new Uint8Array(n), dist = new Float64Array(n).fill(Infinity);
  const cell = (x: number, y: number, z: number): number => {
    const i = Math.round((x - minX) / CELL), j = Math.round((y - minY) / CELL), k = Math.round((z - minZ) / CELL);
    return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : (j * nz + k) * nx + i;
  };
  const free = (c: number): boolean => {
    if (state[c] === 0) {
      const i = c % nx, k = Math.floor(c / nx) % nz, j = Math.floor(c / (nx * nz));
      const x = minX + i * CELL, y = minY + j * CELL, z = minZ + k * CELL;
      state[c] = y >= w.hf.heightAt(x, z) - 0.01 && capsuleFree(w, x, Math.max(y, w.hf.heightAt(x, z) + 0.05), z, r, h) ? 1 : 2;
    }
    return state[c] === 1;
  };
  const start = cell(x0, y0, z0);
  if (start < 0) return NaN;
  // A* by the straight line, with a heap of cell indices.
  const heap: number[] = [], key = new Float64Array(n);
  const push = (c: number, f: number): void => {
    key[c] = f;
    heap.push(c);
    for (let i = heap.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (key[heap[p]!]! <= key[heap[i]!]!) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = (): number => {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const a = 2 * i + 1, b = a + 1;
        let m = i;
        if (a < heap.length && key[heap[a]!]! < key[heap[m]!]!) m = a;
        if (b < heap.length && key[heap[b]!]! < key[heap[m]!]!) m = b;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };
  const at = (c: number): [number, number, number] => [minX + (c % nx) * CELL, minY + Math.floor(c / (nx * nz)) * CELL, minZ + (Math.floor(c / nx) % nz) * CELL];
  const toGoal = (c: number): number => {
    const [x, y, z] = at(c);
    return Math.hypot(x - x1, y - y1, z - z1);
  };
  dist[start] = 0;
  state[start] = 1;
  push(start, toGoal(start));
  while (heap.length > 0) {
    const c = pop();
    const d = dist[c]!;
    if (key[c]! - toGoal(c) > d + 1e-9) continue;
    if (toGoal(c) <= reach) return d + toGoal(c);
    const i = c % nx, k = Math.floor(c / nx) % nz, j = Math.floor(c / (nx * nz));
    for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) for (let di = -1; di <= 1; di++) {
      if (di === 0 && dj === 0 && dk === 0) continue;
      const ii = i + di, jj = j + dj, kk = k + dk;
      if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue;
      const o = (jj * nz + kk) * nx + ii;
      if (!free(o)) continue;
      const nd = d + CELL * Math.hypot(di, dj, dk);
      if (nd < dist[o]!) {
        // A wall thinner than a cell may stand between two free ones: the body must fit half way too.
        const mx = minX + (i + di * 0.5) * CELL, my = minY + (j + dj * 0.5) * CELL, mz = minZ + (k + dk * 0.5) * CELL, ground = w.hf.heightAt(mx, mz);
        if (my < ground - 0.01 || !capsuleFree(w, mx, Math.max(my, ground + 0.05), mz, r, h)) continue;
        dist[o] = nd;
        push(o, nd + toGoal(o));
      }
    }
  }
  return NaN;
}
