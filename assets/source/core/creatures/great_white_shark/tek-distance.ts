// Flat armor keeps the articulated tail cuff, ventral hull, rider pad and both projectors.
import { nearestColour } from "../../../../../shared/pack/palette.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Section = [z: number, x: number, y: number, width: number, up: number, down: number, bone: string];

export function armorDistance(names: readonly string[], palette: Uint8Array): SourceLod[] {
  const silver = nearestColour(palette, 164, 178, 182);
  const clad = nearestColour(palette, 115, 132, 140);
  const dark = nearestColour(palette, 52, 66, 77);
  const blue = nearestColour(palette, 55, 83, 105);
  const optic = nearestColour(palette, 63, 208, 235);
  return [true, false].map(detailed => {
    const positions: number[] = [], indices: number[] = [], colors: number[] = [], bones: number[] = [];
    function hull(rows: Section[], sides: number, paint: (ring: number, angle: number) => number) {
      const start = bones.length;
      for (const [j, [z, x, y, width, up, down, bone]] of rows.entries()) {
        for (let i = 0; i < sides; i++) {
          const a = 2*Math.PI*i/sides, dy = Math.cos(a);
          positions.push(x+width*Math.sin(a), y+dy*(dy>=0?up:down), z);
          colors.push(paint(j, a));
          bones.push(names.indexOf(bone));
        }
      }
      for (let j = 0; j < rows.length-1; j++) {
        const row = start+j*sides;
        for (let i = 0; i < sides; i++) {
          const k = (i+1)%sides;
          indices.push(row+i, row+sides+i, row+sides+k, row+i, row+sides+k, row+k);
        }
      }
      const end = start+(rows.length-1)*sides;
      for (let i = 1; i < sides-1; i++) indices.push(start,start+i,start+i+1,end,end+i+1,end+i);
    }
    const suit: Section[] = [
      [-1.985,0,1.19,.060,.094,.092,"tail_3"],[-1.68,0,1.19,.096,.137,.096,"tail_2"],
      [-1.35,0,1.19,.17,.217,.167,"tail_1"],[-.96,0,1.19,.25,.290,.244,"tail_1"],
      [-.57,0,1.19,.344,.365,.360,"tail_1"],[-.19,0,1.19,.420,.457,.452,"body"],
      [.19,0,1.19,.459,.480,.518,"body"],[.61,0,1.19,.485,.492,.548,"body"],
      [.93,0,1.19,.482,.479,.546,"chest"],[1.23,0,1.19,.460,.434,.514,"chest"],
      [1.53,0,1.18,.413,.352,.479,"chest"],
    ];
    hull(detailed ? suit : suit.filter((_, i) => i!==1 && i!==3 && i!==6 && i!==9), detailed?10:8,
      (j,a) => {
        const up = Math.cos(a);
        if (up<-.55) return j%2===0 ? dark : clad;
        if (up>.55) return j%3===1 ? silver : clad;
        return j===2 ? blue : j%3===0 ? dark : silver;
      });
    hull([[1.51,0,1.51,.28,.087,.112,"chest"],[1.98,0,1.40,.246,.101,.073,"skull"],
      [2.392,0,1.324,.040,.039,.027,"skull"]], detailed?8:4, (_,a) => Math.cos(a)>.75?blue:silver);
    hull([[.68,0,1.69,.20,.15,.065,"chest"],[.995,0,1.68,.295,.072,.05,"chest"],
      [1.58,0,1.69,.208,.128,.086,"chest"]],detailed?8:4, () => dark);
    if (detailed) {
      hull([[1.52,0,.802,.307,.061,.069,"chest"],[1.84,0,.83,.219,.065,.096,"jaw"],
        [2.139,0,.929,.048,.039,.065,"jaw"]],6,() => clad);
    }
    for (const side of [-1,1]) {
      const pod: Section[] = [[1.05,.514*side,1.278,.052,.051,.057,"chest"],
        [1.29,.514*side,1.270,.128,.115,.115,"chest"],[1.59,.514*side,1.250,.101,.097,.099,"chest"],
        [1.88,.514*side,1.245,.084,.084,.084,"chest"]];
      hull(detailed?pod:pod.slice(1).filter((_,i)=>i!==1),detailed?8:4,
        (j,a) => j===(detailed?3:1) ? optic : Math.cos(a)>.6 ? silver : blue);
    }
    return {positions:Float32Array.from(positions), indices:Uint32Array.from(indices),
      colors:Uint8Array.from(colors), bones:Uint8Array.from(bones)};
  });
}
