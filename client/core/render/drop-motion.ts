/** Times are seconds on the server clock. Land age stops when the vault starts closing. */
export interface DropMotion {
  time: number;
  leave: number;
  landAge: number;
  legs: number;
  thrust: number;
  open: number;
  far: number;
  seed: number;
}

export interface DropDraw {
  part(name: string, x: number, y: number, z: number, yaw?: number, pitch?: number, roll?: number, sx?: number, sy?: number, sz?: number): void;
  halo(x: number, y: number, z: number, radius: number, power: number): void;
  jet(x: number, y: number, z: number, width?: number): void;
}

export function ease(start: number, end: number, t: number): number {
  const u = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return u * u * (3 - 2 * u);
}

/** Yaw about the site, then a part's local Y, X, Z angles. */
export function dropBone(out: Float32Array, heading: number, x: number, y: number, z: number,
  yaw = 0, pitch = 0, roll = 0, sx = 1, sy = sx, sz = sx): void {
  const a = Math.cos(heading + yaw), b = Math.sin(heading + yaw);
  const c = Math.cos(pitch), d = Math.sin(pitch), e = Math.cos(roll), f = Math.sin(roll);
  out[0] = (a * e + b * d * f) * sx;
  out[1] = (-a * f + b * d * e) * sy;
  out[2] = b * c * sz;
  out[3] = x * Math.cos(heading) + z * Math.sin(heading);
  out[4] = c * f * sx;
  out[5] = c * e * sy;
  out[6] = -d * sz;
  out[7] = y;
  out[8] = (a * d * f - b * e) * sx;
  out[9] = (a * d * e + b * f) * sy;
  out[10] = a * c * sz;
  out[11] = z * Math.cos(heading) - x * Math.sin(heading);
}

/** Each use starts once, even if the drop leaves during its opening stroke. */
export function lidTravel(time: number, leave: number, opened: boolean, firstUse: number): number {
  if (!opened) return 0;
  return ease(0, .48, time - firstUse) * (1 - ease(0, .42, leave));
}
