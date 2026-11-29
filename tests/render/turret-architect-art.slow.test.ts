import { expect, test } from "bun:test";
import { architectTurretMeshes } from "../../tools/pack/turret-architect.ts";
import { surfaceError } from "../../tools/pack/error.ts";
import type { SourceLod } from "../../tools/pack/write.ts";

function limits(lod: SourceLod, bone?: number): [number, number] {
  let min = Infinity,
    max = -Infinity;
  for (let i = 0; i < lod.colors.length; i++) {
    if (bone !== undefined && lod.bones![i] !== bone) continue;
    min = Math.min(min, lod.positions[3 * i + 1]!);
    max = Math.max(max, lod.positions[3 * i + 1]!);
  }
  return [min, max];
}

test("the three plinths meet both articulated poses at every detail level", () => {
  const meshes = new Map(architectTurretMeshes().map((mesh) => [mesh.id, mesh]));
  for (const [kind, pivot] of [
    ["auto", 0.45],
    ["heavy", 0.6],
    ["tek", 0.55],
  ] as const) {
    const id = "core:turret_architect_" + kind;
    const foot = meshes.get(id + "_base")!;
    expect(surfaceError(foot.lods[0]!, foot.lods[1]!)).toBeGreaterThan(0.003);
    for (const suffix of ["_head", "_head_off"]) {
      const head = meshes.get(id + suffix)!;
      expect(head.lods[2]!.indices.length / 3).toBeLessThanOrEqual(140);
      for (const [i, level] of head.lods.entries()) {
        const [low, high] = limits(foot.lods[i]!);
        expect(low).toBeCloseTo(-pivot, 5);
        expect(high).toBeCloseTo(pivot + limits(level, 0)[0], 5);
        expect(new Set(level.bones)).toEqual(new Set([0, 1]));
        expect(level.positions.every(Number.isFinite)).toBe(true);
      }
    }
    const parked = meshes.get(id + "_head_off")!;
    const preview = meshes.get(id + "/preview")!;
    expect(limits(preview.lods[0]!)[1]).toBeCloseTo(pivot + limits(parked.lods[0]!)[1], 5);
  }
});
