import { ball } from "./fire.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

// The sill sinks into the chest casting, from the low front lip to the higher rear armor.
function canopy(): SourceLod {
  type Point = [number, number, number];
  const sill: Point[] = [
    [.295, 2.677, .925], [.504, 2.748, .775], [.636, 2.759, .539],
    [.605, 2.945, .124], [.564, 3.032, -.22], [.300, 3.112, -.586],
  ];
  const mirror = (half: Point[]) => [...half, ...half.slice().reverse().map(([x,y,z]) => [-x,y,z])];
  const rows = [
    mirror(sill.map(([x,y,z]) => [x, y-.04, z])),
    mirror(sill.map(([x,y,z]) => [x, y+.077, z])),
    mirror([[.272,3.389,.705], [.436,3.427,.557], [.502,3.478,.372],
      [.515,3.552,.09], [.481,3.549,-.203], [.288,3.514,-.461]]),
    mirror([[.189,3.932,.314], [.271,3.932,.238], [.319,3.932,.146],
      [.327,3.932,-.021], [.294,3.932,-.194], [.184,3.932,-.289]]),
  ];
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const count = rows[0]!.length;
  // The low bits mark corners. Bit three marks the blue strip along the hull.
  for (let i = 1; i < rows.length; i++) for (let j = 0; j < count; j++) {
    const a = rows[i-1]!, b = rows[i]!, k = (j+1)%count, base = colors.length;
    positions.push(...a[j]!, ...a[k]!, ...b[j]!, ...b[k]!);
    if (i === 1) colors.push(8, 9, 10, 11);
    else colors.push(0, 1, 2, 3);
    indices.push(base, base+1, base+2, base+2, base+1, base+3);
  }
  const base = colors.length;
  for (const point of rows.at(-1)!) { positions.push(...point); colors.push(4); }
  for (let i = 1; i < count-1; i++) indices.push(base, base+i, base+i+1);
  return { positions: Float32Array.from(positions), colors: Uint8Array.from(colors), indices: Uint32Array.from(indices), error: 0 };
}

export function fieldMeshes(): SourceMesh[] {
  return [
    { id: "core:field_shell", lods: [ball(4, 0), ball(3, 0.0032), ball(2, 0.0128)] },
    { id: "core:tek_canopy", lods: [canopy()] },
  ];
}
