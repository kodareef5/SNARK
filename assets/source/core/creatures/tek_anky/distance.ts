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
    ["hull", 0, 1.28, -1.48, .65, .31], ["hull", 0, 1.37, -.4, 1.52, .64],
    ["hull", 0, 1.38, .65, 1.46, .54], ["neck", 0, 1.14, 1.47, .47, .26],
  ]);
  casting(REGION_BASE, [["head", 0, 1.13, 1.52, .48, .30], ["jaw", 0, .99, 2.43, .26, .09]]);
  casting(steel, [
    ["tail_5", 0, .89, -4.23, .33, .13], ["tail_5", 0, .91, -3.76, .80, .30],
    ["tail_4", 0, .89, -3.26, .21, .16], ["tail_2", 0, .98, -2.18, .30, .22],
    ["tail_1", 0, 1.15, -1.18, .43, .31],
  ]);
  for (const [side, sign] of [["l", 1], ["r", -1]] as const) {
    for (const [end, z] of [["front", .94], ["back", -.94]] as const) {
      const key = end + "_" + side, base = bones.length;
      const limb = [[.79, 1.32, -.12], [1.15, .57, -.17], [.69, .56, -.12],
        [.91, .02, -.13], [.93, .06, .38]] as const;
      for (const [i, [x, y, dz]] of limb.entries()) {
        points.push(sign * x, y, z + dz);
        colors.push(steel);
        bones.push(names.indexOf(key + (i === 0 ? "_upper" : i < 3 ? "_shin" : "_foot")));
      }
      for (const [a,b,c] of [[0,1,2], [0,4,1], [0,2,4], [1,3,2], [1,4,3], [2,3,4]] as const) {
        indices.push(base+a, base+(sign > 0 ? b : c), base+(sign > 0 ? c : b));
      }
    }
  }
  return [{ positions: Float32Array.from(points), indices: Uint32Array.from(indices),
    colors: Uint8Array.from(colors), bones: Uint8Array.from(bones) }];
}
