// Each dockyard finish occupies one cell in the family's paint, normal and metal maps.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PackMaterial } from "../../shared/pack/pack.ts";
import type { Material } from "../art/materials.ts";
import { asPicture, encodePng } from "./image.ts";
import { DOCK } from "./turret-castings.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

const SIDE = 512;
const CELL = SIDE / 4;
const ID = "core:turret_dockyard/finish";
// RGB, roughness and metalness refer to the clean surface under its wear.
const FINISHES = [
  [DOCK.shell, 49, 68, 74, 110, 22], [DOCK.blue, 68, 86, 93, 120, 23],
  [DOCK.shadow, 34, 42, 46, 144, 18], [DOCK.joint, 47, 50, 49, 121, 155],
  [DOCK.rubber, 29, 31, 33, 213, 0], [DOCK.steel, 122, 132, 134, 96, 203],
  [DOCK.edge, 169, 168, 154, 81, 189], [DOCK.copper, 149, 100, 67, 113, 161],
  [DOCK.rust, 120, 74, 52, 193, 42], [DOCK.orange, 207, 98, 40, 110, 16],
  [DOCK.vermilion, 234, 125, 51, 102, 20], [DOCK.ivory, 204, 196, 171, 140, 12],
  [DOCK.glass, 22, 62, 69, 44, 20], [DOCK.jade, 47, 137, 134, 56, 26],
  [DOCK.cyan, 110, 222, 214, 54, 25], [DOCK.lamp, 249, 209, 144, 64, 19],
] as const;
const cellOf = new Map<number, number>(FINISHES.map((f, i) => [f[0], i]));
export const turretTextures = (["base", "normal", "mro"] as const).map(role => ({ id: `${ID}/${role}`, role, top: SIDE }));
const material: PackMaterial = { id: ID, base: 0, normal: 1, mro: 2, mask: -1, mask2: -1, tint: [1, 1, 1], grey: 1, emissive: 0, flags: 0, cutoff: 0, span: 5 };

/** The projection stays in model space across adjacent triangles, including both halves of a panel. */
function surface(lod: SourceLod): SourceLod {
  const p = lod.positions, positions: number[] = [], normals: number[] = [], uvs: number[] = [], colors: number[] = [], bones: number[] = [], indices: number[] = [];
  const vertices = new Map<string, number>();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const axis = i % 3;
    min[axis] = Math.min(min[axis]!, p[i]!);
    max[axis] = Math.max(max[axis]!, p[i]!);
  }
  const span = Math.max(...max.map((hi, axis) => hi - min[axis]!));
  const middle = min.map((lo, axis) => (lo + max[axis]!) / 2);
  for (let i = 0; i < lod.indices.length; i += 3) {
    const a = lod.indices[i]! * 3, b = lod.indices[i + 1]! * 3, c = lod.indices[i + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b+1]! - p[a+1]!, uz = p[b+2]! - p[a+2]!;
    const vx = p[c]! - p[a]!, vy = p[c+1]! - p[a+1]!, vz = p[c+2]! - p[a+2]!;
    const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx, length = Math.hypot(nx, ny, nz) || 1;
    const face = [nx / length, ny / length, nz / length];
    const abs = face.map(Math.abs), normalAxis = abs.indexOf(Math.max(...abs));
    const uAxis = normalAxis === 0 ? 2 : 0, vAxis = normalAxis === 1 ? 2 : 1;
    const key = face.map(v => Math.round(v * 10000)).join("/");
    for (let j = i; j < i + 3; j++) {
      const source = lod.indices[j]!, at = source * 3, vertex = `${source}/${key}`;
      let v = vertices.get(vertex);
      if (v === undefined) {
        v = colors.length;
        vertices.set(vertex, v);
        positions.push(p[at]!, p[at+1]!, p[at+2]!);
        normals.push(...face);
        const color = lod.colors[source]!, cell = cellOf.get(color);
        if (cell === undefined) throw new Error(`turret finish missing palette colour ${color}`);
        colors.push(color);
        bones.push(lod.bones?.[source] ?? 0);
        uvs.push(((cell % 4) + .5 + .84 * (p[at + uAxis]! - middle[uAxis]!) / span) / 4,
          (Math.floor(cell / 4) + .5 + .84 * (p[at + vAxis]! - middle[vAxis]!) / span) / 4);
      }
      indices.push(v);
    }
  }
  return { ...lod, positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices), colors: Uint8Array.from(colors), bones: Uint8Array.from(bones) };
}

