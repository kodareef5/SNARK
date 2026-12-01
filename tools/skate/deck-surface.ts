import type { SourceLod } from "../pack/write.ts";

/** The height of the cooked deck triangles at a point, with an optional posed vertex buffer. */
export function deckSurface(lod: SourceLod, v: ArrayLike<number> = lod.positions): (x: number,z: number) => number {
  const index = lod.indices;
  const cell = .025, bins = new Map<string, number[]>();
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i]!*3,index[i+1]!*3,index[i+2]!*3];
    if (corners.some(j => lod.positions[j+1]! < .075)) continue;
    const xs = corners.map(j => Math.floor(v[j]!/cell)), zs = corners.map(j => Math.floor(v[j+2]!/cell));
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) for (let z = Math.min(...zs); z <= Math.max(...zs); z++) {
      const key = x+","+z;
      if (!bins.has(key)) bins.set(key,[]);
      bins.get(key)!.push(i);
    }
  }
  return (x,z) => {
    let top = -Infinity;
    for (const i of bins.get(Math.floor(x/cell)+","+Math.floor(z/cell)) ?? []) {
      const a = index[i]!*3, b = index[i+1]!*3, c = index[i+2]!*3;
      const bx = v[b]!-v[a]!, bz = v[b+2]!-v[a+2]!, cx = v[c]!-v[a]!, cz = v[c+2]!-v[a+2]!;
      const det = bx*cz-bz*cx;
      if (Math.abs(det) < 1e-12) continue;
      const u = ((x-v[a]!)*cz-(z-v[a+2]!)*cx)/det, t = (bx*(z-v[a+2]!)-bz*(x-v[a]!))/det;
      if (u >= 0 && t >= 0 && u+t <= 1) top = Math.max(top,v[a+1]!+u*(v[b+1]!-v[a+1]!)+t*(v[c+1]!-v[a+1]!));
    }
    return top;
  };
}
