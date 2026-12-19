import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Point = [number, number, number, string];

// The long, thin tail collapses early when the whole body is simplified.
export function distanceLods(names: readonly string[]): SourceLod[] {
  const positions: number[] = [], bones: number[] = [], colors: number[] = [], indices: number[] = [];
  const vertices = new Map<Point, Map<number, number>>();
  const vertex = (point: Point, dye: number) => {
    let byDye = vertices.get(point);
    if (!byDye) vertices.set(point, byDye = new Map());
    let index = byDye.get(dye);
    if (index === undefined) {
      const [x, y, z, bone] = point;
      index = colors.length;
      byDye.set(dye, index);
      positions.push(x, y, z);
      bones.push(names.indexOf(bone));
      colors.push(REGION_BASE + dye);
    }
    indices.push(index);
  };
  function shell(start: Point, rings: Point[][], end: Point, dyes: number[], mirror = false) {
    const tri = (a: Point, b: Point, c: Point, dye: number) => {
      vertex(a, dye);
      vertex(mirror ? c : b, dye);
      vertex(mirror ? b : c, dye);
    };
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      tri(start, rings[0]![j]!, rings[0]![i]!, dyes[0]!);
      for (let k = 1; k < rings.length; k++) {
        const lo = rings[k - 1]!, hi = rings[k]!;
        tri(lo[i]!, lo[j]!, hi[i]!, dyes[k]!);
        tri(hi[i]!, lo[j]!, hi[j]!, dyes[k]!);
      }
      const last = rings.at(-1)!;
      tri(last[i]!, last[j]!, end, dyes.at(-1)!);
    }
  }
  function spine(bone: string, up: number, z: number, r: number): Point[] {
    return [[r, up, z, bone], [0, up + r, z, bone], [-r, up, z, bone], [0, up - r, z, bone]];
  }
  shell([0, .19, -.845, "tail_4"], [
    spine("tail_2", .19, -.235, .022), spine("pelvis", .186, .04, .085),
    spine("neck", .194, .23, .055), spine("head", .254, .407, .082),
  ], [0, .225, .526, "head"], [5, 5, 0, 0, 1]);
  for (const s of [1, -1]) {
    const side = s === 1 ? "_l" : "_r";
    const wing = (x: number, z: number, chord: number, bone: string): Point[] => {
      const name = bone + side;
      return [[s * x, .209, z, name], [s * x, .21, z + chord, name], [s * x, .175, z, name], [s * x, .17, z - chord, name]];
    };
    shell([0, .19, .061, "chest"], [wing(.11, .06, .102, "arm"), wing(.37, .063, .129, "wrist")],
      [s * .79, .193, .08, "tips" + side], [0, 2, 2], s < 0);
  }
  return [{ positions: Float32Array.from(positions), bones: Uint8Array.from(bones),
    colors: Uint8Array.from(colors), indices: Uint32Array.from(indices) }];
}
