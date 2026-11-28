// Baked splashes as the software renderer draws them (client/core/render/splash-flipbook.ts): each card of a draw stood on
// the water and turned to the eye as the vertex text does, each pixel read from its book's frames and lit by the
// fragment text's twin, blended as the card blends it. No shadow is looked up, as for the meshes' water. And the books'
// pictures sent as a frame's texture uploads, for the tools that draw the range without streaming (tools/probe-lit).

import { join } from "node:path";
import { existsSync } from "node:fs";
import { sample, type Texture } from "../../client/core/render/cpu-texture.ts";
import { FRAME, type FramePacket } from "../../client/core/render/packet.ts";
import { ACROSS, BOOKS, FLIPBOOK_PREFIX, FRAME_STEPS, METRE_STEPS, PULL, SplashFlipbook, cardNormal, cardPixel, cardWhite } from "../../client/core/render/splash-flipbook.ts";
import { splashLight } from "../../client/core/render/splash-meshes.ts";
import { shown, skyFrom, skyOn } from "../../client/core/render/surface.ts";
import type { PackMaterial } from "../../shared/pack/pack.ts";
import { baseMips, packedMips, readPicture } from "../pack/image.ts";
import type { FireTarget } from "./fire.ts";
import "../../client/core/render/splash-late.ts";

const ROOT = join(import.meta.dir, "../..");
/** Where the books' pictures are, as the asset names them. */
export const BOOK_DIR = join(ROOT, "assets/source/core/splash");

/** Sends every book among `materials` (a scene's table's), from its pictures, as rgba uploads; then the flipbooks take them to be on the card. False where none is installed. */
export function sendFlipbooks(p: FramePacket, materials: readonly PackMaterial[]): boolean {
  let any = false;
  for (const b of BOOKS) {
    const material = materials.find((m) => m.id === `${FLIPBOOK_PREFIX}${b.name}`);
    if (!material || !existsSync(join(BOOK_DIR, `${b.name}.base.png`))) continue;
    for (const [role, file] of [["base", "base.png"], ["mask", "mask.png"], ["mask2", "motion.png"]] as const) {
      const picture = readPicture(join(BOOK_DIR, `${b.name}.${file}`));
      const mips = role === "base" ? baseMips(picture) : packedMips(picture);
      const top = 1 << (mips.length - 1);
      mips.forEach((data, k) => p.texUploads.push({ slot: material[role], role, format: "rgba", top, size: 1 << k, row: 0, rows: 1 << k, data, last: k === mips.length - 1 }));
    }
    any = true;
  }
  SplashFlipbook.sent ||= any;
  return any;
}

const px = new Float64Array(5);
const n = new Float64Array(3);
const mirror = new Float64Array(3);
const sky = new Float64Array(3);
const light = new Float64Array(3);
const rgb = new Float64Array(3);
const ray = new Float64Array(3);
const texel = new Float64Array(4);

/**
 * Draws the card at `at` (in bytes) of `bytes` with its book's base colour, first and second masks, lit by the frame of
 * `p` and the sky `look` gives. Returns the pixels it lit.
 */
