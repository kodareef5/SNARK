import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

// The narrow tail stock disappears before the flukes in an automatic reduction.
const sections = [
  ["skull", 6.16, .19, 1.78, .49, 1.89],
  ["skull", 4.18, .62, 1.56, .83, 2.09],
  ["neck", 2.84, .96, 1.39, .55, 2.29],
  ["chest", 1.19, 1.1, 1.37, .33, 2.42],
  ["spine_2", -.79, .96, 1.35, .39, 2.36],
  ["spine_5", -3.12, .68, 1.35, .66, 2.05],
  ["spine_7", -4.89, .46, 1.36, .86, 2.24],
  ["spine_10", -7.19, .31, 1.35, 1.03, 1.67],
  ["spine_12", -8.9, .19, 1.34, 1.15, 1.52],
  ["flukes", -10.42, .16, 1.31, 1.19, 1.44],
  ["flukes", -11.47, 1.37, 1.35, 1.2, 1.44],
] as const;

export function distanceLods(names: readonly string[]): SourceLod[] {
  const xyz: number[] = [], bones: number[] = [], colors: number[] = [], faces: number[] = [];
  function vertex(bone: string, region: number, x: number, y: number, z: number) {
    const joint = names.indexOf(bone);
    if (joint < 0) throw new Error("Missing whale joint " + bone);
    xyz.push(x, y, z);
    colors.push(REGION_BASE + region);
    return bones.push(joint) - 1;
  }
  let previous = 0;
  for (const [i, [bone, z, radius, centre, low, high]] of sections.entries()) {
    const end = i === sections.length - 1;
    const start = vertex(end ? "fluke_l" : bone, end ? 4 : 1, radius, centre, z);
    vertex(bone, 0, 0, high, z);
    vertex(end ? "fluke_r" : bone, end ? 4 : 1, -radius, centre, z);
    vertex(i < 2 ? "jaw" : bone, 2, 0, low, z);
    if (!start) faces.push(0, 1, 2, 0, 2, 3);
    else for (let j = 0; j < 4; j++) {
      const a = previous + j, b = previous + (j + 1) % 4;
      const c = start + j, d = start + (j + 1) % 4;
      if (i === 3 && j >= 2) {
        const fin = vertex(j === 3 ? "tip_l" : "tip_r", 3, j === 3 ? 2.09 : -2.09, .04, 1.29);
        faces.push(a, c, fin, c, b, fin, b, a, fin);
      } else faces.push(a, c, b);
      faces.push(b, c, d);
    }
    previous = start;
    if (end) faces.push(start, start + 2, start + 1, start, start + 3, start + 2);
  }
  return [{ positions: Float32Array.from(xyz), bones: Uint8Array.from(bones),
    indices: Uint32Array.from(faces), colors: Uint8Array.from(colors) }];
}
