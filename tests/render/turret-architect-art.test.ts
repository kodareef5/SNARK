import { expect, test } from "bun:test";
import { join } from "node:path";
import { readPicture } from "../../tools/pack/image.ts";
import { architectTurretMeshes } from "../../tools/pack/turret-architect.ts";
import { architectMaterial, STONE as C } from "../../tools/pack/turret-architect-finish.ts";
import type { SourceLod } from "../../tools/pack/write.ts";

const meshes = new Map(architectTurretMeshes().map((mesh) => [mesh.id, mesh]));
const surface = (id: string): SourceLod => meshes.get("core:turret_architect_" + id)!.lods[0]!;

function faceAt(lod: SourceLod, x: number, y: number, horizontal: 0 | 2): boolean {
  const p = lod.positions;
  for (let k = 0; k < lod.indices.length; k += 3) {
    const corners = [lod.indices[k]! * 3, lod.indices[k + 1]! * 3, lod.indices[k + 2]! * 3];
    const side = corners.map((a, i) => {
      const b = corners[(i + 1) % 3]!;
      return (p[b + horizontal]! - p[a + horizontal]!) * (y - p[a + 1]!) - (p[b + 1]! - p[a + 1]!) * (x - p[a + horizontal]!);
    });
    if (Math.min(...side) > 1e-8 || Math.max(...side) < -1e-8) return true;
  }
  return false;
}

test("daylight passes under the Auto's cantilever and through the pointed arch", () => {
  const auto = surface("auto_head");
  expect(faceAt(auto, 0.205, -0.113, 2)).toBe(false);
  expect(faceAt(auto, 0.22, 0.107, 2)).toBe(true);
  const tek = surface("tek_head");
  expect(faceAt(tek, -0.07, -0.35, 0)).toBe(false);
  expect(faceAt(tek, -0.441, -0.35, 0)).toBe(true);
  expect(faceAt(tek, 0.369, -0.35, 0)).toBe(true);
});

test("the gatehouse frames two smoke-glass panes under a green stepped crown", () => {
  const head = surface("heavy_head");
  const panes = new Set<number>();
  let crownWidth = 0;
  for (const [i, color] of head.colors.entries()) {
    const x = head.positions[i * 3]!,
      y = head.positions[i * 3 + 1]!,
      z = head.positions[i * 3 + 2]!;
    if (color === C.smoke && z > 0.62 && Math.abs(x) > 0.24) panes.add(Math.sign(x));
    if (color === C.patina && y > 0.26 && z > 0.47) crownWidth = Math.max(crownWidth, Math.abs(x));
  }
  expect(panes).toEqual(new Set([-1, 1]));
  expect(crownWidth).toBeGreaterThan(0.65);
});

test("the shut iris exposes bronze leaves where powered glass catches light", () => {
  const ready = surface("tek_head");
  const closed = surface("tek_head_off");
  const glass = (lod: SourceLod) => lod.colors.filter((c, i) => c === C.opal && lod.bones![i] === 1).length;
  expect(glass(ready)).toBeGreaterThan(24);
  expect(glass(closed)).toBe(0);
  expect(surface("tek_light").bones!.every((b) => b === 1)).toBe(true);
});

test("the stone atlas separates porous limestone and polished optical finishes", () => {
  const m = architectMaterial();
  if (typeof m.spec.packed !== "string") throw new Error("expected the baked finish atlas");
  const map = readPicture(join(m.dir, m.spec.packed));
  const channel = (cell: number, c: number): number => {
    const side = map.width / 4;
    const x = ((cell % 4) + 0.5) * side,
      y = ((cell >> 2) + 0.5) * side;
    return map.data[(y * map.width + x) * 4 + c]!;
  };
  expect(channel(0, 1)).toBeGreaterThan(channel(10, 1) + 75);
  expect(channel(6, 2)).toBeGreaterThan(channel(0, 2) + 120);
});
