import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Ring = [bone: string, x: number, y: number, z: number, width: number, depth: number, angle: number];

// A distant animal keeps the outline of the moving spikes.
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
        colors.push(REGION_BASE + (region === 0 && j ? 5 : bone === "head" ? 3 : region));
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
    ["tail_7", 0, 1.013, -4.249, .028, .026, 0], ["tail_6", 0, 1.045, -3.26, .099, .116, 0],
    ["tail_5", 0, 1.071, -2.734, .158, .149, 0], ["tail_3", 0, 1.141, -1.843, .244, .229, 0],
    ["tail_1", 0, 1.221, -1.026, .456, .439, 0], ["pelvis", 0, 1.055, -.592, .629, .71, 0],
    ["chest", 0, .941, .103, .704, .74, 0], ["neck_1", 0, 1.027, .722, .468, .469, 0],
    ["neck_2", 0, 1.066, 1.064, .186, .246, 0], ["head", 0, 1.114, 1.502, .126, .151, 0],
    ["head", 0, 1.056, 1.806, .052, .079, 0],
  ], 0);
  function spike(bone: string, y: number, z: number, w: number, x: number, top: number, back: number) {
    const i = bones.length;
    positions.push(-w, y, z - w, w, y, z - w, 0, y, z + w, x, top, back);
    for (let j = 0; j < 4; j++) {
      bones.push(names.indexOf(bone));
      colors.push(REGION_BASE + (x ? 2 : 1));
    }
    indices.push(i, i + 1, i + 2, i, i + 3, i + 1, i + 1, i + 3, i + 2, i + 2, i + 3, i);
  }
  for (const s of [1, -1]) {
    const side = s === 1 ? "_l" : "_r", down = -Math.PI / 2;
    tube([
      ["thigh" + side, s * .449, 1.233, -.625, .26, .345, down],
      ["shank" + side, s * .487, .612, -.54, .186, .216, down],
      ["toes" + side, s * .508, .009, -.644, .216, .286, down],
    ], 4);
    tube([
      ["arm" + side, s * .256, .987, .69, .216, .253, down],
      ["forearm" + side, s * .257, .466, .536, .128, .163, down],
      ["hand" + side, s * .23, .01, .748, .144, .244, down],
    ], 5);
    spike("chest", 1.079, .566, .188, .93 * s, 1.294, .263);
    spike("tail_1", 1.342, -1.1, .235, .696 * s, 1.931, -1.612);
    spike("tail_2", 1.147, -1.583, .162, .61 * s, 1.72, -2.074);
    spike("tail_4", 1.113, -2.37, .125, .482 * s, 1.434, -2.908);
    spike("tail_6", 1.048, -3.206, .085, .321 * s, 1.211, -3.99);
  }
  spike("pelvis", 1.452, -.613, .252, 0, 2.043, -.944);
  spike("pelvis", 1.481, -.243, .183, 0, 2.037, -.329);
  spike("chest", 1.432, .07, .198, 0, 1.936, .02);
  spike("chest", 1.311, .423, .159, 0, 1.817, .38);
  spike("neck_1", 1.242, .741, .142, 0, 1.644, .727);
  return [{ positions: Float32Array.from(positions), colors: Uint8Array.from(colors),
    bones: Uint8Array.from(bones), indices: Uint32Array.from(indices) }];
}
