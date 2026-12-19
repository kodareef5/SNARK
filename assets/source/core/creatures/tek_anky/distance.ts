// The last silhouette keeps the moving feet, beak and broad end of the club.
import { nearestColour, REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Section = [bone: string, x: number, y: number, z: number, width: number, height: number];

export function ankyDistance(names: readonly string[], palette: Uint8Array): SourceLod[] {
  const points: number[] = [], bones: number[] = [], colors: number[] = [], indices: number[] = [];
  const steel = nearestColour(palette, 111, 122, 126);
  function casting(color: number, sections: Section[]) {
    const start = bones.length;
    for (const [name, x, y, z, w, h] of sections) {
      const bone = names.indexOf(name);
      if (bone < 0) throw Error("Missing Anky joint " + name);
      for (const [dx, dy] of [[w, 0], [0, h], [-w, 0], [0, -h]] as const) {
        points.push(x + dx, y + dy, z);
        colors.push(color);
        bones.push(bone);
      }
    }
    indices.push(start, start + 2, start + 1, start, start + 3, start + 2);
    for (let row = 1; row < sections.length; row++) {
      const base = start + 4 * (row - 1);
      for (let i = 0; i < 4; i++) {
        const a = base + i, b = base + (i + 1) % 4;
        indices.push(a, b, b + 4, a, b + 4, a + 4);
      }
    }
    const end = bones.length - 4;
    indices.push(end, end + 1, end + 2, end, end + 2, end + 3);
  }
  casting(REGION_BASE, [
    ["pelvis", 0, 1.93, -2.63, .69, .68], ["pelvis", 0, 1.89, -1.42, 1.76, 1.32],
    ["chest", 0, 1.96, .43, 1.86, 1.32], ["chest", 0, 1.88, 1.69, 1.42, .93],
    ["neck", 0, 2.09, 2.31, .63, .46],
  ]);
  casting(REGION_BASE, [
    ["head", 0, 2.13, 2.18, .58, .32], ["head", 0, 2.14, 2.84, .77, .45],
    ["jaw", 0, 1.98, 3.94, .21, .23],
  ]);
  casting(steel, [
    ["tail_6", 0, 1.97, -7.06, .35, .34], ["tail_6", 0, 1.91, -6.51, .63, .59],
    ["tail_5", 0, 1.9, -5.97, .26, .27], ["tail_3", 0, 1.91, -3.92, .53, .32],
    ["tail_1", 0, 2, -2.34, .79, .51],
  ]);
  for (const [side, sign] of [["l", 1], ["r", -1]] as const) {
    casting(steel, [["chest", 1.1*sign, 2.45, 1.23, .265, .24], ["gun_"+side, 1.1*sign, 2.45, 3.74, .156, .156]]);
    for (const [end, z] of [["fore", 1.57], ["hind", -1.58]] as const) {
      const base = bones.length;
      const limb = [[.94, 1.89, -.16], [1.47, .87, -.24], [.59, .81, -.22],
        [.98, .02, -.29], [1.01, .08, .49]] as const;
      for (const [i, [x, y, dz]] of limb.entries()) {
        points.push(sign * x, y, z + dz);
        colors.push(steel);
        bones.push(names.indexOf(end + (i === 0 ? "_upper_" : i < 3 ? "_lower_" : "_paw_") + side));
      }
      for (const [a,b,c] of [[0,1,2], [0,4,1], [0,2,4], [1,3,2], [1,4,3], [2,3,4]] as const) {
        indices.push(base+a, base+(sign > 0 ? b : c), base+(sign > 0 ? c : b));
      }
    }
  }
  return [{ positions: Float32Array.from(points), indices: Uint32Array.from(indices),
    colors: Uint8Array.from(colors), bones: Uint8Array.from(bones) }];
}
