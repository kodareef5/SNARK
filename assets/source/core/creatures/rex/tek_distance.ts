// The two smallest saddle meshes keep the split brow, struck plate ridges and muzzle openings.
import { nearestColour } from "../../../../../shared/pack/palette.ts";
import { painted } from "../../../../../tools/pack/bake.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Point = [x: number, y: number, z: number];
type Section = [bone: string, ...corners: Point[]];

export function rexArmorDistance(names: readonly string[], palette: Uint8Array): SourceLod[] {
  const iron = nearestColour(palette, 123, 132, 136);
  const gunmetal = nearestColour(palette, 68, 77, 82);
  const casting = nearestColour(palette, 42, 47, 48);
  const ochre = nearestColour(palette, 157, 103, 50);
  const nickel = nearestColour(palette, 176, 181, 177);
  const aperture = nearestColour(palette, 59, 205, 231);

  return [true, false].map(detailed => {
    const positions: number[] = [], indices: number[] = [], colors: number[] = [], bones: number[] = [];
    function plate(side: number, sections: Section[], faces: number[], rear: number, front: number) {
      const start = bones.length, width = faces.length;
      for (const [bone, ...points] of sections) {
        for (const [x,y,z] of points) {
          positions.push(side*x, y, z);
          bones.push(names.indexOf(bone));
        }
      }
      function triangle(a: number, b: number, c: number, color: number) {
        if (side > 0) indices.push(a, b, c);
        else indices.push(a, c, b);
        colors.push(color);
      }
      for (let row = 0; row < sections.length - 1; row++) {
        const ring = start + row*width;
        for (let i = 0; i < width; i++) {
          const next = (i + 1) % width, a = ring + i, b = ring + width + i;
          const c = ring + width + next, d = ring + next;
          triangle(a, b, c, faces[i]!);
          triangle(a, c, d, faces[i]!);
        }
      }
      const end = start + (sections.length - 1)*width;
      function capCorner(index: number, color: number) {
        if (faces.includes(color)) return index;
        // An independent corner keeps a small aperture or painted end visible under flat shading.
        const copy = bones.length, offset = index * 3;
        positions.push(positions[offset]!, positions[offset+1]!, positions[offset+2]!);
        bones.push(bones[index]!);
        return copy;
      }
      const back = capCorner(start, rear), tip = capCorner(end, front);
      for (let i = 1; i < width - 1; i++) {
        triangle(back, start+i, start+i+1, rear);
        triangle(tip, end+i+1, end+i, front);
      }
    }
    for (const side of [-1, 1]) {
      // Each haunch ridge kicks aft at its crown and leaves room ahead for the pilot's boot.
      const hip: Section[] = [
        ["tail_2", [.10,4.51,-2.18], [.31,4.56,-2.29], [.44,4.05,-1.91]],
        ["tail_1", [.13,4.67,-1.24], [.57,4.70,-1.50], [.71,4.15,-1.05]],
        ["pelvis", [.17,4.92,-.30], [.79,5.27,-1.45], [1.35,3.38,-.24]],
        ["pelvis", [.30,4.90,.39], [.85,4.82,.43], [1.37,3.62,.66]],
      ];
      plate(side, detailed ? hip : [hip[0]!, hip[2]!, hip[3]!], [iron, gunmetal, casting], gunmetal, casting);

      const shoulder: Section[] = [
        ["chest", [.34,5.08,1.61], [.70,5.65,1.36], [1.33,3.44,1.39]],
        ["chest", [.18,5.13,2.13], [.83,5.17,2.09], [1.26,3.54,2.16]],
        ["neck_1", [.12,5.09,2.71], [.59,5.00,2.58], [.81,3.70,2.83]],
        ["neck_2", [.11,5.48,3.31], [.46,5.23,3.14], [.60,4.18,3.41]],
      ];
      plate(side, detailed ? shoulder : [shoulder[0]!, shoulder[2]!, shoulder[3]!],
        [iron, gunmetal, casting], casting, gunmetal);

      const brow: Section[] = [
        ["skull", [.14,5.76,3.45], [.44,6.05,3.52], [.69,5.46,3.63]],
        ["skull", [.11,5.90,3.96], [.54,5.93,3.98], [.69,5.57,4.13]],
        ["skull", [.07,5.75,4.37], [.40,5.75,4.34], [.46,5.58,4.51]],
        ["skull", [.055,5.21,5.64], [.17,5.26,5.57], [.18,5.18,5.64]],
      ];
      plate(side, detailed ? brow : [brow[0]!, brow[2]!, brow[3]!], [iron, gunmetal, casting], nickel, iron);

      function receiver(z: number, halfWidth: number, top: number, bottom: number): Section {
        return ["chest", [1.23-halfWidth,top,z], [1.23+halfWidth,top,z],
          [1.23+halfWidth,bottom,z], [1.23-halfWidth,bottom,z]];
      }
      const cannon = [receiver(1.37,.210,4.84,4.37), receiver(2.18,.270,4.89,4.34),
        receiver(3.53,.220,4.77,4.42), receiver(3.62,.078,4.635,4.505)];
      plate(side, detailed ? cannon : [cannon[0]!, cannon[3]!], [iron, gunmetal, casting, gunmetal], gunmetal, aperture);

      if (detailed) {
        plate(side, [
          ["skull", [.41,5.46,3.47], [.76,5.48,3.33], [.74,4.52,3.52]],
          ["skull", [.54,5.16,3.87], [.78,5.13,3.88], [.72,4.93,4.02]],
        ], [gunmetal, iron, casting], ochre, casting);
        plate(side, [
          ["neck_1", [.12,5.11,2.98], [.45,5.19,2.85], [.60,4.63,3.02]],
          ["neck_2", [.11,5.35,3.16], [.45,5.12,3.09], [.61,4.63,3.20]],
        ], [iron, gunmetal, casting], ochre, casting);
      }
    }
    if (detailed) {
      plate(1, [
        ["spine", [-.32,5.20,.41], [.32,5.20,.41], [.36,4.98,.52], [-.36,4.98,.52]],
        ["spine", [-.20,5.02,1.42], [.20,5.02,1.42], [.19,4.91,1.45], [-.19,4.91,1.45]],
      ], [casting, gunmetal, casting, gunmetal], gunmetal, casting);
    }
    return painted({ positions: Float32Array.from(positions), indices: Uint32Array.from(indices),
      bones: Uint8Array.from(bones), colors: new Uint8Array(bones.length) }, Uint8Array.from(colors));
  });
}
