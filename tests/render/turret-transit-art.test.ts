import { expect, test } from "bun:test";
import { join } from "node:path";
import { TURRET_PARK } from "../../content/items/turrets.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { TRANSIT } from "../../tools/pack/turret-transit-finish.ts";
import { transitMaterial, transitTurretMeshes } from "../../tools/pack/turret-transit.ts";
import type { SourceLod, SourceMesh } from "../../tools/pack/write.ts";

const meshes = new Map(transitTurretMeshes().map((m) => [m.id, m]));
const mounts = [
  ["auto", 0.45, 0.1, 0.55],
  ["heavy", 0.6, 0.15, 0.8],
  ["tek", 0.55, 0.1, 0.6],
] as const;
const part = (kind: string, suffix: string): SourceMesh => meshes.get(`core:turret_transit_${kind}${suffix}`)!;
type Sample = readonly [x: number, y: number, z: number];
function points(lod: SourceLod, bone?: number): Sample[] {
  const p = lod.positions;
  return Array.from(lod.colors, (_, k) => k)
    .filter((k) => bone === undefined || lod.bones?.[k] === bone)
    .map((k) => [p[3 * k]!, p[3 * k + 1]!, p[3 * k + 2]!] as const);
}

test("transit plinths meet the ground and carry their articulated heads", () => {
  for (const [kind, height, up, ahead] of mounts) {
    for (const [i, foot] of part(kind, "_base").lods.entries()) {
      const head = part(kind, "_head").lods[i]!;
      expect(Math.min(...points(foot).map((p) => p[1]))).toBeCloseTo(-height, 5);
      const bearing = Math.min(...points(head, 0).map((p) => p[1]));
      expect(Math.max(...points(foot).map((p) => p[1]))).toBeCloseTo(bearing + height, 5);
      const front = points(head, 1).filter(([, y, z]) => Math.abs(z - ahead) < 0.002 && Math.abs(y - up) < 0.12);
      expect(Math.min(...front.map(([x]) => x))).toBeLessThan(0);
      expect(Math.max(...front.map(([x]) => x))).toBeGreaterThan(0);
      expect(new Set(head.bones)).toEqual(new Set([0, 1]));
      if (i === 2) {
        expect(head.indices.length / 3).toBeLessThanOrEqual(140);
        expect(foot.indices.length / 3).toBeLessThanOrEqual(140);
      }
    }
  }
});

test("all views retain the narrow Auto pillar, broad Heavy and open Tek horns", () => {
  for (const i of [0, 1, 2]) {
    const auto = points(part("auto", "_head").lods[i]!),
      heavy = points(part("heavy", "_head").lods[i]!),
      tek = points(part("tek", "_head").lods[i]!, 0);
    const autoPost = auto.filter(([, y]) => y < -0.6);
    expect(Math.max(...autoPost.map(([x]) => Math.abs(x)))).toBeLessThan(0.21);
    expect(Math.max(...auto.map(([x]) => x))).toBeGreaterThan(0.34);
    expect(Math.max(...heavy.map(([x]) => x))).toBeGreaterThan(1.18);
    const tips = tek.filter(([, y]) => y > 0.72);
    expect(Math.min(...tips.map(([x]) => x))).toBeLessThan(-0.24);
    expect(Math.max(...tips.map(([x]) => x))).toBeGreaterThan(0.24);
    expect(tips.every(([x]) => Math.abs(x) < 0.28)).toBe(true);
    expect(tek.some(([x, y]) => Math.abs(x) > 0.72 && y < 0)).toBe(true);
  }
});

test("transit heads park on their pitch bone and use separate powered lamps", () => {
  for (const [kind, , up] of mounts) {
    const { pitch, retract } = TURRET_PARK[kind];
    for (const [i, ready] of part(kind, "_head").lods.entries()) {
      const sleeping = part(kind, "_head_off").lods[i]!;
      const back = points(ready, 1).reduce((a, b) => (b[2] < a[2] ? b : a));
      const [x, height, depth] = back,
        y = height - up;
      const endY = up + y * Math.cos(pitch) + depth * Math.sin(pitch),
        endZ = depth * Math.cos(pitch) - y * Math.sin(pitch) - retract;
      expect(points(sleeping, 1).some((p) => Math.hypot(p[0] - x, p[1] - endY, p[2] - endZ) < 0.003)).toBe(true);
      const lights = part(kind, "_light").lods[i]!;
      expect(new Set(lights.bones)).toEqual(new Set([1]));
      expect(lights.colors.some((c) => (kind === "tek" ? c === TRANSIT.blue : c === TRANSIT.amber))).toBe(true);
      expect(sleeping.colors.includes(TRANSIT.amberGlass) || sleeping.colors.includes(TRANSIT.blue)).toBe(false);
      const preview = part(kind, "/preview").lods[i]!,
        foot = part(kind, "_base").lods[i]!;
      expect(preview.bones).toBeUndefined();
      expect(preview.indices.length).toBe(foot.indices.length + sleeping.indices.length);
    }
  }
});

test("transit enamel and champagne trim differ in colour and metal response", () => {
  const mat = transitMaterial(),
    base = readPicture(join(mat.dir, mat.spec.base!)),
    mro = readPicture(join(mat.dir, mat.spec.packed as string));
  const normal = readPicture(join(mat.dir, mat.spec.normal!));
  expect([base.width, base.height]).toEqual([512, 512]);
  expect(normal.width).toBe(base.width);
  const red = base.data.slice(0, 3),
    gold = base.data.slice((128 * 512 + 384) * 4, (128 * 512 + 384) * 4 + 3);
  expect(red[0]!).toBeGreaterThan(red[2]! * 2);
  expect(gold[0]!).toBeGreaterThan(gold[1]!);
  expect(mro.data[2]!).toBeLessThan(80);
  expect(mro.data[(128 * 512 + 384) * 4 + 2]!).toBeGreaterThan(160);
  for (const [kind] of mounts)
    for (const suffix of ["_base", "_head", "_head_off"]) {
      const mesh = part(kind, suffix);
      expect(mesh.materials?.[0]?.id).toBe(mat.id);
      expect(mesh.lods[0]!.uvs?.length).toBe(mesh.lods[0]!.colors.length * 2);
      expect(mesh.lods[1]!.uvs).toBeUndefined();
    }
});
