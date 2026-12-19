import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Ring = [bone: string, x: number, y: number, z: number, width: number, height: number];

// Keep all eight legs and both pincers moving when each spans only a few pixels.
export function distanceLods(names: readonly string[]): SourceLod[] {
  const positions: number[] = [], bones: number[] = [], colors: number[] = [], indices: number[] = [];
  function tube(rings: Ring[], region: number, n = 3, leg = false) {
    const first = bones.length;
    for (const [bone, x, y, z, w, h] of rings) {
      const at = bones.length;
      for (let j = 0; j < n; ++j) {
        const a = j * Math.PI * 2 / n, v = h * Math.cos(a);
        positions.push(x - w * Math.sin(a), y + (leg ? 0 : v), z + (leg ? v : 0));
        bones.push(names.indexOf(bone));
        const k = region === 0 ? (j === 0 ? 1 : j === 3 ? 5 : 0) : bone.startsWith("hand") ? 3 : region;
        colors.push(REGION_BASE + k);
        if (at !== first) {
          const b = at + j, c = at + (j + 1) % n;
          indices.push(b - n, c - n, c, b - n, c, b);
        }
      }
    }
    const last = bones.length - n;
    for (let i = 1; i < n - 1; ++i) indices.push(first, first + i + 1, first + i, last, last + i, last + i + 1);
  }
  tube([
    ["shell", 0, 3.76, -1.29, .12, .09], ["shell", 0, 3.78, -.86, 1.24, .41],
    ["shell", 0, 3.82, -.04, 1.78, .53], ["shell", 0, 3.74, .77, 1.42, .43],
    ["head", 0, 3.64, 1.26, .77, .31], ["head", 0, 3.53, 1.57, .24, .092],
  ], 0, 6);
  for (const s of [1, -1]) {
    const side = s === 1 ? "_l" : "_r";
    const spans = [
      [1.89, 4.03, -1.03, 2.84, 2.81, -1.65, 3.68, -2.2],
      [1.64, 3.82, -.22, 2.54, 2.46, -.16, 2.36, -.1],
      [1.72, 4.48, -.17, 3.21, 2.65, -.03, 3.75, .23],
      [2.52, 4.51, 1.25, 3.21, 3.02, 2.19, 3.69, 3.02],
    ] as const;
    for (const [i, [x, y, z, a, b, c, u, v]] of spans.entries()) {
      const hip = "hip_" + i + side, shin = "shin_" + i + side;
      tube([
        [hip, s * 1.34, y + .17, z * .49, .22, .19], [hip, s * x, y, z, .29, .24],
        [shin, s * a, b, c, .23, .25], [shin, s * (a + u) / 2, b / 2, (c + v) / 2, .16, .18],
        ["toe_" + i + side, s * u, .01, v, .035, .037],
      ], 4, 3, true);
    }
    tube([
      ["arm" + side, s, 3.64, .94, .34, .29], ["elbow" + side, s * 1.57, 3.26, 2.21, .34, .32],
      ["forearm" + side, s * 2.04, 2.65, 4.03, .32, .34], ["hand" + side, s * 1.79, 2.07, 5.29, .54, .59],
      ["hand" + side, s * 1.43, 2.19, 6.18, .29, .24], ["hand" + side, s * .51, 1.63, 6.92, .09, .071],
    ], 2);
    tube([
      ["hand" + side, s * 1.68, 1.84, 5.39, .28, .29], ["finger" + side, s * 1.34, 1.26, 6.05, .29, .28],
      ["finger" + side, s * .48, .87, 6.77, .049, .048],
    ], 3);
  }
  return [{ positions: Float32Array.from(positions), colors: Uint8Array.from(colors),
    bones: Uint8Array.from(bones), indices: Uint32Array.from(indices) }];
}
