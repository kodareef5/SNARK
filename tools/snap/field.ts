// A field's shell as the software renderer draws it (client/core/render/field-shell.ts): an instance of the ball, each
// vertex placed by the vertex text's twin and each pixel lit by the fragment text's, blended as the card blends it.
// raster.ts draws a frame's shells with `drawField`.

import { dryFog, dryHeld } from "../../client/core/render/dry-path.ts";
import { LOOK_CANOPY, readShell, shellLight, shellPoint, type ShellInstance } from "../../client/core/render/field-shell.ts";
import type { FireTarget } from "./fire.ts";

let made = new Float64Array(0);
let shown = new Float64Array(0);
const lit = [0, 0, 0, 0];
const vertex = new Float64Array(6);
const dx = new Float64Array(6), dy = new Float64Array(6);
const shell: ShellInstance = { x: 0, y: 0, z: 0, radius: 0, flags: 0, strikes: 0, look: 0, blink: 0, phase: 0 };

/**
 * Draws instance `at` (in instances) of `bytes` on a level's `positions` and `indices`, front faces alone, each pixel's
 * light added over what is there less what it hides. `tint` is the draw's (uGlow), `frame` the frame block, `flat` low
 * poly's look and `target` whether light is kept as it is (a light target) or shown as a display shows it. `fog` is the
 * fog's start and end, as the program's uFog, or the water along the ray where a dry shell is held. Returns the pixels
 * it lit.
 */
