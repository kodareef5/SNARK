import { REGION_BASE } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

export const plates = ["head", "nape", "neck", "withers", "shoulder", "mantle", "chest",
  "rib1", "rib2", "rib3", "rib4", "rib5", "rib6", "rib7", "rib8", "rib9", "tail"];

// Keep the leg wave beyond the point where a reducer would drop the claws.
export function distanceLods(names: readonly string[]): SourceLod[] {
  function skin(level: number): SourceLod {
    const xyz: number[] = [], bones: number[] = [], colours: number[] = [], indices: number[] = [];
    const sides = level === 0 ? 6 : 4;
    function point(name: string, colour: number, x: number, y: number, z: number) {
      bones.push(names.indexOf(name));
      colours.push(REGION_BASE + colour);
      xyz.push(x, y, z);
    }
    function ring(name: string, z: number, width: number, height: number) {
      const end = bones.length;
      for (let j = 0; j < sides; j++) {
        const a = Math.PI * 2 * j / sides;
        point(name, Math.sin(a) > .01 ? 0 : 1, width * Math.cos(a), .36 + height * Math.sin(a), z);
      }
      if (!end) return;
      for (let j = 0; j < sides; j++) {
        const b = end + j, c = end + (j+1)%sides;
        indices.push(b-sides, c-sides, c, b-sides, c, b);
      }
    }
    function claw(name: string, toe: string, side: number, z: number, feeler: boolean) {
      const start = bones.length;
      const x = feeler ? .13 : .29, y = feeler ? .373 : .251;
      point(name, 2, side*x, y, z-.067);
      point(name, 2, side*x, y, z+.067);
      point(name, 2, side*(x+(feeler ? .024 : .066)), y+.093, z);
      point(toe, 2, side*(feeler ? .51 : .478), feeler ? .92 : .019, feeler ? 3.15 : z-.04);
      for (const [a,b,c] of [[0,1,2], [1,0,3], [1,3,2], [0,2,3]] as const) {
        indices.push(start+a, start+(side>0 ? b : c), start+(side>0 ? c : b));
      }
    }
    ring("tail", -2.88, .22, .16);
    for (let i = 16; i >= 0; i -= level === 2 ? 2 : 1) {
      const z = i === 16 ? -2.522 : 2.431 - .305*i, name = plates[i]!;
      const width = i === 0 ? .338 : i === 16 ? .413 : .496;
      if (!level) ring(name, z-.131, width*.76, .237);
      ring(name, z+.012, width, level ? .27 : .296);
    }
    ring("head", 2.735, .149, .252);
    const top = bones.length-sides;
    for (let j = 1; j < sides-1; j++) indices.push(0,j+1,j,top,top+j,top+j+1);
    for (const [side,sign] of [["l",1],["r",-1]] as const) {
      if (level !== 2) plates.forEach((name,i) => {
        if (level > 0 && i%2) return;
        claw(name, "foot_"+i+"_"+side, sign, i === 16 ? -2.522 : 2.431-.305*i, false);
      });
      claw("antenna_"+side, "tip_"+side, sign, 2.655, true);
    }
    return { positions: Float32Array.from(xyz), colors: Uint8Array.from(colours),
      indices: Uint32Array.from(indices), bones: Uint8Array.from(bones) };
  }
  return [skin(0),skin(1),skin(2)];
}
