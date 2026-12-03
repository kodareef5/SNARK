// The software twin of the eight periodic height and light recipes in client/core/texgen/rock.ts.
import { decodeTexture, type Texture } from "../../client/core/render/cpu-texture.ts";
import { ROCK_FINISH, ROCK_GENERATED } from "../../client/core/render/rock-grain.ts";
import { hash3, smoothstep, tiled } from "../../client/core/texgen/noise.ts";
import { wrap } from "../../client/core/tiled-noise.ts";
import { packedMips } from "../pack/image.ts";

const SIDE = 512;
const cycle = (n: number): number => Math.max(1, Math.round(n * 0.5));
const mix = (a: number, b: number, f: number): number => a + (b - a) * f;

/** Coordinates cover half a metre-scaled recipe period, with whole cycles on both axes. */
function noise(x: number, y: number, nx: number, ny: number, seed: number): number {
  const cx = cycle(nx), cy = cycle(ny);
  return tiled(x * 2 * cx, y * 2 * cy, cx, cy, seed) * 2 - 1;
}

const n = (x: number, y: number, count: number, seed: number): number => noise(x, y, count, count, seed);

function fb(x: number, y: number, count: number, seed: number, octaves: number): number {
  let sum = 0, weights = 0, amplitude = 1;
  for (let i = 0; i < octaves; i++, count *= 2, amplitude *= 0.55) {
    sum += amplitude * n(x, y, count, seed + i * 31);
    weights += amplitude;
  }
  return sum / weights;
}

function blobs(x: number, y: number, count: number, seed: number, share: number, small: number, large: number, rag: number, edge: number): number {
  const cells = cycle(count);
  const px = x * 2 * cells + rag * (n(x, y, count * 5, seed + 7) + 0.6 * n(x, y, count * 11, seed + 8));
  const py = y * 2 * cells + rag * (n(x, y, count * 5, seed + 9) + 0.6 * n(x, y, count * 11, seed + 10));
  let best = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = Math.floor(px) + i, cy = Math.floor(py) + j, wx = wrap(cx, cells), wy = wrap(cy, cells);
    if (hash3(wx, wy, seed) > share) continue;
    const k = hash3(wx, wy, seed + 3);
    const radius = mix(small, large, k * k * k);
    const dx = cx + hash3(wx, wy, seed + 1) - px, dy = cy + hash3(wx, wy, seed + 2) - py;
    // A rotated ellipse fits inside its unrotated radius.
    if (dx * dx + dy * dy >= radius * radius) continue;
    const angle = hash3(wx, wy, seed + 4) * 6.2832, co = Math.cos(angle), si = Math.sin(angle);
    const across = dx * co + dy * si, down = (dy * co - dx * si) / mix(0.6, 1, hash3(wx, wy, seed + 5));
    const inside = 1 - smoothstep(radius * edge, radius, Math.hypot(across, down));
    best = Math.max(best, inside * mix(0.45, 1, hash3(wx, wy, seed + 6)));
  }
  return best;
}

function facets(x: number, y: number): number {
  const cells = 60, seed = 223;
  const px = x * 2 * cells + 0.6 * fb(x, y, 240, seed + 7, 2);
  const py = y * 2 * cells + 0.6 * fb(x, y, 240, seed + 9, 2);
  let nearest = Infinity, height = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = Math.floor(px) + i, cy = Math.floor(py) + j, wx = wrap(cx, cells), wy = wrap(cy, cells);
    const dx = px - cx - hash3(wx, wy, seed), dy = py - cy - hash3(wx, wy, seed + 1);
    const distance = dx * dx + dy * dy;
    if (distance >= nearest) continue;
    nearest = distance;
    const angle = hash3(wx, wy, seed + 2) * 6.2832;
    height = (dx * Math.cos(angle) + dy * Math.sin(angle)) * (0.4 + hash3(wx, wy, seed + 3)) + (hash3(wx, wy, seed + 4) - 0.5) * 0.8;
  }
  return height;
}

