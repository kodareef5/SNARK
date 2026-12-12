// Both the metal and the glowing parts use the same atlas.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PackMaterial, PackTexture } from "../../shared/pack/pack.ts";
import type { TextureSource } from "./encode.ts";
import type { Picture } from "./image.ts";
import { materialMips } from "./texture.ts";

const SIDE = 512, TILE = SIDE / 4, HALF = TILE / 2;

export const eePaint = [
  [46, 56, 68], [104, 122, 140], [181, 194, 201], [222, 230, 235],
  [21, 26, 32], [199, 143, 70], [13, 52, 72], [55, 234, 255],
  [158, 174, 186], [36, 44, 53], [21, 194, 225], [255, 178, 53],
  [17, 60, 88], [255, 160, 31], [45, 64, 79], [45, 62, 81],
] as const;

export const eeFinish: PackMaterial = {
  id: "core:sir_ee/finish", base: 0, normal: 1, mro: 2, mask: -1, mask2: -1,
  tint: [1, 1, 1], grey: 1, emissive: 0, flags: 0, cutoff: 0, span: 1.6,
};
export const eeTextures: PackTexture[] = (["base", "normal", "mro"] as const).map(role => ({
  id: eeFinish.id + "/" + role, role, top: SIDE,
}));

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const byte = (v: number) => Math.round(clamp(v / 255) * 255);
const band = (d: number, w: number) => clamp(w + .5 - Math.abs(d));
const spot = (x: number, y: number) => Math.exp(-x * x - y * y);
const grain = (x: number, y: number) => {
  const n = Math.imul(x, 53711213) ^ Math.imul(y, 98557451);
  const h = Math.imul(n ^ n >>> 15, 0x85ebca6b);
  return ((h ^ h >>> 16) >>> 0) / 4294967296 - .5;
};

