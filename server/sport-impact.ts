import { rayCapsule } from "../shared/anim/skeleton.ts";
import { ZONE_FOOT_L, ZONE_FOOT_R, ZONE_HEAD, ZONE_LEG_L, ZONE_LEG_R, ZONE_TORSO } from "../shared/anim/human.ts";
import type { SportBallProfile } from "../shared/sim/sport-profile.ts";

export interface SportContact {
  target: number;
  handle: number;
  bone: number;
  zone: number;
  distance: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  vx: number;
  vy: number;
  vz: number;
}

export function sportBlow(ball: SportBallProfile, c: SportContact, vx: number, vy: number, vz: number, cx: number, cy: number, cz: number) {
  const closing = -((vx - c.vx) * c.nx + (vy - c.vy) * c.ny + (vz - c.vz) * c.nz);
  if (!(closing > 1)) return null;
  const speed = Math.min(1.35, closing / ball.speed);
  const leg = c.zone === ZONE_FOOT_L || c.zone === ZONE_FOOT_R || c.zone === ZONE_LEG_L || c.zone === ZONE_LEG_R;
  const leverage = c.zone === ZONE_HEAD ? 1.12 : leg ? 1.08 : c.zone === ZONE_TORSO ? 1 : 0.78;
  const balance = ball.balance * speed * speed * leverage;
  const damage = speed < 0.42 ? 0 : ball.damage * speed * speed;
  const dx = -c.nx, dy = -c.ny, dz = -c.nz;
  const push = Math.min(3.5, balance * 0.38);
  const rx = c.x - cx, ry = c.y - (cy + 0.9), rz = c.z - cz;
  const turn = Math.min(9, balance);
  const clamp = (value: number) => Math.max(-5, Math.min(5, value));
  return { balance, damage, dx, dy, dz, push, up: c.y - cy, bone: c.bone,
    wx: clamp((ry * dz - rz * dy) * turn), wy: clamp((rz * dx - rx * dz) * turn), wz: clamp((rx * dy - ry * dx) * turn) };
}

export type SportBlow = NonNullable<ReturnType<typeof sportBlow>>;

/** Collision for a species that has body dimensions but no posed hit zones. */
export function sportCapsule(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, radius: number, height: number, padding: number, normal: Float64Array): number {
  const r = Math.min(radius, height / 2), top = height - r;
  const t = rayCapsule(ox, oy, oz, dx, dy, dz, 0, r, 0, 0, top, 0, r + padding);
  if (t < 0) return Infinity;
  const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
  const ny = y - Math.max(r, Math.min(top, y)), length = Math.hypot(x, ny, z);
  normal[0] = length > 1e-8 ? x / length : -dx;
  normal[1] = length > 1e-8 ? ny / length : -dy;
  normal[2] = length > 1e-8 ? z / length : -dz;
  return t;
}
