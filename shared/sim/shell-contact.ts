// Carbonemys contact centres from the packed retraction, seven ticks apart until the neck disappears inside the shell.
import { detCos, detSin } from "../math/scalar.ts";
import { SHELL_TICKS } from "../anim/shell.ts";

// Each row gives forward and up at the neck and head, then the top of the shell, in metres.
const take = [
  [1.19, 1.35, 1.95, 1.69, 2.21], [1.20, 1.37, 1.94, 1.75, 2.17],
  [1.20, 1.23, 1.94, 1.62, 2.03], [1.20, 1.03, 1.94, 1.39, 1.86],
  [1.16, .86, 1.91, 1.20, 1.73], [1.01, .78, 1.74, 1.12, 1.71],
  [.74, .68, 1.35, .98, 1.71], [.45, .60, .89, .83, 1.71],
] as const;
const RADIUS = .30;
export const SHELL_REACH = take[0][2] + RADIUS;

export class ShellContact {
  active = false;
  top = 0;
  dx = 0;
  dz = 0;
  private readonly points = new Float64Array(12);

  place(x: number, y: number, z: number, yaw: number, closure: number): void {
    const sample = Math.min(take.length - 1, (closure * SHELL_TICKS) / 7);
    const i = Math.floor(sample), a = take[i]!, b = take[Math.min(i + 1, take.length - 1)]!;
    const t = sample - i;
    this.top = y + a[4] + (b[4] - a[4]) * t;
    this.active = i < take.length - 1;
    if (!this.active) return;
    const base = a[0] + (b[0] - a[0]) * t, low = a[1] + (b[1] - a[1]) * t;
    const head = a[2] + (b[2] - a[2]) * t, high = a[3] + (b[3] - a[3]) * t;
    const fx = detSin(yaw), fz = detCos(yaw);
    for (let j = 0; j < 4; j++) {
      const ahead = base + (head - base) * j / 3;
      this.points[3 * j] = x + fx * ahead;
      this.points[3 * j + 1] = y + low + (high - low) * j / 3;
      this.points[3 * j + 2] = z + fz * ahead;
    }
  }

  /** The deepest horizontal contact with the part of the neck inside the walker's height band. */
  depth(seg: Float64Array, radius: number, bottom: number, top: number): number {
    const ax = seg[0]!, az = seg[1]!, sx = seg[2]! - ax, sz = seg[3]! - az, length2 = sx * sx + sz * sz;
    let most = 0;
    for (let i = 0; i < this.points.length; i += 3) {
      const x = this.points[i]!, y = this.points[i + 1]!, z = this.points[i + 2]!;
      const dy = Math.max(bottom - y, y - top, 0);
      if (dy >= RADIUS) continue;
      const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / length2)) : 0;
      const dx = ax + sx * t - x, dz = az + sz * t - z;
      const reach = radius + Math.sqrt(RADIUS * RADIUS - dy * dy);
      const depth = reach - Math.sqrt(dx * dx + dz * dz);
      if (depth > most) { most = depth; this.dx = dx; this.dz = dz; }
    }
    return most;
  }
}
