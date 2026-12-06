import { COMPACT_SIZE, specOf, type CarState, type Keys } from "./drive.ts";
import { brakes } from "./pace.ts";
import { surfaceAt } from "./plan.ts";
import type { DrivingWorld, Mover } from "./world.ts";

type BrakeWorld = DrivingWorld & { raster?: { builtAt(x: number, z: number): boolean } };

const REACH = 42;
const CELL = 2;

// The overlap of the two cars on all four box axes gives their time of first contact.
function contactTime(
  dx: number, dz: number, vx: number, vz: number, fx: number, fz: number,
  length: number, width: number, other: Mover,
): number {
  const bx = Math.sin(other.yaw), bz = Math.cos(other.yaw);
  let from = 0, until = 2.5;
  for (let i = 0; i < 4; i++) {
    const x = i === 0 ? fx : i === 1 ? -fz : i === 2 ? bx : -bz;
    const z = i === 0 ? fz : i === 1 ? fx : i === 2 ? bz : bx;
    const separation = dx * x + dz * z, relative = vx * x + vz * z;
    const radius = length * Math.abs(fx * x + fz * z) + width * Math.abs(fz * x - fx * z)
      + other.halfLength * Math.abs(bx * x + bz * z) + other.r * Math.abs(bz * x - bx * z) + 0.35;
    if (Math.abs(relative) < 1e-6) {
      if (Math.abs(separation) > radius) return Infinity;
    } else {
      const first = (-radius - separation) / relative, last = (radius - separation) / relative;
      from = Math.max(from, Math.min(first, last));
      until = Math.min(until, Math.max(first, last));
      if (from > until) return Infinity;
    }
  }
  return from;
}

function visible(w: BrakeWorld, x: number, z: number, gx: number, gz: number, sight = w.raster): boolean {
  const dx = gx - x, dz = gz - z;
  if (!sight) {
    const steps = Math.ceil(Math.hypot(dx, dz));
    for (let i = 1; i <= steps; i++) if (w.blocked(x + dx * i / steps, z + dz * i / steps, 0.25)) return false;
    return true;
  }
  let ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
  const ex = Math.floor(gx / CELL), ez = Math.floor(gz / CELL), sx = Math.sign(dx), sz = Math.sign(dz);
  const tx = sx ? CELL / Math.abs(dx) : Infinity, tz = sz ? CELL / Math.abs(dz) : Infinity;
  let a = sx ? ((ix + Number(sx > 0)) * CELL - x) / dx : Infinity;
  let b = sz ? ((iz + Number(sz > 0)) * CELL - z) / dz : Infinity;
  const steps = Math.abs(ex - ix) + Math.abs(ez - iz);
  for (let i = 0; i < steps && (ix !== ex || iz !== ez); i++) {
    if (iz === ez || ix !== ex && a < b) { ix += sx; a += tx; }
    else if (ix === ex || b < a) { iz += sz; b += tz; }
    else { ix += sx; iz += sz; a += tx; b += tz; }
    if (sight.builtAt((ix + 0.5) * CELL, (iz + 0.5) * CELL)) return false;
  }
  return ix === ex && iz === ez;
}

/** One per driver. A visible car inside its stopping distance takes the service brake. */
export class CarCollisionBrake {
  private world?: DrivingWorld;
  private tick = 0;
  private x = 0;
  private z = 0;

  apply(w: BrakeWorld, tick: number, car: CarState, keys: Keys, sight = w.raster): void {
    const { x, z, speed, yaw } = car, along = car.along ?? speed;
    if (!Number.isFinite(x + z + speed + yaw + along + tick + w.rate) || w.rate <= 0) {
      this.world = undefined;
      return;
    }
    const fx = Math.sin(yaw), fz = Math.cos(yaw), elapsed = (tick - this.tick) / w.rate;
    const continuous = this.world === w && elapsed > 0 && elapsed <= 0.3
      && Math.hypot(x - this.x, z - this.z) < Math.max(5, 1 + 2 * speed * elapsed);
    const vx = continuous ? (x - this.x) / elapsed : fx * along;
    const vz = continuous ? (z - this.z) / elapsed : fz * along;
    this.x = x; this.z = z; this.tick = tick; this.world = w;
    if (keys.done || keys.handbrake || keys.moveZ < -115 || along < 1.8 || !w.movers) return;
    const size = car.size ?? COMPACT_SIZE;
    if (!Number.isFinite(size.halfLength + size.halfWidth + keys.moveZ)) return;
    let service = 0;
    for (const m of w.movers(x, z, REACH, car.self ?? -1)) {
      if (!m.car || !Number.isFinite(m.x + m.z + m.vx + m.vz + m.yaw + m.halfLength + m.r)) continue;
      const dx = m.x - x, dz = m.z - z, rvx = m.vx - vx, rvz = m.vz - vz;
      if (dx * fx + dz * fz < 0.25 * size.halfLength || dx * dx + dz * dz > REACH * REACH || dx * rvx + dz * rvz >= 0) continue;
      const closing = Math.min(along, along - m.vx * fx - m.vz * fz);
      if (closing < 1) continue;
      const when = contactTime(dx, dz, rvx, rvz, fx, fz, size.halfLength, size.halfWidth, m);
      if (!Number.isFinite(when)) continue;
      if (!service) service = Math.max(2, brakes(specOf(size), surfaceAt(w, x, z), along));
      if (when <= 0.25 + closing / (2 * 0.8 * service) && visible(w, x, z, m.x, m.z, sight)) {
        keys.moveZ = -127;
        return;
      }
    }
  }
}
