// The civic castings share limestone, oxidised copper, smoked glass and a narrow luminous inlay.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defaultPalette, REGION_BASE } from "../../shared/pack/palette.ts";
import type { PackMaterial } from "../../shared/pack/pack.ts";
import type { Material } from "../art/materials.ts";
import { asPicture, encodePng } from "./image.ts";
import { turretSurface } from "./turret-finish.ts";
import type { SourceMesh } from "./write.ts";

const surfaces = {
  ivory: [217, 208, 188, 162, 6],
  chalk: [232, 223, 204, 151, 4],
  ashlar: [193, 180, 156, 184, 5],
  scar: [152, 142, 122, 197, 6],
  patina: [70, 100, 90, 150, 74],
  teal: [91, 125, 112, 130, 85],
  bronze: [95, 79, 59, 112, 182],
  gilt: [168, 146, 109, 94, 181],
  basalt: [68, 65, 58, 161, 34],
  reveal: [39, 41, 39, 162, 40],
  smoke: [34, 40, 43, 52, 35],
  iris: [65, 71, 70, 54, 92],
  lagoon: [63, 116, 118, 55, 55],
  opal: [151, 201, 190, 57, 42],
  ice: [168, 232, 221, 65, 15],
  amber: [255, 220, 155, 64, 18],
} as const;
type Finish = keyof typeof surfaces;
const names = Object.keys(surfaces) as Finish[];
const palette = defaultPalette();
const cells = new Map<number, number>();
export const STONE = {} as Record<Finish, number>;
for (const [tile, name] of names.entries()) {
  const [r, g, b] = surfaces[name];
  let error = Infinity,
    nearest = 1;
  for (let i = 1; i < REGION_BASE; i++) {
    if (cells.has(i)) continue;
    const d = (palette[i * 4]! - r) ** 2 + (palette[i * 4 + 1]! - g) ** 2 + (palette[i * 4 + 2]! - b) ** 2;
    if (d < error) {
      error = d;
      nearest = i;
    }
  }
  STONE[name] = nearest;
  cells.set(nearest, tile);
}
const SIDE = 1024,
  CELL = SIDE / 4;
const ID = "core:turret_architect/finish";
export const architectTextures = (["base", "normal", "mro"] as const).map((role) => ({ id: ID + "/" + role, role, top: SIDE }));
const material: PackMaterial = {
  id: ID,
  base: 0,
  normal: 1,
  mro: 2,
  mask: -1,
  mask2: -1,
  tint: [1, 1, 1],
  grey: 1,
  emissive: 0,
  flags: 0,
  cutoff: 0,
  span: 5,
};

export function architectFinish(mesh: SourceMesh): SourceMesh {
  const fine = turretSurface(mesh.lods[0]!, cells);
  if (mesh.id.endsWith("architect_tek_head")) {
    const cell = cells.get(STONE.opal)!;
    for (let i = 0; i < fine.colors.length; i++) {
      if (fine.colors[i] !== STONE.opal || fine.bones![i] !== 1) continue;
      const x = fine.positions[i * 3]!,
        y = fine.positions[i * 3 + 1]! - 0.1;
      fine.uvs![i * 2] = ((cell % 4) + 0.5 + (0.44 * x) / 0.177) / 4;
      fine.uvs![i * 2 + 1] = ((cell >> 2) + 0.5 - (0.44 * y) / 0.177) / 4;
    }
  }
  return {
    ...mesh,
    flat: 1,
    lods: [fine, ...mesh.lods.slice(1)],
    materials: [material],
    textures: architectTextures,
  };
}

function hash(x: number, y: number, seed: number): number {
  let v = Math.imul(x + 37 * seed, 0x45d9f3b) ^ Math.imul(y + 251, 0x27d4eb2d);
  v = Math.imul(v ^ (v >>> 16), 0x85ebca6b);
  return ((v ^ (v >>> 13)) >>> 0) / 4294967296;
}

function field(x: number, y: number, scale: number, seed: number): number {
  const u = x / scale,
    v = y / scale,
    i = Math.floor(u),
    j = Math.floor(v);
  let a = u - i,
    b = v - j;
  a *= a * (3 - 2 * a);
  b *= b * (3 - 2 * b);
  const low = hash(i, j, seed) * (1 - a) + hash(i + 1, j, seed) * a;
  const high = hash(i, j + 1, seed) * (1 - a) + hash(i + 1, j + 1, seed) * a;
  return low + (high - low) * b;
}

