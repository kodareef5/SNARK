// Three bumper-height rays and the car's most recent fixed impact feed its learned movement correction.
import { HIT_NONE, castWorld, rayHit } from "../world/ray.ts";
import type { CollisionWorld } from "../world/collide.ts";
import type { CarState } from "./drive.ts";

interface Impact { tick: number; x: number; z: number; nx: number; nz: number }
type Car = CarState & { vx?: number; vz?: number; lastStaticCrash?: Impact | null };
const clamp = (v: number) => Math.max(-1, Math.min(1, v));
const unit = (v: number) => Math.max(0, Math.min(1, v));

/** Return the physical support used: bit one is a visible approach, bit two a felt recent hit. */
export function correctRoadMovement(world: CollisionWorld, car: Car, tick: number, rate: number,
  observation: ArrayLike<number>, logits: Float32Array, weights: ArrayLike<number>): number {
  const { x, z, yaw, speed, vx, vz } = car;
  if (observation.length < 120 || weights.length !== 8 || vx === undefined || vz === undefined ||
      !Number.isFinite(x + z + yaw + speed + vx + vz + tick + rate) || rate <= 0) return 0;
  const fx = Math.sin(yaw), fz = Math.cos(yaw), mag = Math.hypot(vx, vz);
  const px = mag > 2 ? vx / mag : fx, pz = mag > 2 ? vz / mag : fz;
  const along = vx * fx + vz * fz, length = car.size?.halfLength ?? 2, width = car.size?.halfWidth ?? .9;
  const reach = Math.max(16, Math.min(40, 1.8 * speed + 8));
  const stop = Math.min(reach, 3 + 1.5 * speed + speed * speed / 14);
  let right = reach, left = reach, nearest = reach;
  if (along > -.5 && Number.isFinite(length + width)) {
    for (let side = -1; side <= 1; side++) {
      const ox = x + fx * length - fz * width * .86 * side;
      const oz = z + fz * length + fx * width * .86 * side;
      const y = world.hf.heightAt(ox, oz) + .85;
      const rise = world.hf.heightAt(ox + px * reach, oz + pz * reach) + .85 - y;
      const metres = Math.hypot(reach, rise);
      if (!Number.isFinite(y + metres)) return 0;
      const kind = castWorld(world, ox, y, oz, px * reach / metres, rise / metres, pz * reach / metres, metres, true);
      const distance = kind === HIT_NONE ? reach : rayHit.t * reach / metres;
      nearest = Math.min(nearest, distance);
      if (side === -1) right = distance;
      if (side === 1) left = distance;
    }
  }
  const risk = unit((stop - nearest) / Math.max(3, stop * .65));
  const route = clamp(-5 * observation[73]!);
  let steering = risk * (weights[2]! * clamp((right - left) / 5) + weights[3]! * route);
  let pedal = -risk * (weights[0]! + weights[1]! * unit(speed / 14));
  let mask = Number(risk > 0);
  const hit = car.lastStaticCrash;
  if (hit && Number.isFinite(hit.x + hit.z + hit.nx + hit.nz + hit.tick)) {
    const age = (tick - hit.tick) / rate, distance = Math.hypot(x - hit.x, z - hit.z);
    if (age >= 0 && age < 4 && distance < 10) {
      const support = unit((10 - distance) / 5) * unit(4 - age);
      const front = unit(.55 - .65 * (hit.nx * fx + hit.nz * fz));
      const reverse = unit((Math.max(.25, Math.min(2.5, weights[4]!)) - age) / .3) * front;
      const away = clamp(2 * (hit.nx * fz - hit.nz * fx));
      steering += support * weights[6]! * (reverse * -away + (1 - reverse) * (.5 * away + .5 * route));
      pedal += support * (weights[7]! * (1 - reverse) - weights[5]! * reverse);
      mask |= 2;
    }
  }
  if (mask) {
    logits[0] = clamp(clamp(logits[0]!) + steering);
    logits[1] = clamp(clamp(logits[1]!) + pedal);
  }
  return mask;
}

/** Three delayed on-foot mover tracks feed a learned correction in the intended travel direction. */
export function correctFootMovement(car: CarState, observation: ArrayLike<number>, logits: Float32Array,
  weights: ArrayLike<number>): number {
  if (observation.length < 120 || weights.length !== 8 || !Number.isFinite(car.speed + (car.along ?? 0))) return 0;
  const along = car.along ?? car.speed, speed = Math.abs(along);
  const dir = speed > .6 ? Math.sign(along) : logits[1]! < -.15 ? -1 : 1;
  const reach = Math.min(90, 20 + 2.5 * car.speed);
  const length = car.size?.halfLength ?? 2, width = car.size?.halfWidth ?? .9;
  const span = Math.min(34, 5 + 1.8 * speed);
  let risk = 0, side = 0, closing = 0, crossing = 0;
  for (let i = 0; i < 3; i++) {
    const at = 15 + 9 * i, p = 108 + 2 * i;
    if (observation[at + 8] !== 1) continue;
    const lateral = Math.abs(observation[p]!) < 1 ? observation[p]! * 6 : observation[at]! * reach;
    const ahead = Math.abs(observation[p + 1]!) < 1 ? observation[p + 1]! * 30 : observation[at + 1]! * reach;
    const drift = observation[at + 2]! * 20, approach = -dir * observation[at + 3]! * 20;
    const radius = 3 * observation[at + 4]!, age = observation[at + 7]! * 3;
    const gap = dir * ahead - length - radius;
    if (dir * ahead < -length || gap >= span || age > 1 || !Number.isFinite(lateral + gap + approach + drift)) continue;
    const seconds = Math.max(0, Math.min(1.8, gap / Math.max(1, approach)));
    const future = lateral + drift * seconds;
    const nearest = lateral * future <= 0 ? 0 : Math.min(Math.abs(lateral), Math.abs(future));
    const gate = unit(1 - gap / span) * unit((width + radius + 2.5 - nearest) / 2) * unit(1.2 - age);
    if (gate <= risk) continue;
    risk = gate;
    side = clamp((future + lateral) / (2 * (width + radius + .35)));
    closing = unit(approach / 12);
    crossing = clamp(drift / 4);
  }
  if (risk === 0) return 0;
  const at = dir > 0 ? 0 : 4;
  const steer = weights[at + 2]! * side + weights[at + 3]! * crossing;
  const pedal = weights[at]! + weights[at + 1]! * closing;
  logits[0] = clamp(clamp(logits[0]!) + risk * steer);
  logits[1] = clamp(clamp(logits[1]!) - dir * risk * pedal);
  return dir > 0 ? 1 : 2;
}
