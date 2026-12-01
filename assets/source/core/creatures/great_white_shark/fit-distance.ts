// bun assets/source/core/creatures/great_white_shark/fit-distance.ts
import { writeFileSync } from "node:fs";
import { findAssets } from "../../../../../tools/art/assets.ts";
import { buildAsset } from "../../../../../tools/art/build.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

type Point = [number, number, number];
const asset = (await findAssets()).find(a => a.id === "core:great_white_shark")!;
if (asset.spec.kind !== "creature") throw new Error("The shark must have a creature rig");
const made = buildAsset({ ...asset, spec: { ...asset.spec, distanceLods: undefined } });
if (made.faults.length) throw new Error(made.faults.join("\n"));
const mesh = made.meshes.find(m => m.id === asset.id)!, names = made.rigs[0]!.names!;
const points = (lod: SourceLod): Point[] => Array.from(lod.bones!, (_, i) =>
  [lod.positions[i*3]!, lod.positions[i*3+1]!, lod.positions[i*3+2]!]);
const source = points(mesh.lods[0]!);
const landmarks = [
  { bone:"dorsal", keep:([x,y,z]: Point) => Math.abs(x)<.17 && z>-.05 && z<.59 && y>1.63, axis:1, sign:1, root:1.63 },
  { bone:"caudal_lower", keep:([,y,z]: Point) => z< -2.10 && y<1.18, axis:1, sign:-1, root:1.18 },
  { bone:"skull", keep:([,,z]: Point) => z>1.95, axis:2, sign:1, root:1.95 },
];
const result = mesh.lods.slice(-2).map(lod => {
  const positions = points(lod), bones = Array.from(lod.bones!, j => names[j]!);
  for (const {bone, keep, axis, sign, root} of landmarks) {
    const tip = (p: Point[]) => p.filter(keep).reduce((a,b) => sign*a[axis]! >= sign*b[axis]! ? a : b);
    const original = tip(source), reduced = [...tip(positions)] as Point;
    const span = reduced[axis]! - root;
    for (const [i,p] of positions.entries()) {
      if (!keep(p)) continue;
      const weight = Math.max(0, Math.min(1, (p[axis]! - root) / span)) ** 1.25;
      p[1] += weight * (original[1] - reduced[1]);
      p[2] += weight * (original[2] - reduced[2]);
      // Front corners continue to enclose a nose as the two sides converge.
      if (bone === "skull") p[0] *= 1-.34*weight;
      if (weight > .8) bones[i] = bone;
    }
  }
  return { positions:positions.flat().map(v => +v.toFixed(5)), bones, colors:[...lod.colors], indices:[...lod.indices] };
});
writeFileSync(new URL("./distance.json", import.meta.url), JSON.stringify(result)+"\n");
