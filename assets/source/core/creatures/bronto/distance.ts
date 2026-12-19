import { nearestColour, REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Ring = readonly [bone: string, x: number, y: number, z: number, width: number, radius: number];

const spine: Ring[] = [
  ["tail_9", 0, 3.26, -12.61, .04, .06],
  ["tail_7", 0, 3.54, -9.32, .15, .19],
  ["tail_4", 0, 3.62, -6.4, .39, .44],
  ["tail_2", 0, 3.79, -4.35, .73, .95],
  ["tail_1", 0, 3.75, -3.04, 1.57, 1.58],
  ["pelvis", 0, 3.68, -1.94, 1.86, 1.88],
  ["chest", 0, 3.38, -.26, 1.62, 1.83],
  ["chest", 0, 3.38, 1.26, 1.29, 1.5],
  ["chest", 0, 3.53, 2.39, 1.27, 1.25],
  ["neck_1", 0, 4.09, 3.56, .57, .74],
  ["neck_3", 0, 4.69, 5.65, .42, .57],
  ["neck_6", 0, 5.55, 8.24, .27, .41],
  ["head", 0, 6.19, 10.57, .26, .37],
  ["head", 0, 6.12, 11.22, .13, .16],
];

export function distanceLods(names: readonly string[]): SourceLod[] {
  return [false, true].map(far => {
    const positions: number[] = [], colors: number[] = [], bones: number[] = [], indices: number[] = [];
    function tube(rows: Ring[], sides: number, leg = false) {
      const first = colors.length;
      for (const [name, x, y, z, width, radius] of rows) {
        const bone = names.indexOf(name);
        if (bone < 0) throw new Error("Missing Bronto joint " + name);
        for (let i = 0; i < sides; i++) {
          const a = 2 * Math.PI * i / sides, c = Math.cos(a);
          positions.push(x + width * Math.sin(a), y + (leg ? 0 : radius * c), z + (leg ? radius * c : 0));
          bones.push(bone);
          colors.push(REGION_BASE + (leg ? 2 : c > .65 ? 5 : c < -.65 ? 1 : z > 3 ? 3 : z < -4 ? 4 : 0));
        }
      }
      for (let row = 1; row < rows.length; row++) {
        for (let i = 0; i < sides; i++) {
          const a = first + (row - 1) * sides + i, b = first + (row - 1) * sides + (i + 1) % sides;
          indices.push(a, a + sides, b, b, a + sides, b + sides);
        }
      }
      const last = first + sides * (rows.length - 1);
      for (let i = 1; i < sides - 1; i++) indices.push(first, first + i, first + i + 1, last, last + i + 1, last + i);
    }
    // The narrow end of the tail otherwise loses three metres at distance.
    tube(far ? spine.filter((_, i) => ![1, 3, 4, 7, 11].includes(i)) : spine, far ? 4 : 5);
    for (const s of [1, -1]) {
      const side = s > 0 ? "_l" : "_r";
      const fore: Ring[] = [
        ["fore_upper" + side, .85 * s, 3.65, 2.23, .47, .66],
        ["fore_lower" + side, .89 * s, 1.85, 2.09, .34, .42],
        ["fore_paw" + side, .85 * s, 0, 2.41, .39, .55],
      ];
      const hind: Ring[] = [
        ["hind_upper" + side, 1.31 * s, 3.81, -2.48, .71, .92],
        ["hind_lower" + side, 1.29 * s, 2.09, -2.33, .51, .68],
        ["hind_paw" + side, 1.32 * s, 0, -2.27, .49, .63],
      ];
      for (const rows of [fore, hind]) tube(far ? [rows[0]!, rows[2]!] : rows, far ? 3 : 4, true);
    }
    return { positions: Float32Array.from(positions), bones: Uint8Array.from(bones),
      colors: Uint8Array.from(colors), indices: Uint32Array.from(indices) };
  });
}

// A whole slab survives at the horizon, where reducing individual boards would leave gaps.
export function platformLods(names: readonly string[], palette: Uint8Array): SourceLod[] {
  const deck = names.indexOf("deck"), chest = names.indexOf("chest");
  const iron = nearestColour(palette, 54, 58, 59), brass = nearestColour(palette, 164, 123, 69);
  const oak = nearestColour(palette, 140, 93, 55), hide = nearestColour(palette, 74, 43, 27);
  return [false, true].map(far => {
    const positions: number[] = [], colors: number[] = [], bones: number[] = [], indices: number[] = [];
    function box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, bone = deck, tilt = 0) {
      const start = bones.length;
      for (let i = 0; i < 8; i++) {
        const u = i & 1 ? .5 : -.5;
        positions.push(x + u * w, y + (i & 2 ? h : -h) / 2 + u * tilt, z + (i & 4 ? d : -d) / 2);
        bones.push(bone);
        colors.push(color);
      }
      for (const [a, b, c, d] of [[0,2,3,1], [4,5,7,6], [0,4,6,2], [1,3,7,5], [0,1,5,4], [2,6,7,3]] as const) {
        indices.push(start + a, start + b, start + c, start + a, start + c, start + d);
      }
    }
    box(hide, 0, 4.95, 2, .65, .22, .73, chest);
    if (far) {
      box(oak, 0, 5.7375, -1.5, 6, .275, 6);
      box(hide, 0, 5.26, -1.5, 2.28, .73, 4.18);
    } else {
      box(oak, 0, 5.795, -1.5, 5.67, .16, 5.69);
      for (const sign of [-1, 1]) {
        box(iron, sign * 2.91, 5.738, -1.5, .18, .274, 6);
        box(iron, 0, 5.738, sign * 2.91 - 1.5, 5.657, .274, .18);
        box(hide, sign * 1.1, 4.98, -1.5, .29, .3, 4.29);
        box(hide, sign * 1.05, 4.1, 1.24, .63, .15, 1.55, chest, -sign * .93);
        for (const z of [-4.395, 1.395]) box(brass, sign * 2.76, 5.73, z, .52, .301, .23);
        for (const z of [-3.5, -1.5, .5]) box(hide, sign * 1.77, 5.27, z, 1.87, .22, .21, deck, sign * .78);
      }
      for (const z of [-3.5, -1.5, .5]) box(iron, 0, 5.61, z, 5.71, .23, .17);
      for (const z of [.91, -.91]) {
        const radius = z > 0 ? 1.38 : 1.63;
        const bone = z > 0 ? chest : names.indexOf("pelvis");
        const first = bones.length;
        for (let j = 0; j < 16; j++) {
          const a = j * Math.PI / 8;
          for (const [dr, dz] of [[0,-1], [1,-1], [1,1], [0,1]] as const) {
            const r = radius + dr * .083;
            positions.push(r * Math.cos(a), 3.32 + r * Math.sin(a) * 1.116, z + dz * .224);
            bones.push(bone);
            colors.push(hide);
          }
          const here = first + 4 * j, next = first + 4 * ((j + 1) % 16);
          for (let k = 0; k < 4; k++) {
            const t = (k + 1) % 4;
            indices.push(here + k, next + k, next + t, here + k, next + t, here + t);
          }
        }
      }
    }
    return { positions: Float32Array.from(positions), bones: Uint8Array.from(bones),
      colors: Uint8Array.from(colors), indices: Uint32Array.from(indices) };
  });
}
