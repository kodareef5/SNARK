// The last two saddles keep the armored profile, chest aperture pair and brow at a few pixels.
import { nearestColour } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Ring = [z: number, x: number, y: number, width: number, rise: number, drop: number, bone: string];

export function rexArmorDistance(names: readonly string[], palette: Uint8Array): SourceLod[] {
  const silver = nearestColour(palette, 161, 176, 183);
  const blue = nearestColour(palette, 73, 97, 117);
  const dark = nearestColour(palette, 51, 65, 73);
  const light = nearestColour(palette, 61, 211, 237);
  return [true, false].map(detailed => {
    const positions: number[] = [], indices: number[] = [], colors: number[] = [], bones: number[] = [];
    function hull(rings: Ring[], sides: number, color: (a: number, ring: number) => number) {
      const start = colors.length;
      for (const [j,[z,x,y,w,up,down,bone]] of rings.entries()) {
        for (let k = 0; k < sides; k++) {
          const a = k * Math.PI * 2 / sides, dy = Math.cos(a);
          positions.push(x + w*Math.sin(a), y + dy*(dy > 0 ? up : down), z);
          colors.push(color(a,j));
          bones.push(names.indexOf(bone));
        }
      }
      for (let j = 0; j < rings.length-1; j++) {
        const base = start+j*sides;
        for (let k = 0; k < sides; k++) {
          const n = (k+1)%sides;
          indices.push(base+k,base+sides+k,base+sides+n, base+k,base+sides+n,base+n);
        }
      }
      const end = start+(rings.length-1)*sides;
      for (let k = 1; k < sides-1; k++) indices.push(start,start+k,start+k+1,end,end+k+1,end+k);
    }
    const shell: Ring[] = [
      [-2.10,0,4.00,.32,.33,.06,"tail_2"],[-1.28,0,4.08,.63,.53,.23,"tail_1"],
      [-.36,0,4.12,1.10,.78,.56,"pelvis"],[.32,0,4.10,1.35,.89,.94,"pelvis"],
      [1.27,0,4.00,1.03,.93,1.14,"spine"],[1.95,0,4.13,1.17,1.00,1.01,"chest"],
      [2.65,0,4.08,.91,.94,.75,"chest"],[3.28,0,4.43,.71,.99,.84,"neck_2"],
    ];
    hull(detailed ? shell.filter((_,i) => i !== 1) : shell.filter((_,i) => [0,3,4,5,7].includes(i)), detailed ? 8 : 6,
      (a,j) => Math.cos(a) < -.45 ? dark : Math.cos(a) > .7 || j%3 === 1 ? silver : blue);
    const crown: Ring[] = [
      [3.40,0,5.12,.51,.51,.39,"neck_2"],[3.80,0,5.25,.70,.59,.55,"skull"],
      [4.38,0,5.40,.55,.26,.12,"skull"],[5.42,0,5.18,.18,.12,.05,"skull"],
    ];
    hull(detailed ? crown : [crown[0]!,crown[1]!,crown[3]!],detailed ? 6 : 4,
      a => Math.cos(a) < 0 ? blue : silver);
    for (const sign of [-1,1]) {
      const cannon: Ring[] = [[1.54,sign*1.23,4.56,.15,.17,.15,"chest"],
        [2.04,sign*1.23,4.56,.25,.25,.20,"chest"],[2.72,sign*1.23,4.57,.17,.16,.16,"chest"],
        [3.62,sign*1.23,4.57,.14,.135,.135,"chest"]];
      const rows = detailed ? [cannon[0]!,cannon[1]!,cannon[3]!] : [cannon[1]!,cannon[3]!];
      hull(rows,4,(a,j) => j === rows.length-1 ? light : Math.cos(a) < 0 ? dark : silver);
    }
    if (detailed) {
      hull([[.40,0,5.04,.34,.13,.13,"spine"],[.72,0,5.00,.35,.08,.07,"spine"],
            [1.43,0,5.03,.19,.09,.06,"spine"]],4,() => dark);
    }
    return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices),
      bones: Uint8Array.from(bones), colors: Uint8Array.from(colors) };
  });
}