export function drawField(t: FireTarget, positions: Float32Array, colors: Uint8Array, indices: ArrayLike<number>, bytes: Uint8Array, at: number, frame: ArrayLike<number>, tint: ArrayLike<number>, flat: boolean, target: boolean, fogStart: number, fogEnd: number): number {
  const count = positions.length / 3;
  if (made.length < count * 6) {
    made = new Float64Array(count * 6);
    shown = new Float64Array(count * 4);
  }
  const s = readShell(bytes, at, shell), m = t.matrix, W = t.width, H = t.height;
  const canopy = s.look === LOOK_CANOPY;
  for (let i = 0; i < count; i++) {
    shellPoint(vertex, positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!, s, colors[i]);
    made.set(vertex, i * 6);
    const [x, y, z] = vertex;
    const w = m[3]! * x + m[7]! * y + m[11]! * z;
    shown[i * 4] = (((m[0]! * x + m[4]! * y + m[8]! * z) / w) * 0.5 + 0.5) * W;
    shown[i * 4 + 1] = (0.5 - ((m[1]! * x + m[5]! * y + m[9]! * z) / w) * 0.5) * H;
    shown[i * 4 + 2] = w;
    shown[i * 4 + 3] = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / w;
  }
  // The metres a pixel spans a metre off, from the projection's own scale.
  const pixelAt = 2 / (Math.abs(m[5]!) * H);
  let pixels = 0;
  for (let k = 0; k < indices.length; k += 3) {
    const [a, b, c] = [indices[k]!, indices[k + 1]!, indices[k + 2]!];
    const [wa, wb, wc] = [shown[a * 4 + 2]!, shown[b * 4 + 2]!, shown[c * 4 + 2]!];
    if (wa < t.near || wb < t.near || wc < t.near || (wa > t.far && wb > t.far && wc > t.far)) continue;
    const [x0, y0, x1, y1, x2, y2] = [shown[a * 4]!, shown[a * 4 + 1]!, shown[b * 4]!, shown[b * 4 + 1]!, shown[c * 4]!, shown[c * 4 + 1]!];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    // The picture's rows run down, so a face toward the eye turns the other way round here.
    if (area >= 0) continue;
    if (canopy) {
      // Screen gradients of the perspective numerators and their shared denominator.
      const ax = (y1-y2)/(area*wa), bx = (y2-y0)/(area*wb), cx = (y0-y1)/(area*wc);
      const ay = (x2-x1)/(area*wa), by = (x0-x2)/(area*wb), cy = (x1-x0)/(area*wc);
      for (let j = 0; j < 5; j++) {
        const u = made[a*6+j]!, v = made[b*6+j]!, w = made[c*6+j]!;
        dx[j] = ax*u + bx*v + cx*w;
        dy[j] = ay*u + by*v + cy*w;
      }
      dx[5] = ax + bx + cx;
      dy[5] = ay + by + cy;
    }
    for (let py = Math.max(0, Math.floor(Math.min(y0, y1, y2))); py <= Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2))); py++) {
      for (let px = Math.max(0, Math.floor(Math.min(x0, x1, x2))); px <= Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2))); px++) {
        const [fx, fy] = [px + 0.5, py + 0.5];
        const e0 = ((x1 - fx) * (y2 - fy) - (x2 - fx) * (y1 - fy)) / area;
        const e1 = ((x2 - fx) * (y0 - fy) - (x0 - fx) * (y2 - fy)) / area;
        const e2 = 1 - e0 - e1;
        if (e0 < 0 || e1 < 0 || e2 < 0 || (e0 === 0 && x1 > x2) || (e1 === 0 && x2 > x0) || (e2 === 0 && x0 > x1)) continue;
        const o = py * W + px;
        if (t.depth) {
          const z = t.stored(e0 * shown[a * 4 + 3]! + e1 * shown[b * 4 + 3]! + e2 * shown[c * 4 + 3]!);
          if (z >= t.depth[o]!) continue;
        }
        const [q0, q1, q2] = [e0 / wa, e1 / wb, e2 / wc];
        const qs = 1 / (q0 + q1 + q2);
        if (qs < t.from) continue;
        const carry = (j: number): number => (q0 * made[a * 6 + j]! + q1 * made[b * 6 + j]! + q2 * made[c * 6 + j]!) * qs;
        const rx = carry(0), ry = carry(1), rz = carry(2);
        const dist = Math.hypot(rx, ry, rz) || 1e-4;
        let nx = carry(3), ny = carry(4), nz = carry(5);
        let pixel = pixelAt * dist, edge = Infinity, height = 0;
        if (canopy) {
          // The card takes differences against the adjacent lanes of the same two-by-two pixel group.
          const wx = dx[5]!, wy = dy[5]!;
          const sx = 1 / (q0 + q1 + q2 + (px & 1 ? -wx : wx));
          const sy = 1 / (q0 + q1 + q2 + ((H-1-py) & 1 ? wy : -wy));
          const u = nx, v = ny;
          height = nz;
          const xx = (dx[0]! - wx*rx)*sx, xy = (dx[1]! - wx*ry)*sx, xz = (dx[2]! - wx*rz)*sx;
          const yx = (dy[0]! - wy*rx)*sy, yy = (dy[1]! - wy*ry)*sy, yz = (dy[2]! - wy*rz)*sy;
          nx = xy*yz - xz*yy;
          ny = xz*yx - xx*yz;
          nz = xx*yy - xy*yx;
          pixel = Math.hypot(Math.abs(xx)+Math.abs(yx), Math.abs(xy)+Math.abs(yy), Math.abs(xz)+Math.abs(yz));
          const du = Math.abs((dx[3]! - wx*u)*sx) + Math.abs((dy[3]! - wy*u)*sy);
          const dv = Math.abs((dx[4]! - wx*v)*sx) + Math.abs((dy[4]! - wy*v)*sy);
          edge = Math.min(Math.min(u, 1-u)/Math.max(du, .0001), Math.min(v, 1-v)/Math.max(dv, .0001));
        }
        const nl = Math.hypot(nx, ny, nz) || 1;
        shellLight(lit, frame, nx/nl, ny/nl, nz/nl, -rx/dist, -ry/dist, -rz/dist, pixel, s.radius, s, tint, flat, edge, height);
        if (lit[3]! < 0 || (lit[3]! <= 0 && lit[0]! + lit[1]! + lit[2]! <= 0)) continue;
        let fog = fogEnd > fogStart ? Math.min(1, Math.max(0, (dist - fogStart) / (fogEnd - fogStart))) : 0;
        fog = dryHeld(frame) ? 1 - dryFog(frame, rx, ry, rz) : 1 - fog * fog;
        pixels++;
        for (let ch = 0; ch < 3; ch++) {
          const light = target ? lit[ch]! : 1 - Math.exp(-lit[ch]!);
          t.color[o * 4 + ch] = t.color[o * 4 + ch]! * (1 - lit[3]! * fog) + 255 * light * fog;
        }
      }
    }
  }
  return pixels;
}
