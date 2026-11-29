// The transit casings combine coach enamel, brushed trim, smoked glass and small lamps.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PackMaterial } from "../../shared/pack/pack.ts";
import type { Material } from "../art/materials.ts";
import { asPicture, encodePng } from "./image.ts";
import { turretSurface } from "./turret-finish.ts";
import type { SourceMesh } from "./write.ts";

export const TRANSIT = {
  lacquer: 22,
  crest: 34,
  oxblood: 235,
  black: 82,
  basalt: 83,
  felt: 230,
  bronze: 122,
  champagne: 125,
  pewter: 102,
  darkMetal: 96,
  amberGlass: 234,
  amber: 19,
  lamp: 224,
  blue: 13,
  white: 10,
  stencil: 124,
} as const;
const C = TRANSIT;
// Palette, sRGB, roughness and metalness of each swatch.
const swatches = [
  [C.lacquer, 107, 31, 40, 92, 36],
  [C.crest, 129, 41, 47, 86, 34],
  [C.oxblood, 65, 27, 35, 112, 33],
  [C.black, 36, 35, 39, 119, 74],
  [C.basalt, 49, 50, 55, 126, 93],
  [C.felt, 21, 21, 24, 175, 4],
  [C.bronze, 159, 125, 92, 82, 182],
  [C.champagne, 207, 180, 145, 77, 202],
  [C.pewter, 174, 164, 152, 98, 182],
  [C.darkMetal, 82, 76, 73, 95, 164],
  [C.amberGlass, 83, 52, 26, 39, 53],
  [C.amber, 217, 146, 48, 54, 21],
  [C.lamp, 250, 208, 133, 59, 17],
  [C.blue, 144, 209, 247, 50, 19],
  [C.white, 227, 244, 252, 50, 13],
  [C.stencil, 196, 177, 149, 149, 12],
] as const;
const ID = "core:turret_transit/finish",
  SIDE = 512,
  CELL = SIDE / 4;
const cellOf = new Map<number, number>(swatches.map((swatch, cell) => [swatch[0], cell]));
export const transitTextures = (["base", "normal", "mro"] as const).map((role) => ({ id: `${ID}/${role}`, role, top: SIDE }));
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

export function finishTransit(mesh: SourceMesh): SourceMesh {
  return { ...mesh, flat: 1, lods: [turretSurface(mesh.lods[0]!, cellOf), ...mesh.lods.slice(1)], materials: [material], textures: transitTextures };
}

function grain(x: number, y: number, seed: number): number {
  let v = Math.imul(x + 19 * seed, 1597334677) ^ Math.imul(y + 17, 3812015801);
  v = Math.imul(v ^ (v >>> 16), 2246822519);
  return ((v ^ (v >>> 13)) >>> 0) / 4294967296;
}

function maps(): Uint8Array[] {
  const pictures = Array.from({ length: 3 }, () => new Uint8ClampedArray(4 * SIDE * SIDE));
  for (const [cell, [, r, g, b, rough, metal]] of swatches.entries()) {
    const paint = cell < 3,
      alloy = metal > 140,
      glass = cell >= 10 && cell < 15;
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const slot = 4 * (CELL * (cell % 4) + x + SIDE * (CELL * Math.floor(cell / 4) + y));
        const grit = grain(x, y, cell),
          line = grain(x >> 4, y, cell + 13);
        const oxide = grain(x >> 2, y >> 2, cell + 3),
          dent = paint && oxide > 0.962 && grit > 0.74;
        const scratch = paint && line > 0.982 && grit > 0.49;
        const brush = glass ? 1.8 : alloy ? 10 : 6;
        const value =
          (grit - 0.5) * brush +
          (line - 0.5) * (alloy ? 12 : brush) +
          (Math.cos(0.052 * x + 0.034 * y + cell) + Math.sin(0.028 * y - 0.076 * x)) * (glass ? 1 : 3);
        const wear = dent ? 0.41 : scratch ? 0.31 : 0;
        pictures[0]!.set([r + (151 - r) * wear + value, g + (130 - g) * wear + value, b + (118 - b) * wear + value, 255], slot);
        const bump = glass ? 3 : alloy ? 7 : dent ? 28 : 9;
        pictures[1]!.set([128 + (grain(x + 1, y, cell) - grit) * bump, 128 + (grain(x, y + 1, cell) - grit) * bump, 255, 255], slot);
        pictures[2]!.set([250 + 5 * grit, (dent ? 145 : rough) + (line - 0.5) * brush * 2, dent ? 153 : metal, 255], slot);
      }
  }
  return pictures.map((data) => encodePng(asPicture(new Uint8Array(data.buffer))));
}

const files = { base: "paint.png", normal: "normal.png", packed: "finish.png" };
let baked: Material | undefined;
export function transitMaterial(archive?: string): Material {
  if (archive) return { id: ID, name: "finish", dir: join(archive, "textures", "transit"), spec: files };
  if (baked) return baked;
  const hash = createHash("sha256")
    .update(readFileSync(import.meta.filename))
    .digest("hex")
    .slice(0, 16);
  const dir = resolve(import.meta.dir, "../../var/turret-art/transit", hash);
  const paths = Object.values(files).map((file) => join(dir, file));
  if (!paths.every((path) => existsSync(path))) {
    mkdirSync(dir, { recursive: true });
    maps().forEach((data, i) => {
      const path = paths[i]!,
        temp = `${path}.${process.pid}.tmp`;
      writeFileSync(temp, data);
      renameSync(temp, path);
    });
  }
  return (baked = { id: ID, name: "finish", dir, spec: files });
}
