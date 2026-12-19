import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Ring = [bone: string, x: number, y: number, z: number, width: number, depth: number, angle: number];

// A full-body collapse joins the feet. Give each foot its own stride at the last level.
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
        colors.push(REGION_BASE + (region === 0 && j ? 2 : bone === "head" ? 5 : region));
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
    ["tail_6", 0, .704, -3.146, .027, .022, 0], ["tail_5", 0, .721, -2.44, .128, .102, 0],
    ["tail_3", 0, .757, -1.63, .22, .198, 0], ["tail_1", 0, .759, -.848, .356, .36, 0],
    ["pelvis", 0, .736, -.47, .52, .49, 0], ["chest", 0, .742, .164, .657, .561, 0],
    ["neck_1", 0, .716, .743, .565, .504, 0], ["neck_2", 0, .781, 1.038, .447, .418, 0],
    ["head", 0, .849, 1.372, .391, .352, 0], ["head", 0, .983, 1.689, .245, .155, 0],
    ["head", 0, .96, 2.074, .157, .122, 0],
  ], 0);
  tube([
    ["head", 0, .716, 1.276, .28, .169, 0], ["jaw", 0, .634, 1.739, .211, .121, 0],
    ["jaw", 0, .591, 1.965, .123, .081, 0],
  ], 2);
  for (const s of [1, -1]) {
    const side = s === 1 ? "_l" : "_r", down = -Math.PI / 2;
    tube([
      ["thigh" + side, s * .357, .909, -.47, .231, .265, down],
      ["shank" + side, s * .503, .465, -.457, .168, .217, down],
      ["hock" + side, s * .475, .245, -.719, .123, .182, down],
      ["toes" + side, s * .532, .012, -.621, .185, .294, down],
    ], 4);
    tube([
      ["arm" + side, s * .471, .879, .694, .237, .301, down],
      ["forearm" + side, s * .614, .416, .51, .125, .205, down],
      ["hand" + side, s * .568, .014, .815, .194, .303, down],
    ], 4);
  }
  return [{ positions: Float32Array.from(positions), colors: Uint8Array.from(colors),
    bones: Uint8Array.from(bones), indices: Uint32Array.from(indices) }];
}