export function finishTurret(mesh: SourceMesh): SourceMesh {
  return { ...mesh, flat: 1, lods: [surface(mesh.lods[0]!), ...mesh.lods.slice(1)], materials: [material], textures: turretTextures };
}

function noise(x: number, y: number, seed: number): number {
  let bits = Math.imul(x + seed * 31, 0x1f1f1f1f) ^ Math.imul(y + 17, 0x27d4eb2d);
  bits = Math.imul(bits ^ (bits >>> 15), 0x85ebca6b);
  return ((bits ^ (bits >>> 13)) >>> 0) / 4294967296;
}

function mottling(x: number, y: number, scale: number, seed: number): number {
  const u = x / scale, v = y / scale, ix = Math.floor(u), iy = Math.floor(v), fx = u - ix, fy = v - iy;
  const a = noise(ix, iy, seed) * (1 - fx) + noise(ix+1, iy, seed) * fx;
  const b = noise(ix, iy+1, seed) * (1 - fx) + noise(ix+1, iy+1, seed) * fx;
  return a * (1 - fy) + b * fy;
}

function pictures(): Uint8Array[] {
  const maps = Array.from({ length: 3 }, () => new Uint8ClampedArray(SIDE * SIDE * 4));
  for (let tile = 0; tile < FINISHES.length; tile++) {
    const [, r, g, b, rough, metal] = FINISHES[tile]!;
    const glass = tile >= 12, paint = !glass && metal < 50 && tile !== 4;
    for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
      const at = ((Math.floor(tile / 4) * CELL + y) * SIDE + (tile % 4) * CELL + x) * 4;
      const grain = noise(x, y, tile), stain = mottling(x, y, 19, tile);
      const pits = mottling(x, y, 3, tile + 6);
      const chip = paint && pits * .58 + stain * .30 + grain * .12 > .79;
      const brush = noise(Math.floor(x / 14), y, tile + 61);
      const scuff = chip ? .82 : 0;
      const relief = glass ? .08 : chip ? 1.7 : .65;
      const change = ((grain - .5) * 13 + (stain - .5) * 27 + (brush - .5) * 9) * (glass ? .22 : 1);
      maps[0]!.set([r + (124 - r) * scuff + change, g + (117 - g) * scuff + change, b + (102 - b) * scuff + change, 255], at);
      maps[1]!.set([128 + relief * (noise(x+1, y, tile) - grain) * 17, 128 + relief * (noise(x, y+1, tile) - grain) * 17, 255, 255], at);
      maps[2]!.set([246 + grain * 9, (chip ? 145 : rough) + change * .8, chip ? 165 : metal, 255], at);
    }
  }
  return maps.map(data => encodePng(asPicture(new Uint8Array(data.buffer))));
}

/** The optional release uses the same mesh names and shared atlas as the source-built family. */
export function installedTurrets(source: string): string | undefined {
  const dir = join(source, "core", "structures", "turrets");
  return existsSync(join(dir, "turrets.snpk")) ? dir : undefined;
}

const maps = { base: "paint.png", normal: "normal.png", packed: "finish.png" };
let baked: Material | undefined;
export function turretMaterial(archive?: string): Material {
  if (archive) return { id: ID, name: "finish", dir: join(archive, "textures"), spec: maps };
  if (baked) return baked;
  const hash = createHash("sha256").update(readFileSync(import.meta.filename)).update(JSON.stringify(FINISHES)).digest("hex").slice(0, 16);
  const dir = resolve(import.meta.dir, "../../var/turret-art", hash);
  const files = [maps.base, maps.normal, maps.packed];
  if (!files.every(file => existsSync(join(dir, file)))) {
    mkdirSync(dir, { recursive: true });
    const made = pictures();
    files.forEach((file, index) => {
      const final = join(dir, file), writing = `${final}.${process.pid}.tmp`;
      writeFileSync(writing, made[index]!);
      renameSync(writing, final);
    });
  }
  return baked = { id: ID, name: "finish", dir, spec: maps };
}
