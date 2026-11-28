// The water's foam noise on numbers, the twin of foamHash and foamNoise in the WATER program (water.ts). Its own file, so
// that water.ts and water-rings.ts both read it.

/** A hash of the cell `x`, `y` of a noise of `n` cells a side that tiles, `n` a power of two, 0 to 1. */
function foamHash(x: number, y: number, n: number): number {
  let h = (Math.imul(x & (n - 1), 1597334677) ^ Math.imul(y & (n - 1), 3812015801)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822519) >>> 0;
  return ((h ^ (h >>> 13)) >>> 8) / 16777216;
}

/** That noise at `x`, `y` in its cells, eased between its cells' corners. */
export function foamNoise(x: number, y: number, n: number): number {
  const i = Math.floor(x), j = Math.floor(y);
  const fx = (x - i) * (x - i) * (3 - 2 * (x - i)), fy = (y - j) * (y - j) * (3 - 2 * (y - j));
  const a = foamHash(i, j, n) * (1 - fx) + foamHash(i + 1, j, n) * fx;
  const b = foamHash(i, j + 1, n) * (1 - fx) + foamHash(i + 1, j + 1, n) * fx;
  return a * (1 - fy) + b * fy;
}