export function drawCard(t: FireTarget, maps: readonly Texture[], bytes: Uint8Array, at: number, p: FramePacket, look: (view: ArrayLike<number>, out: Float64Array | Float32Array | number[]) => void): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, 20);
  const ix = view.getFloat32(0, true), iy = view.getFloat32(4, true), iz = view.getFloat32(8, true);
  const frame = view.getUint16(12, true) / FRAME_STEPS;
  const wide = bytes[at + 14]! / METRE_STEPS, high = bytes[at + 15]! / METRE_STEPS, flip = (bytes[at + 16]! & 1) === 1;
  const shows = bytes[at + 17]! / 255, low = bytes[at + 18]! / 255;
  if (shows <= 0) return 0;
  const lf = Math.hypot(ix, iz), fx = lf > 0.001 ? ix / lf : 0, fz = lf > 0.001 ? iz / lf : 1;
  // The corners as the vertex text places them: (s, t) of the square, then where.
  const corner = (s: number, q: number): [number, number, number] => [ix - fz * (s - 0.5) * wide - fx * PULL * wide, iy + (q - low) * high, iz + fx * (s - 0.5) * wide - fz * PULL * wide];
  const m = t.matrix, W = t.width, H = t.height, fr = p.frame;
  const place = (v: [number, number, number]): [number, number, number, number] => {
    const w = m[3]! * v[0] + m[7]! * v[1] + m[11]! * v[2] + m[15]!;
    return [(((m[0]! * v[0] + m[4]! * v[1] + m[8]! * v[2] + m[12]!) / w) * 0.5 + 0.5) * W, (0.5 - ((m[1]! * v[0] + m[5]! * v[1] + m[9]! * v[2] + m[13]!) / w) * 0.5) * H, w, (m[2]! * v[0] + m[6]! * v[1] + m[10]! * v[2] + m[14]!) / w];
  };
  const st = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;
  const world = st.map(([s, q]) => corner(s, q));
  const screen = world.map(place);
  if (screen.some((c) => c[2] < t.near) || screen.every((c) => c[2] > t.far)) return 0;
  // A texel of the cell against a pixel of the screen, for the level read.
  const cellPx = Math.max(1, Math.hypot(screen[1]![0] - screen[0]![0], screen[1]![1] - screen[0]![1]));
  const read = (role: number, u: number, v: number, out: Float64Array): void => {
    const tex = maps[role]!;
    // The share of the texture's width a screen pixel crosses: a cell is an eighth of it.
    sample(tex, u, v, Math.log2(1 / (ACROSS * cellPx)), texel);
    for (let c = 0; c < 4; c++) out[c] = tex.channels > c ? texel[c]! : 0;
  };
  let pixels = 0;
  for (const [a, b, c] of [[0, 1, 2], [1, 3, 2]] as const) {
    const [pa, pb, pc] = [screen[a]!, screen[b]!, screen[c]!];
    const area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pc[0] - pa[0]) * (pb[1] - pa[1]);
    if (area === 0) continue;
    for (let py = Math.max(0, Math.floor(Math.min(pa[1], pb[1], pc[1]))); py <= Math.min(H - 1, Math.ceil(Math.max(pa[1], pb[1], pc[1]))); py++) {
      for (let pxl = Math.max(0, Math.floor(Math.min(pa[0], pb[0], pc[0]))); pxl <= Math.min(W - 1, Math.ceil(Math.max(pa[0], pb[0], pc[0]))); pxl++) {
        const [x, y] = [pxl + 0.5, py + 0.5];
        const e0 = ((pb[0] - x) * (pc[1] - y) - (pc[0] - x) * (pb[1] - y)) / area;
        const e1 = ((pc[0] - x) * (pa[1] - y) - (pa[0] - x) * (pc[1] - y)) / area;
        const e2 = 1 - e0 - e1;
        if (e0 < 0 || e1 < 0 || e2 < 0 || (e0 === 0 && pb[0] > pc[0]) || (e1 === 0 && pc[0] > pa[0]) || (e2 === 0 && pa[0] > pb[0])) continue;
        const o = py * W + pxl;
        if (t.depth) {
          const z = t.stored(e0 * pa[3] + e1 * pb[3] + e2 * pc[3]);
          if (z >= t.depth[o]!) continue;
        }
        const [q0, q1, q2] = [e0 / pa[2], e1 / pb[2], e2 / pc[2]];
        const qs = 1 / (q0 + q1 + q2);
        if (qs < t.from) continue;
        const carry = (f: (i: number) => number): number => (q0 * f(a) + q1 * f(b) + q2 * f(c)) * qs;
        const s = carry((i) => st[i]![0]), q = carry((i) => st[i]![1]);
        const rx = carry((i) => world[i]![0]), ry = carry((i) => world[i]![1]), rz = carry((i) => world[i]![2]);
        cardPixel(frame, s, q, flip, read, px);
        const cover = px[0]! * shows;
        if (cover < 0.004) continue;
        cardNormal(px[2]!, px[3]!, ix, iz, n);
        const dist = Math.hypot(rx, ry, rz) || 1, dx = rx / dist, dy = ry / dist, dz = rz / dist;
        const sn = n[0]! * dx + n[1]! * dy + n[2]! * dz > 0 ? -1 : 1, dn = sn * (n[0]! * dx + n[1]! * dy + n[2]! * dz);
        ray[0] = dx - 2 * dn * sn * n[0]!;
        ray[1] = dy - 2 * dn * sn * n[1]!;
        ray[2] = dz - 2 * dn * sn * n[2]!;
        skyFrom(mirror, fr, ray, look);
        skyOn(sky, fr, sn * n[1]!);
        const alpha = splashLight(light, cover, cardWhite(px[1]!, px[4]!), dx, dy, dz, n[0]!, n[1]!, n[2]!, mirror, fr, FRAME.sun, FRAME.sunColor, FRAME.moon, FRAME.moonColor, sky, 1, 1);
        shown(rgb, light, dist, p);
        pixels++;
        for (let ch = 0; ch < 3; ch++) t.color[o * 4 + ch] = t.color[o * 4 + ch]! * (1 - alpha) + 255 * rgb[ch]! * alpha;
      }
    }
  }
  return pixels;
}