/** Off-axis internal reflections and a bevel caustic give the cut glass depth under the renderer's live highlights. */
function lensColour(u: number, v: number): readonly [number, number, number] {
  const radius = Math.hypot(u, v),
    curve = Math.sqrt(Math.max(0, 1 - radius * radius));
  const drop = (value: number, width: number) => Math.exp((-value * value) / (width * width));
  const shelf = Math.min(1, Math.max(0, (v + 0.48) * 0.88 - 0.24 * u));
  const inner = Math.hypot(u + 0.09, v - 0.055);
  const rim = drop(inner - 0.47, 0.055) * (0.35 + 0.53 * shelf) + 0.32 * drop(radius - 0.81, 0.032);
  const refracted = 0.42 * drop(u - 0.32 - 0.19 * v, 0.086) * (0.3 + 0.7 * curve) + 0.15 * drop(u - 0.55 - 0.22 * v, 0.026);
  const glint = drop(u + 0.24 - 0.28 * v, 0.112) * drop(v - 0.41, 0.35);
  const glow = 0.11 + 0.32 * shelf + 0.14 * curve + 0.39 * rim + refracted + 0.34 * glint;
  return [36 + 128 * glow, 85 + 115 * glow, 90 + 103 * glow];
}

const paths = { base: "architect-paint.png", normal: "architect-normal.png", packed: "architect-finish.png" };
function bake(dir: string): void {
  const maps = Array.from({ length: 3 }, () => new Uint8ClampedArray(SIDE * SIDE * 4));
  const relief = new Float32Array(CELL * CELL);
  for (const [tile, name] of names.entries()) {
    const [red, green, blue, roughness, metal] = surfaces[name];
    const stone = tile <= 3 || name === "basalt",
      oxidised = name === "patina" || name === "teal";
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const ix = ((tile >> 2) * CELL + y) * SIDE + (tile % 4) * CELL + x,
          at = ix * 4;
        const grain = hash(x, y, tile),
          fleck = field(x, y, 4, tile),
          cloud = field(x, y, 29, tile + 19);
        const lamina = field(x + 0.74 * y, y * 2.4, 52, tile + 33);
        const fracture = Math.max(0, 1 - Math.abs(field(x + 8 * fleck, y + 7 * lamina, 64, tile + 67) - 0.5) * 80);
        const vein = stone ? fracture * Math.max(0, (cloud - 0.37) * 1.6) : 0;
        const pore = stone ? Math.max(0, (0.21 - fleck) * 4) * Math.max(0, (0.67 - grain) * 1.4) : 0;
        const verdigris = oxidised ? field(x + cloud * 15, y + 8 * fleck, 12, tile + 10) * 0.6 + cloud * 0.4 - 0.39 : 0;
        const bloom = Math.max(0, verdigris * 2.9);
        const variation = ((grain - 0.5) * 8 + (fleck - 0.5) * 9 + (cloud - 0.5) * 17) * (tile >= 10 ? 0.19 : 1);
        const streak = stone ? (lamina - 0.5) * 25 - vein * 66 - pore * 57 : 0;
        const scratch = tile > 5 && tile < 10 && field(x / 5, y, 2, tile + 28) > 0.87 ? 11 : 0;
        maps[0]!.set(
          [
            red + variation + streak + bloom * 20 + scratch,
            green + variation + streak + bloom * 32 + scratch,
            blue + variation + streak + bloom * 32 + scratch,
            255,
          ],
          at,
        );
        if (name === "opal") {
          const [r, g, b] = lensColour(((x + 0.5) / CELL - 0.5) / 0.44, (0.5 - (y + 0.5) / CELL) / 0.44);
          maps[0]!.set([r, g, b, 255], at);
        }
        maps[2]!.set([253 - vein * 16 - pore * 44, roughness + variation + vein * 38 + bloom * 24, metal - bloom * 52, 255], at);
        relief[y * CELL + x] =
          (grain - 0.5) * (stone ? 0.6 : oxidised ? 0.42 : 0.08) + fleck * 0.9 + cloud * 0.8 - vein * 2.1 - pore * 2 + bloom * 0.9;
      }
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const at = (((tile >> 2) * CELL + y) * SIDE + (tile % 4) * CELL + x) * 4;
        const dx = relief[y * CELL + Math.min(CELL - 1, x + 1)]! - relief[y * CELL + Math.max(0, x - 1)]!;
        const dy = relief[Math.min(CELL - 1, y + 1) * CELL + x]! - relief[Math.max(0, y - 1) * CELL + x]!;
        maps[1]!.set([128 - 16 * dx, 128 - 16 * dy, 255, 255], at);
      }
  }
  Object.values(paths).forEach((name, i) => {
    const file = join(dir, name),
      tmp = file + "." + process.pid + ".tmp";
    writeFileSync(tmp, encodePng(asPicture(new Uint8Array(maps[i]!.buffer))));
    renameSync(tmp, file);
  });
}
let cached: Material | undefined;
export function architectMaterial(archive?: string): Material {
  if (archive) return { id: ID, name: "architect-finish", dir: join(archive, "textures"), spec: paths };
  if (cached) return cached;
  const version = createHash("sha256")
    .update(readFileSync(import.meta.filename))
    .digest("hex")
    .slice(0, 16);
  const dir = resolve(import.meta.dir, "../../var/turret-architect", version);
  if (!Object.values(paths).every((name) => existsSync(join(dir, name)))) {
    mkdirSync(dir, { recursive: true });
    bake(dir);
  }
  return (cached = { id: ID, name: "architect-finish", dir, spec: paths });
}
