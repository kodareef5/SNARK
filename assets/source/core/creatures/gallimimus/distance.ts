import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Ring = [bone: string, x: number, y: number, z: number, width: number, depth: number, angle: number];

// A full-body collapse joins the feet. Keep both strides and follow the curve of the neck.
export function distanceLods(names: readonly string[]): SourceLod[] {
  const positions: number[] = [], bones: number[] = [], colors: number[] = [], indices: number[] = [];
  function tube(rings: Ring[], region: number) {
    const first = bones.length;
    for (const [bone, x, y, z, w, r, angle] of rings) {
      const at = bones.length;
      for (let j = 0; j < 3; ++j) {
        const a = j * Math.PI * 2 / 3, h = r * Math.cos(a);
        positions.push(x - w * Math.sin(a), y + h * Math.cos(angle), z - h * Math.sin(angle));
        bones.push(names.indexOf(bone));
        colors.push(REGION_BASE + (region === 0 && j ? 2 : bone === "head" ? 3 : region));
        if (at !== first) {
          const b = at + j, c = at + (j + 1) % 3;
          indices.push(b - 3, c - 3, c, b - 3, c, b);
        }
      }
    }
    const last = bones.length - 3;
    indices.push(first, first + 2, first + 1, last, last + 1, last + 2);
  }
  tube([
    ["tail_6", 0, 2.154, -4.245, .009, .014, 0], ["tail_3", 0, 2.25, -1.85, .099, .128, 0],
    ["tail_1", 0, 2.229, -.61, .268, .37, 0], ["pelvis", 0, 2.19, .035, .434, .548, 0],
    ["chest", 0, 2.21, .843, .304, .47, .18], ["neck_2", 0, 2.619, 1.563, .156, .178, .84],
    ["neck_3", 0, 3.127, 1.795, .098, .142, 1.57], ["head", 0, 3.57, 1.886, .17, .225, .42],
    ["head", 0, 3.469, 2.506, .023, .054, 0],
  ], 0);
  for (const s of [1, -1]) {
    const side = s === 1 ? "_l" : "_r", down = -Math.PI / 2;
    tube([
      ["thigh" + side, s * .244, 2.337, 0, .195, .33, down],
      ["hock" + side, s * .19, 1.103, -.142, .088, .104, down],
      ["toes" + side, s * .239, .026, .081, .125, .32, down],
    ], 5);
    tube([
      ["arm" + side, s * .216, 2.271, 1.13, .119, .13, down],
      ["hand" + side, s * .482, 1.566, 1.77, .069, .113, down],
    ], 4);
  }
  return [{ positions: Float32Array.from(positions), colors: Uint8Array.from(colors),
    bones: Uint8Array.from(bones), indices: Uint32Array.from(indices) }];
}