function heightLight(layer: number, x: number, y: number, out: Float32Array, at: number): void {
  let height: number, light: number;
  // Clean and encrusted limestone share pits and differ in colour contrast.
  if (layer < 2) {
    const a = blobs(x, y, 17, 11, 0.95, 0.05, 0.15, 0.045, 0.6), b = blobs(x, y, 40, 21, 0.75, 0.07, 0.19, 0.05, 0.5);
    const c = blobs(x, y, 105, 31, 0.7, 0.12, 0.28, 0.06, 0.3), d = blobs(x, y, 190, 41, 0.7, 0.2, 0.4, 0.1, 0.2);
    height = -15 * a - 5 * b - 1.3 * c - 0.6 * d + 0.55 * fb(x, y, 170, 51, 2) + 0.8 * fb(x, y, 24, 52, 2);
    const dark = Math.max(a, b * 0.85, c * 0.6, d * 0.35);
    light = layer === 0 ? 1.1 - 0.62 * dark + 0.1 * fb(x, y, 150, 53, 2) : 1.06 - 0.55 * dark + 0.34 * fb(x, y, 90, 54, 3);
  } else if (layer === 2) {
    const a = blobs(x, y, 62, 61, 0.8, 0.09, 0.2, 0.05, 0.5), w = fb(x, y, 26, 62, 3);
    height = -9 * a * a + 3.4 * (1 - Math.abs(w) * 2.2) + 2 * fb(x, y, 55, 63, 3);
    light = 1 - 0.14 * a + 0.09 * fb(x, y, 200, 64, 2) + 0.05 * w;
  } else if (layer === 3) {
    const w = fb(x, y, 3, 71, 3), g = smoothstep(-0.12, 0.12, fb(x, y, 4, 79, 2));
    const bx = x + 0.02 * fb(x, y, 9, 73, 2), by = y + 0.07 * w, cx = y + 0.02 * fb(x, y, 9, 83, 2), cy = x + 0.07 * w;
    const s = mix(noise(bx, by, 22, 150, 74), noise(cx, cy, 22, 150, 84), g);
    const t = mix(noise(bx, by, 50, 320, 75), noise(cx, cy, 50, 320, 85), g), z = fb(x, y, 16, 76, 3);
    height = -1.5 * Math.pow(Math.max(0, s * 0.8 + 0.35 * z), 1.5) + 0.4 * t + 0.4 * z + 0.2 * fb(x, y, 160, 77, 2);
    light = 1 + 0.15 * Math.min(0.6, Math.max(-1.2, height)) + 0.16 * fb(x, y, 12, 78, 4);
  } else if (layer === 7) {
    const a = blobs(x, y, 70, 131, 0.35, 0.07, 0.16, 0.04, 0.5);
    height = -3.2 * a + 0.75 * fb(x, y, 34, 132, 4) + 0.16 * n(x, y, 300, 133);
    light = 1 - 0.3 * a + 0.17 * fb(x, y, 10, 134, 4) + 0.06 * n(x, y, 260, 135);
  } else if (layer === 8) {
    const a = blobs(x, y, 31, 141, 0.75, 0.1, 0.27, 0.09, 0.6), b = blobs(x, y, 36, 151, 0.6, 0.06, 0.17, 0.05, 0.5);
    const c = blobs(x, y, 90, 161, 0.5, 0.1, 0.28, 0.08, 0.4), m = a < 0.05 ? 1 : 0;
    height = 9 * a - 9 * b * m - 3 * c * m + 2.8 * fb(x, y, 42, 142, 4);
    light = 0.97 + 0.45 * smoothstep(0, 0.25, a) - 0.28 * b * m - 0.2 * c * m + 0.1 * fb(x, y, 240, 143, 2);
  } else if (layer === 11) {
    const f = fb(x, y, 5, 211, 5), e = smoothstep(-0.015, 0.015, f), g = smoothstep(-0.2, 0.2, fb(x, y, 4, 218, 2));
    const qx = x + 0.03 * fb(x, y, 6, 212, 2), qy = y + 0.03 * fb(x, y, 6, 213, 2);
    const t = mix(noise(qx, qy, 90, 330, 214), noise(qy, qx, 90, 330, 219), g);
    const cr = 1 - smoothstep(0, 0.004, Math.abs(fb(x, y, 2, 217, 4) - 0.1));
    height = 0.5 * e + 0.5 * t + 0.3 * n(x, y, 420, 215) + 0.25 * fb(x, y, 40, 220, 3) - 0.5 * cr - 1.4 * blobs(x, y, 22, 216, 0.3, 0.04, 0.12, 0.06, 0.6);
    light = 1 + 0.1 * t + 0.06 * n(x, y, 300, 218) - 0.1 * cr;
  } else {
    const f = fb(x, y, 12, 221, 5) + 0.5 * fb(x, y, 110, 222, 2), p = smoothstep(0.1, 0.26, f);
    height = 0.8 * facets(x, y) + 0.7 * n(x, y, 240, 224) + 0.7 * p * (0.5 + 0.5 * n(x, y, 130, 228)) + 0.3 * fb(x, y, 20, 226, 3);
    light = 0.84 + p * (0.75 + 0.5 * n(x, y, 300, 225)) + 0.16 * fb(x, y, 180, 227, 2);
  }
  out[at] = height;
  out[at + 1] = light;
}

const cache = new Map<number, Texture>();

/** Make a 512-pixel tile on its first near read. The height pass wraps before the slope pass, including both edges. */
export function generatedRockTile(layer: number): Texture {
  const kept = cache.get(layer);
  if (kept) return kept;
  const slot = ROCK_GENERATED.findIndex(k => k === layer);
  if (slot < 0) throw new Error(`rock grain layer ${layer} has no generated tile`);
  const finish = ROCK_FINISH[slot]!, hi = new Float32Array(SIDE * SIDE * 2);
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    heightLight(layer, (x + 0.5) / 1024, (y + 0.5) / 1024, hi, 2 * (y * SIDE + x));
  }
  const data = new Uint8Array(SIDE * SIDE * 4), wrap = SIDE - 1;
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    const i = y * SIDE + x;
    const gx = (hi[2 * (y * SIDE + ((x + 1) & wrap))]! - hi[2 * (y * SIDE + ((x - 1) & wrap))]!) * finish[0];
    const gy = (hi[2 * (((y + 1) & wrap) * SIDE + x)]! - hi[2 * (((y - 1) & wrap) * SIDE + x)]!) * finish[0];
    const z = 1 / Math.sqrt(1 + gx * gx + gy * gy);
    const light = 1 + (hi[2 * i + 1]! - finish[1]) * finish[2];
    data[4 * i] = Math.round(255 * Math.sqrt(0.5 * Math.max(0.42, Math.min(1.8, light))));
    data[4 * i + 1] = Math.round(127.5 * (1 - gx * z));
    data[4 * i + 2] = Math.round(127.5 * (1 + gy * z));
    data[4 * i + 3] = 255;
  }
  const texture = decodeTexture("mask", packedMips({ width: SIDE, height: SIDE, depth: 8, channels: 4, data }));
  cache.set(layer, texture);
  return texture;
}
