import { expect, test } from "bun:test";
import { TURRETS } from "../../content/items/turrets.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { DOCK } from "../../tools/pack/turret-castings.ts";
import { turretMeshes } from "../../tools/pack/turrets.ts";
import type { SourceLod } from "../../tools/pack/write.ts";

const meshes = new Map(turretMeshes().map((mesh) => [mesh.id, mesh]));
const structures = TURRETS.flatMap((d) => (d.type === "structure" && d.mount ? [{ id: d.id, mesh: d.mesh, half: d.half, mount: d.mount }] : []));

/** A signed side excludes points beyond an edge of the triangle in the selected view. */
function crosses(lod: SourceLod, x: number, y: number, axes: readonly [number, number] = [1, 2]): boolean {
  const [h, v] = axes;
  const { positions: p, indices } = lod;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3,
      b = indices[i + 1]! * 3,
      c = indices[i + 2]! * 3;
    const side = (u: number, w: number): number => (p[w + h]! - p[u + h]!) * (y - p[u + v]!) - (p[w + v]! - p[u + v]!) * (x - p[u + h]!);
    const s = side(a, b),
      t = side(b, c),
      u = side(c, a);
    if ((s > 0 && t > 0 && u > 0) || (s < 0 && t < 0 && u < 0)) return true;
  }
  return false;
}

function extent(lod: SourceLod, axis: number, high: boolean, bone?: number): number {
  let value = high ? -Infinity : Infinity;
  for (let i = 0; i < lod.colors.length; i++) {
    if (bone !== undefined && lod.bones?.[i] !== bone) continue;
    const p = lod.positions[i * 3 + axis]!;
    value = high ? Math.max(value, p) : Math.min(value, p);
  }
  return value;
}

test("the painted heads meet their bearings and the shoes meet the ground", () => {
  for (const def of structures) {
    const base = meshes.get(def.mesh)!,
      head = meshes.get(def.mount.head)!;
    for (const [i, foot] of base.lods.entries()) {
      const level = head.lods[i]!;
      expect(extent(foot, 1, false)).toBeCloseTo(-def.half[1], 5);
      expect(extent(foot, 1, true)).toBeCloseTo(def.mount.pivot[1] + extent(level, 1, false, 0), 5);
      expect(new Set(level.bones)).toEqual(new Set([0, 1]));
      expect(Math.max(...foot.colors)).toBeLessThan(REGION_BASE);
    }
    expect(base.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(140);
    expect(head.lods.at(-1)!.indices.length / 3).toBeLessThanOrEqual(140);
  }
});

test("the working face meets the emitter on every tier", () => {
  for (const def of structures) {
    const facet = def.mount,
      y = facet.muzzle[1] - facet.pivot[1],
      z = facet.muzzle[2] - facet.pivot[2];
    for (const lod of meshes.get(facet.head)!.lods) {
      const vertex = lod.bones!.some(
        (b, i) =>
          b === 1 && Math.hypot(lod.positions[i * 3]!, lod.positions[i * 3 + 1]! - y) < 0.19 && Math.abs(lod.positions[i * 3 + 2]! - z) < 0.003,
      );
      expect(vertex).toBe(true);
    }
  }
});

test("the Auto arm and Tek arch keep daylight through their openings", () => {
  for (const [id, y, z] of [
    ["auto", -0.064, 0.15],
    ["tek", 0.174, 0.105],
  ] as const) {
    const head = meshes.get(`core:turret_${id}_head`)!;
    for (const lod of head.lods) expect(crosses(lod, y, z)).toBe(false);
  }
  const foot = meshes.get("core:turret_heavy_base")!,
    head = meshes.get("core:turret_heavy_head")!;
  for (const [k, lod] of head.lods.entries()) expect(extent(lod, 0, true) - extent(foot.lods[k]!, 0, true)).toBeGreaterThan(0.17);
});

test("the Heavy saddle joins the ring and shoulders under the rear carriage", () => {
  for (const state of ["_head", "_head_off"]) {
    const mesh = meshes.get("core:turret_heavy" + state)!;
    for (const lod of mesh.lods) {
      for (const y of [-0.18, -0.13, -0.052, 0.029, 0.074]) expect(crosses(lod, 0.019, y, [0, 1])).toBe(true);
      expect(crosses(lod, -0.042, 0.50)).toBe(false);
    }
  }
});

test("the parked lens closes and the rigid preview follows the parked head", () => {
  for (const def of structures) {
    const head = meshes.get(def.mount.head)!,
      parked = meshes.get(def.mount.parked!)!,
      preview = meshes.get(def.id + "/preview")!;
    const lights = meshes.get(def.mount.light!)!;
    for (const [k, level] of parked.lods.entries()) {
      expect(level.colors.includes(DOCK.lamp) || level.colors.includes(DOCK.cyan)).toBe(false);
      expect(lights.lods[k]!.colors.some((c) => c === DOCK.lamp || c === DOCK.cyan)).toBe(true);
      expect(preview.lods[k]!.bones).toBeUndefined();
      expect(extent(preview.lods[k]!, 1, true)).toBeCloseTo(def.mount.pivot[1] + extent(level, 1, true), 5);
      const ready = head.lods[k]!;
      const sample = ready.bones!.findIndex((b) => b === 1) * 3;
      const up = def.mount.muzzle[1] - def.mount.pivot[1],
        park = def.mount.parkMotion!;
      const y = ready.positions[sample + 1]! - up,
        z = ready.positions[sample + 2]!;
      const targetY = up + y * Math.cos(park.pitch) + z * Math.sin(park.pitch);
      const targetZ = z * Math.cos(park.pitch) - y * Math.sin(park.pitch) - park.retract;
      const hasPose = level.bones!.some(
        (b, i) =>
          b === 1 &&
          Math.hypot(
            level.positions[i * 3]! - ready.positions[sample]!,
            level.positions[i * 3 + 1]! - targetY,
            level.positions[i * 3 + 2]! - targetZ,
          ) < 1e-5,
      );
      expect(hasPose).toBe(true);
    }
  }
});
