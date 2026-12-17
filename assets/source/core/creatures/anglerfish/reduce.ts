// The game reducer preserves the fine UV wedges as it collapses each edge.
import { join } from "node:path";
import { simplify, simplifySurface } from "../../../../../tools/pack/simplify.ts";
import { flatOf } from "../../../../../tools/pack/bake.ts";
import type { SourceLod } from "../../../../../tools/pack/write.ts";

const work = Bun.argv[2]!;
const source = await Bun.file(join(work, "reducer-input.json")).json();
const fine: SourceLod = {
  positions: Float32Array.from(source.pos), indices: Uint32Array.from(source.tri),
  colors: new Uint8Array(source.pos.length / 3), bones: Uint8Array.from(source.part),
  uvs: Float32Array.from(source.uv), normals: Float32Array.from(source.normal),
  tangents: Float32Array.from(source.tangent), zones: Uint8Array.from(source.zones),
};
const surfaceKey = (lod: SourceLod, v: number) =>
  [lod.positions.subarray(v*3, v*3+3), lod.uvs!.subarray(v*2, v*2+2),
   lod.normals!.subarray(v*3, v*3+3), lod.tangents!.subarray(v*4, v*4+4)].join("/");
const key = (lod: SourceLod, v: number) => lod.positions.subarray(v*3, v*3+3).join();
const points = new Map<string, number>(), corners = new Map<string, number>();
for (let i = 0; i < fine.colors.length; i++) {
  points.set(key(fine, i), i);
  corners.set(surfaceKey(fine, i), i);
}
const plan = { weights: [1, 1, 5, 2, 1.4] };
const surface = simplifySurface(fine, source.budgets.slice(0, 3), [2, 4], plan).map(r => r.lod);
const result = surface.map(lod => ({
  first: Array.from(lod.colors, (_, i) => corners.get(surfaceKey(lod, i))!), tri: Array.from(lod.indices),
}));
const last = surface[2]!;
const atlas = new Uint8Array(await Bun.file(join(work, "flat-palette-index.bin")).arrayBuffer());
const ink = Uint8Array.from(last.zones!, (_, i) => {
  const uv = [0, 0];
  for (const v of last.indices.subarray(i*3, i*3+3)) {
    uv[0]! += last.uvs![v*2]! / 3;
    uv[1]! += last.uvs![v*2+1]! / 3;
  }
  const x = Math.min(1023, Math.max(0, Math.floor(uv[0]! * 1024)));
  const y = Math.min(1023, Math.max(0, Math.floor(uv[1]! * 1024)));
  return atlas[y * 1024 + x]!;
});
function flatLevels(ink: Uint8Array) {
  return simplify(flatOf(last, ink), source.budgets.slice(3), [2], true, plan).map(({ lod }) => ({
    first: Array.from(lod.colors, (_, i) => points.get(key(lod, i))!), tri: Array.from(lod.indices),
    ink: Array.from(lod.indices.filter((_, i) => i % 3 === 2), v => lod.colors[v]!),
  }));
}
await Bun.write(join(work, "reduced.json"), JSON.stringify([...result, ...flatLevels(ink)]));
