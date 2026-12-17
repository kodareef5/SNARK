import type { Rig } from "../../shared/anim/rigs.ts";
import type { SourceLod } from "../pack/write.ts";

export function bounds(points: ArrayLike<number>, vertices: number[], axis: number) {
  let low = Infinity, high = -Infinity;
  for (const vertex of vertices) {
    const value = points[vertex * 3 + axis]!;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (!Number.isFinite(low)) throw new Error("Empty skin patch");
  return { low, high, width: high - low };
}

function coatVertices(lod: SourceLod, vertices: number[]) {
  const weld = new Map<string, number>();
  const parent = vertices.map(i => {
    const key = lod.positions.subarray(3 * i, 3 * i + 3).join(",");
    const match = weld.get(key) ?? i;
    weld.set(key, match);
    return match;
  });
  function root(i: number) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  }
  for (let i = 0; i < lod.indices.length; i += 3) {
    const a = root(lod.indices[i]!);
    parent[root(lod.indices[i + 1]!)] = a;
    parent[root(lod.indices[i + 2]!)] = a;
  }
  const sole = vertices.reduce((a, b) => lod.positions[3 * a + 1]! < lod.positions[3 * b + 1]! ? a : b);
  return vertices.filter(i => root(i) === root(sole));
}

export function coatPatches(lod: SourceLod, rig: Rig) {
  const vertices = Array.from({ length: lod.positions.length / 3 }, (_, i) => i);
  const coat = coatVertices(lod, vertices);
  const joint = (name: string, axis: number) => rig.rest[3 * rig.names.indexOf("b_" + name) + axis]!;
  const hip = joint("Thigh_l", 2), shoulder = joint("UpperArm_l", 2);
  const span = shoulder - hip;
  function patch(back: number, front: number, maxSide: number, minHeight: number) {
    return coat.filter(i => {
      const [x, y, z] = lod.positions.subarray(i * 3, i * 3 + 3);
      const station = (z! - hip) / span;
      return station >= back && station <= front && Math.abs(x!) <= maxSide && y! >= minHeight;
    });
  }
  const ribs = patch(.23, .78, Infinity, .19);
  return { vertices, joint, patch, ribs };
}
