import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Ring = [bone: string, x: number, y: number, z: number, width: number, depth: number];

// A plain reduction drops the tip of the tail, then joins the feet into a single spike.
export function distanceLods(names: readonly string[]): SourceLod[] {
  return [false, true].map(far => {
    const positions: number[] = [], bones: number[] = [], colors: number[] = [], indices: number[] = [];
    function point(name: string, region: number, x: number, y: number, z: number) {
      const bone = names.indexOf(name);
      if (bone < 0) throw new Error("The Dilophosaur needs " + name);
      positions.push(x, y, z);
      colors.push(REGION_BASE + region);
      return bones.push(bone) - 1;
    }
    function tube(rows: Ring[], n: number, leg = false) {
      const start = bones.length;
      rows.forEach(([name, x, y, z, w, h], i) => {
        const base = bones.length;
        for (let j = 0; j < n; j++) {
          const a = 2 * Math.PI * j / n, u = Math.sin(a), v = h * Math.cos(a);
          const dye = leg ? 0 : v < -.3*h ? 2 : name === "head" && v > .5*h ? 5 : i % 2 && v > 0 ? 1 : 0;
          point(name, dye, x - w*u, leg ? y : y+v, leg ? z+v : z);
          if (i) {
            const b = base + j, c = base + (j+1) % n;
            indices.push(b-n, c-n, c, b-n, c, b);
          }
        }
      });
      const top = bones.length - n;
      for (let i = 1; i < n-1; i++) indices.push(start, start+i+1, start+i, top, top+i, top+i+1);
    }
    const spine: Ring[] = [
      ["tail_6", 0, .51, -1.71, .008, .009], ["tail_4", 0, .56, -.971, .023, .034],
      ["tail_3", 0, .58, -.56, .042, .054], ["tail_1", 0, .604, -.26, .102, .099],
      ["pelvis", 0, .61, .008, .166, .163], ["chest", 0, .594, .255, .152, .154],
      ["neck_1", 0, .65, .425, .079, .093], ["neck_2", 0, .74, .63, .061, .094],
      ["head", 0, .862, .831, .091, .123], ["head", 0, .845, 1.08, .033, .029],
    ];
    tube(far ? spine.filter((_, i) => ![1, 3, 6].includes(i)) : spine, far ? 4 : 6);
    tube([["jaw", 0, .802, .817, .056, .038], ["jaw", 0, .691, .986, .032, .025]], 3);
    for (const [side, s] of [["l", 1], ["r", -1]] as const) {
      const leg: Ring[] = [
        ["thigh_"+side, s*.096, .612, .012, .086, .124], ["shank_"+side, s*.104, .429, .07, .069, .068],
        ["hock_"+side, s*.116, .208, -.047, .032, .048], ["toes_"+side, s*.121, .008, .053, .052, .096],
      ];
      tube(far ? [leg[0]!, leg[3]!] : leg, far ? 3 : 4, true);
      if (!far) tube([
        ["arm_"+side, s*.112, .61, .364, .057, .044], ["hand_"+side, s*.209, .413, .576, .039, .041],
      ], 3);
      const n = far ? 5 : 7;
      const middle = "frill_mid_" + side;
      const front = point(middle, 4, s*.174, .823, .793);
      const back = point(middle, 3, s*.174, .823, .738);
      const first = bones.length;
      for (let i = 0; i < n; i++) {
        const a = 2 * Math.PI * i / n, dx = Math.cos(a), dy = Math.sin(a);
        const ray = dy > .55 ? "high" : dy < -.55 ? "low" : "mid";
        point(dx < -.7 ? "head" : "frill_"+ray+"_"+side, 3, s*(.218+.205*dx), .807+.238*dy, .752+.077*dy);
        const b = first + i, c = first + (i+1) % n;
        indices.push(b, c, s > 0 ? front : back, c, b, s > 0 ? back : front);
      }
    }
    return { positions: Float32Array.from(positions), colors: Uint8Array.from(colors),
      bones: Uint8Array.from(bones), indices: Uint32Array.from(indices) };
  });
}
