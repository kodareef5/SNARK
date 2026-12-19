import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Ring = [x: number, y: number, z: number, radius: number, bone: string];

function level(names: readonly string[], step: number): SourceLod {
  const points: number[] = [], bones: number[] = [], colors: number[] = [], indices: number[] = [];
  function point(x: number, y: number, z: number, bone: string, dye: number) {
    const index = names.indexOf(bone);
    if (index < 0) throw new Error("Missing tentacle joint " + bone);
    points.push(x, y, z);
    bones.push(index);
    return colors.push(REGION_BASE + dye) - 1;
  }
  function join(a: number, b: number, sides: number) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      indices.push(a + i, a + j, b + i, a + j, b + j, b + i);
    }
  }
  function caps(top: number, a: number, b: number, bottom: number, sides: number) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      indices.push(top, a + j, a + i, bottom, b + i, b + j);
    }
  }

  const sides = [20, 12, 8][step]!, rows = 4 - step;
  const top = point(0, 1.19, 0, "bell", 0);
  for (let row = 1; row <= rows; row++) {
    const t = Math.PI * row / (2 * rows);
    for (let i = 0; i < sides; i++) {
      const theta = 2 * Math.PI * i / sides;
      const bone = row * 2 <= rows ? "bell" : "rib_" + (Math.round(i * 8 / sides) % 8);
      const dye = row === rows ? 1 : i === sides / 4 ? 2 : 0;
      point(.387 * Math.cos(theta) * Math.sin(t), .919 + .271 * Math.cos(t), .30 * Math.sin(theta) * Math.sin(t), bone, dye);
    }
    if (row > 1) join(1 + (row - 2) * sides, 1 + (row - 1) * sides, sides);
  }
  caps(top, 1, 1 + (rows - 1) * sides, point(0, .881, 0, "bell", 3), sides);

  // A pointed tube stays closed as each thin thread follows its bend.
  function arm(top: Ring, rings: Ring[], end: Ring, lace = false) {
    const n = lace ? 4 : 3;
    const start = point(top[0], top[1], top[2], top[4], lace ? 3 : 4);
    for (const [j, [x, y, z, width, bone]] of rings.entries()) {
      for (let i = 0; i < n; i++) {
        const a = 2 * Math.PI * i / n;
        point(x + width * Math.cos(a), y, z + width * Math.sin(a), bone, lace ? 3 : 4);
      }
      if (j) join(start + 1 + (j - 1) * n, start + 1 + j * n, n);
    }
    caps(start, start + 1, start + 1 + (rings.length - 1) * n, point(end[0], end[1], end[2], end[4], 5), n);
  }
  for (const s of [1, -1]) {
    const side = s > 0 ? "_l_" : "_r_";
    for (const sign of [1, -1]) {
      const key = (sign > 0 ? "fore" : "aft") + side;
      for (let strand = 0; strand < 3 - step; strand++) {
        const edge = strand === 2, inner = strand === 0;
        const k = edge ? "edge" + side : key;
        const z = (edge ? .075 : .15) * sign;
        const tip = inner ? .058 : edge ? .26 : .151;
        const rings: Ring[] = [
          [(edge ? .264 : inner ? .19 : .21) * s, .81, z, .008, k + "0"],
          [(inner ? .149 : edge ? .30 : .232) * s, .5, z, .009, k + "1"],
          [(inner ? .084 : edge ? .29 : .19) * s, .25, z * .82, .007, k + "2"],
        ];
        arm([(edge ? .249 : inner ? .192 : .208) * s, .98, z, 0, k + "0"], rings.slice(step === 2 ? 1 : 0, step === 0 ? 3 : 2),
          [tip * s, inner ? .025 : edge ? .21 : .13, z * .51, 0, k + "2"]);
      }
    }
    const edge = "edge" + side;
    const fringe: Ring[] = [[.32 * s, .79, 0, .008, edge + "0"], [.377 * s, .54, 0, .008, edge + "1"]];
    arm([.29 * s, .977, 0, 0, edge + "0"], fringe.slice(step === 2 ? 1 : 0), [.377 * s, .38, 0, 0, edge + "2"]);
    for (const outer of step === 2 ? [false] : [false, true]) {
      const k = (outer ? "outer" : "inner") + side;
      const x = s * (outer ? .153 : .059);
      const ruffles: Ring[] = [[x, .839, 0, .09, k + "0"], [x, .765, 0, .072, k + "1"], [x, .678, 0, .047, k + "1"]];
      arm([x, 1, 0, 0, k + "0"], step === 0 ? ruffles : [ruffles[1]!], [x, outer ? .62 : .54, 0, 0, k + "1"], true);
    }
  }
  return { positions: Float32Array.from(points), colors: Uint8Array.from(colors),
    indices: Uint32Array.from(indices), bones: Uint8Array.from(bones) };
}

export function distanceLods(names: readonly string[]): SourceLod[] {
  return [0, 1, 2].map(step => level(names, step));
}