function paint() {
  const picture = (channels: number): Picture => ({
    channels, depth: 8, width: SIDE, height: SIDE, data: new Uint8Array(SIDE * SIDE * channels),
  });
  const base = picture(3), mro = picture(3), normal = picture(3);
  const heights = new Float32Array(SIDE * SIDE);
  for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
    const tile = Math.floor(j / TILE) * 4 + Math.floor(i / TILE), at = j * SIDE + i;
    const x = i % TILE + .5 - HALF, y = j % TILE + .5 - HALF;
    const u = Math.abs(x), v = Math.abs(y), edge = Math.max(u, v);
    const p = grain(i, j), brush = grain(i >> 5, j) * .7 + grain(i >> 3, j) * .3;
    const stain = Math.sin(.086 * x + 2 * Math.sin(.13 * y)) * Math.cos(.075 * y);
    const pit = clamp((p - .49) * 100);
    const scratchY = tile % 2 ? -y : y;
    const score = band(scratchY + .23 * x + 25 - tile, .38) * clamp((34 - Math.abs(x + 16)) / 20)
      + band(scratchY - .16 * x - 17, .47) * clamp((22 - Math.abs(x - 22)) / 7);
    const [red, green, blue] = eePaint[tile]!;
    let r: number = red, g: number = green, b: number = blue;
    let ao = 248, rough = 96, metal = 195;
    let h = .045 * brush + .045 * p + .025 * stain - .15 * pit - .12 * score;
    let tint = 1 + .075 * p + .09 * brush + .035 * stain - .32 * pit + .29 * score;

    if (tile < 6 || tile === 8 || tile === 15) {
      const wear = clamp((edge - 47 + 3 * stain + 10 * p) / 9);
      rough = [119, 95, 115, 61, 206, 84][tile] ?? 96;
      metal = [158, 193, 136, 225, 8, 207][tile] ?? 182;
      rough += 24 * brush + 19 * stain - 38 * score + 37 * pit;
      if (tile !== 4) {
        tint += wear * .23;
        rough -= 24 * wear;
        metal += 26 * wear;
      }
      if (tile === 8) {
        // The cutter runs along a chamfered rim, passing round four recessed fasteners.
        const rim = Math.max(edge - 45, (u + v - 74) * .707);
        const screw = Math.hypot(u - 32, v - 32);
        const cut = Math.max(band(rim, 1.1), band(screw - 4.5, 1), band(u - v, 1.2) * band(screw, 3));
        const lip = band(rim + 2.5, 1) + band(screw - 6, .8);
        tint *= 1 - .77 * cut + .25 * lip;
        ao -= cut * 100;
        h += .45 * lip - 1.4 * cut - .46 * band(screw, 5);
      }
      if (tile === 15) {
        const left = (x + 32 + y * .22 + 64) % 33;
        const letter = x + y * .22 > -30 && x + y * .22 < 30 && left < 26 && Math.abs(y + 5) < 17
          && (left < 6 || Math.abs(y + 5) > 11 || (Math.abs(y + 5) < 3 && left < 20));
        const serial = u < 32 && band(y - 24, 4) > .5 && grain(i >> 1, 15) > -.08;
        if ((letter || serial) && p < .47) {
          r = 205; g = 225; b = 231; metal = 42; rough = 138;
        }
        if (u < 32 && band(y - 16, 1) > .5) { r = 12; g = 205; b = 228; }
      }
    } else if (tile === 7 || tile === 11 || tile === 10) {
      const strip = tile === 10;
      const beam = strip ? clamp((14 - v) / 4) : 1;
      const core = strip ? spot(0, y / 7) : spot(0, y / 29);
      r = 13 + (r - 13 + 84 * core) * beam;
      g = 25 + (g - 25 + 39 * core) * beam;
      b = 34 + (b - 34 + 67 * core) * beam;
      h = .75 * beam;
      tint = .94 + .06 * core + .016 * Math.cos(x * 1.7);
      rough = 52; metal = 12;
    } else if (tile === 9) {
      const louver = (y + 64) % 16;
      const slat = clamp((louver - 4) / 1.5) * clamp((14 - louver) / 1.5);
      ao = 98 + slat * 142;
      h += 2.1 * slat;
      tint *= .5 + slat * (.7 + .8 * louver / 16) + .8 * band(louver - 13, 1);
      rough = 130 - 64 * slat;
    } else {
      const d = Math.hypot(x, y), a = Math.atan2(y, x);
      if (tile === 14) {
        const blade = ((a / (2 * Math.PI) * 19 + .016 * d + 12) % 1) * clamp((d - 10) / 2);
        const ring = band(d - 45, 1.8) + band(d - 11, 1.3);
        tint *= .35 + 1.12 * blade + ring * 1.75;
        h += blade * 2.4 + ring * 1.5;
        ao = 110 + 124 * blade + 80 * ring;
      } else {
        const glint = spot((x + 15) / 7, (y + 18) / 5) + .73 * spot((x + 6) / 3, (y + 24) / 2);
        const rim = tile === 6 ? 0 : band(d - 46, 1) + .56 * band(d - 42, .65);
        const flare = spot((d - 34) / 7, (a - .95) / .68);
        h = 6 * clamp(1 - d * d / 2500) + .47 * rim;
        rough = 39; metal = 68;
        if (tile === 13) {
          const slit = .5 + .5 * Math.cos(72 * a + d * .1);
          const iris = clamp((d - 16) / 2) * clamp((45 - d) / 3);
          const trace = band(d - 20, 2) + band(d - 36, 1.5) * clamp(2 * Math.cos(a * 6));
          const fire = iris * (.63 + .32 * slit + .2 * Math.sin(a * 19) + .46 * trace);
          r = 13 + 323 * fire; g = 21 + 157 * fire + 35 * trace; b = 30 + 56 * trace;
          tint = 1;
        } else {
          tint = .55 + .47 * spot((x + 5) / 40, (y - 23) / 22);
          if (tile === 12) {
            tint += .65 * band(d - 28, 2) + 1.1 * band(d - 17, .9);
          }
        }
        r += 252 * glint + 40 * rim + 52 * flare;
        g += 252 * glint + 135 * rim + 127 * flare;
        b += 255 * glint + 145 * rim + 136 * flare;
      }
    }

    heights[at] = h;
    base.data[3 * at] = byte(tint * r);
    base.data[3 * at + 1] = byte(tint * g);
    base.data[3 * at + 2] = byte(tint * b);
    mro.data[3 * at] = byte(ao);
    mro.data[3 * at + 1] = byte(rough);
    mro.data[3 * at + 2] = byte(metal);
  }
  // Each tile keeps its own normal at its margins.
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    const p = y * SIDE + x;
    const nx = x % TILE === 0 || x % TILE === TILE - 1 ? 0 : (heights[p - 1]! - heights[p + 1]!) * .5;
    const ny = y % TILE === 0 || y % TILE === TILE - 1 ? 0 : (heights[p - SIDE]! - heights[p + SIDE]!) * .5;
    const s = 127 / Math.hypot(nx, ny, 1);
    normal.data[3 * p] = byte(128 + nx * s);
    normal.data[3 * p + 1] = byte(128 + ny * s);
    normal.data[3 * p + 2] = byte(128 + s);
  }
  return materialMips({ base, normal, mro });
}

export function eeSources(): TextureSource[] {
  const key = createHash("sha256").update(readFileSync(import.meta.path)).digest("hex");
  let maps: ReturnType<typeof paint> | undefined;
  return eeTextures.map(t => ({ ...t, key: () => key + t.role, mips: () => (maps ??= paint())[t.role]! }));
}
