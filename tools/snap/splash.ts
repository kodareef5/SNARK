// Water thrown up as meshes as the software renderer draws it (client/core/render/splash-meshes.ts): a draw's instances
// of the crown, the column or the bow sheet, each vertex placed by the vertex text's twin and each pixel lit by the
// fragment text's, both faces, blended as the card blends them. No shadow is looked up, as for the details' water.

import { FRAME, type FramePacket } from "../../client/core/render/packet.ts";
import { SPLASH_TURN, SPLASH_VERTEX_FLOATS, splashCover, splashFlat, splashLight, splashVertex } from "../../client/core/render/splash-meshes.ts";
import { shown, skyFrom, skyOn } from "../../client/core/render/surface.ts";
import type { FireTarget } from "./fire.ts";
import "../../client/core/render/splash-late.ts";

const N = SPLASH_VERTEX_FLOATS;
let made = new Float64Array(0);
let placed = new Float64Array(0);
const cover = [0, 0];
const mirror = new Float64Array(3);
const sky = new Float64Array(3);
const light = new Float64Array(3);
const rgb = new Float64Array(3);
const ray = new Float64Array(3);

/**
 * Draws instance `at` (in bytes) of `bytes` of `kind` on a mesh level's `positions`, `colors` and `indices`, lit by the
 * frame of `p` and the sky `look` gives. `pixelAngle` is a pixel's width in radians at the middle of the view. Returns
 * the pixels it lit.
 */
export function drawSplash(t: FireTarget, positions: Float32Array, colors: Uint8Array, indices: ArrayLike<number>, kind: number, bytes: Uint8Array, at: number, p: FramePacket, look: (view: ArrayLike<number>, out: Float64Array | Float32Array | number[]) => void, pixelAngle: number): number {
  const count = positions.length / 3;
  if (made.length < count * N) {
    made = new Float64Array(count * N);
    placed = new Float64Array(count * 4);
  }
  const m = t.matrix, W = t.width, H = t.height, fr = p.frame;
  const v = new Float64Array(N);
  for (let i = 0; i < count; i++) {
    splashVertex(v, kind, positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!, colors[i]! / SPLASH_TURN, bytes, at);
    made.set(v, i * N);
    const w = m[3]! * v[0]! + m[7]! * v[1]! + m[11]! * v[2]!;
    placed[i * 4] = (((m[0]! * v[0]! + m[4]! * v[1]! + m[8]! * v[2]!) / w) * 0.5 + 0.5) * W;
    placed[i * 4 + 1] = (0.5 - ((m[1]! * v[0]! + m[5]! * v[1]! + m[9]! * v[2]!) / w) * 0.5) * H;
    placed[i * 4 + 2] = w;
    placed[i * 4 + 3] = (m[2]! * v[0]! + m[6]! * v[1]! + m[10]! * v[2]! + m[14]!) / w;
  }
  const [life, seed, shows, size] = [splashFlat[0]!, splashFlat[1]!, splashFlat[2]!, splashFlat[3]!];
  if (shows <= 0) return 0;
  let pixels = 0;
  for (let k = 0; k < indices.length; k += 3) {
    const [a, b, c] = [indices[k]!, indices[k + 1]!, indices[k + 2]!];
    const [wa, wb, wc] = [placed[a * 4 + 2]!, placed[b * 4 + 2]!, placed[c * 4 + 2]!];
    if (wa < t.near || wb < t.near || wc < t.near || (wa > t.far && wb > t.far && wc > t.far)) continue;
    const [x0, y0, x1, y1, x2, y2] = [placed[a * 4]!, placed[a * 4 + 1]!, placed[b * 4]!, placed[b * 4 + 1]!, placed[c * 4]!, placed[c * 4 + 1]!];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area === 0) continue;
    for (let py = Math.max(0, Math.floor(Math.min(y0, y1, y2))); py <= Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2))); py++) {
      for (let px = Math.max(0, Math.floor(Math.min(x0, x1, x2))); px <= Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2))); px++) {
        const [fx, fy] = [px + 0.5, py + 0.5];
        const e0 = ((x1 - fx) * (y2 - fy) - (x2 - fx) * (y1 - fy)) / area;
        const e1 = ((x2 - fx) * (y0 - fy) - (x0 - fx) * (y2 - fy)) / area;
        const e2 = 1 - e0 - e1;
        // A pixel on an edge two triangles share is the first one's, whichever way round they turn.
        if (e0 < 0 || e1 < 0 || e2 < 0 || (e0 === 0 && x1 > x2) || (e1 === 0 && x2 > x0) || (e2 === 0 && x0 > x1)) continue;
        const o = py * W + px;
        if (t.depth) {
          const z = t.stored(e0 * placed[a * 4 + 3]! + e1 * placed[b * 4 + 3]! + e2 * placed[c * 4 + 3]!);
          if (z >= t.depth[o]!) continue;
        }
        const [q0, q1, q2] = [e0 / wa, e1 / wb, e2 / wc];
        const qs = 1 / (q0 + q1 + q2);
        if (qs < t.from) continue;
        const carry = (j: number): number => (q0 * made[a * N + j]! + q1 * made[b * N + j]! + q2 * made[c * N + j]!) * qs;
        const [rx, ry, rz] = [carry(0), carry(1), carry(2)];
        const dist = Math.hypot(rx, ry, rz) || 1;
        let [nx, ny, nz] = [carry(3), carry(4), carry(5)];
        const nl = Math.hypot(nx, ny, nz) || 1;
        [nx, ny, nz] = [nx / nl, ny / nl, nz / nl];
        const [dx, dy, dz] = [rx / dist, ry / dist, rz / dist];
        splashCover(kind, carry(6), carry(7), carry(8), life, seed, size, Math.abs(nx * dx + ny * dy + nz * dz), (dist * pixelAngle) / size, cover);
        const shown1 = cover[0]! * shows;
        if (shown1 < 0.004) continue;
        // The mirrored way, from the normal turned to the eye, for the sky it shows.
        const sn = nx * dx + ny * dy + nz * dz > 0 ? -1 : 1, dn = sn * (nx * dx + ny * dy + nz * dz);
        ray[0] = dx - 2 * dn * sn * nx;
        ray[1] = dy - 2 * dn * sn * ny;
        ray[2] = dz - 2 * dn * sn * nz;
        skyFrom(mirror, fr, ray, look);
        skyOn(sky, fr, sn * ny);
        const alpha = splashLight(light, shown1, cover[1]!, dx, dy, dz, nx, ny, nz, mirror, fr, FRAME.sun, FRAME.sunColor, FRAME.moon, FRAME.moonColor, sky, 1, 1);
        shown(rgb, light, dist, p);
        pixels++;
        for (let ch = 0; ch < 3; ch++) t.color[o * 4 + ch] = t.color[o * 4 + ch]! * (1 - alpha) + 255 * rgb[ch]! * alpha;
      }
    }
  }
  return pixels;
}
