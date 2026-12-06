import { COMPACT_SIZE, type CarState, type Route } from "./drive.ts";
import type { DrivingWorld, Mover } from "./world.ts";

interface Seen extends Mover {
  matched: boolean;
  seen: number;
  distance: number;
}
export interface ObstacleView {
  builtAt(x: number, z: number): boolean;
  blockedAt(x: number, z: number): boolean;
}

export type CarSight = (x: number, z: number, peer: Mover) => boolean;

function predict(tracks: Seen[], dt: number): void {
  for (const t of tracks) {
    t.matched = false;
    t.x += t.vx * dt;
    t.z += t.vz * dt;
  }
}

function observe(tracks: Seen[], m: Mover, tick: number): void {
  let best: Seen | undefined, nearest = Math.max(2, m.r + 1);
  for (const t of tracks) {
    if (t.matched || t.car !== m.car) continue;
    const x = t.x - m.x, z = t.z - m.z;
    if (Math.abs(x) >= nearest || Math.abs(z) >= nearest) continue;
    const d = Math.hypot(x, z);
    if (d < nearest) { best = t; nearest = d; }
  }
  if (best) {
    best.x = m.x; best.z = m.z; best.vx = m.vx; best.vz = m.vz;
    best.r = m.r; best.halfLength = m.halfLength; best.yaw = m.yaw; best.seen = tick; best.matched = true;
  } else tracks.push({ ...m, matched: true, seen: tick, distance: 0 });
}

function expire(tracks: Seen[], car: CarState, tick: number, age: number, reach: number): void {
  for (let i = tracks.length - 1; i >= 0; i--) {
    const t = tracks[i]!;
    t.distance = Math.hypot(t.x - car.x, t.z - car.z);
    if (tick - t.seen > age || t.distance > 1.5 * reach) tracks.splice(i, 1);
  }
}

const clip = (x: number): number => Math.max(-1, Math.min(1, x));

/** The actor reads its moving tracks from two decisions ago and its requested clearance from this turn. */
export class FleetSense {
  private readonly tracks: Seen[] = [];
  private readonly visible?: Seen[];
  private readonly carSight?: CarSight;
  private readonly footSight?: CarSight;
  private readonly frames: Float32Array[];
  private readonly near = new Array<Seen | undefined>(6);
  private frame = 0;

  constructor(carSight?: CarSight, footSight?: CarSight) {
    if (carSight || footSight) {
      this.visible = [];
      this.carSight = carSight;
      this.footSight = footSight;
    }
    this.frames = Array.from({length: 3}, () => new Float32Array(66));
  }

  reset(): void {
    this.tracks.length = 0;
    if (this.visible) this.visible.length = 0;
    this.frame = 0;
    for (const f of this.frames) f.fill(0);
  }

  private track(w: DrivingWorld, grid: ObstacleView, car: CarState, tick: number, reach: number, dt: number): void {
    predict(this.tracks, dt);
    if (this.visible) predict(this.visible, dt);
    const {x, z} = car;
    for (const m of w.movers?.(x, z, reach, car.self ?? -1) ?? []) {
      if (!Number.isFinite(m.x + m.z + m.vx + m.vz + m.r + m.halfLength)) continue;
      const dx = m.x - car.x, dz = m.z - car.z, distance = Math.hypot(dx, dz);
      if (distance > reach) continue;
      const steps = Math.floor(distance / 2);
      let hidden = false;
      for (let k = 1; k < steps; k++) {
        if (grid.builtAt(car.x + dx * k / steps, car.z + dz * k / steps)) { hidden = true; break; }
      }
      if (!hidden) observe(this.tracks, m, tick);
      const sight = m.car ? this.carSight : this.footSight;
      if (this.visible && sight && (!hidden || sight(x, z, m))) observe(this.visible, m, tick);
    }
    expire(this.tracks, car, tick, 3 * w.rate, reach);
    if (this.visible) expire(this.visible, car, tick, 3 * w.rate, reach);
  }

  private rank(t: Seen): void {
    const near = this.near, first = t.car ? 3 : 0, last = first + 2;
    if (near[last] && t.distance >= near[last]!.distance) return;
    let i = last;
    while (i > first && (!near[i - 1] || t.distance < near[i - 1]!.distance)) {
      near[i] = near[i - 1];
      i--;
    }
    near[i] = t;
  }

  write(w: DrivingWorld, grid: ObstacleView, car: CarState, route: Route, next: number, tick: number,
    dt: number, fx: number, fz: number, vx: number, vz: number, out: Float32Array): void {
    const reach = Math.min(90, 20 + 2.5 * car.speed);
    this.track(w, grid, car, tick, reach, dt);
    const near = this.near;
    near.fill(undefined);
    for (const t of this.tracks) {
      if (!(t.car ? this.carSight : this.footSight)) this.rank(t);
    }
    if (this.visible) for (const t of this.visible) this.rank(t);
    const now = this.frames[this.frame]!;
    now.fill(0);
    // Nine fields a slot, people in 0-2 and cars in 3-5, then two path fields a slot from 54.
    for (let slot = 0; slot < 6; slot++) {
      const t = near[slot];
      if (!t) continue;
      const x = t.x - car.x, z = t.z - car.z, right = x * -fz + z * fx, forward = x * fx + z * fz;
      const at = 9 * slot;
      now[at] = clip(right / reach); now[at + 1] = clip(forward / reach);
      now[at + 2] = clip(((t.vx - vx) * -fz + (t.vz - vz) * fx) / 20);
      now[at + 3] = clip(((t.vx - vx) * fx + (t.vz - vz) * fz) / 20);
      now[at + 4] = Math.max(t.r, t.halfLength) / 3;
      now[at + 5] = t.car ? Math.sin(t.yaw - car.yaw) : 0;
      now[at + 6] = t.car ? Math.cos(t.yaw - car.yaw) : 0;
      now[at + 7] = Math.min(1, (tick - t.seen) / (3 * w.rate));
      now[at + 8] = 1;
      const p = 54 + slot * 2;
      now[p] = clip(right / 6); now[p + 1] = clip(forward / 30);
    }
    this.frame = (this.frame + 1) % this.frames.length;
    const late = this.frames[this.frame]!;
    for (let i = 0; i < 54; i++) out[15 + i] = late[i]!;
    for (let i = 0; i < 12; i++) out[108 + i] = late[54 + i]!;
    const halfWidth = (car.size ?? COMPACT_SIZE).halfWidth;
    const last = route.x.length - 1;
    let px = car.x, pz = car.z, gone = 0, distance = reach;
    for (let j = Math.min(next, last); j <= last && gone < reach; j++) {
      const qx = route.x[j]!, qz = route.z[j]!, length = Math.hypot(qx - px, qz - pz), steps = Math.ceil(length / 2);
      for (let k = 1; k <= steps && gone < reach; k++) {
        const x = px + (qx - px) * k / steps, z = pz + (qz - pz) * k / steps;
        gone += length / steps;
        if (grid.blockedAt(x, z)) { distance = gone; break; }
        for (const t of this.tracks) {
          const r = halfWidth + Math.max(t.r, t.halfLength) + 0.3;
          if (gone < distance && Math.hypot(t.x - x, t.z - z) < r) { distance = gone; break; }
        }
        if (distance < reach) break;
      }
      if (distance < reach) break;
      px = qx; pz = qz;
    }
    out[69] = distance / reach;
  }
}
