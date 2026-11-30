import { detCos, len3 } from "../math/scalar.ts";
import { TICK_DT } from "../coords.ts";
import type { CollisionWorld } from "../world/collide.ts";
import type { FieldSet } from "./field-set.ts";
import type { Flight } from "./projectiles.ts";
import { advanceSportFlight, sportWorldHit } from "./sport-flight.ts";

const cos = (degrees: number) => detCos((degrees * Math.PI) / 180);
const ACQUIRE = cos(8),
  RETAIN = cos(12);
export const SPORT_PREVIEW_TICKS = 75;
export const SPORT_AIM_RANGE = 45;

export interface SportTarget extends Flight {
  height: number;
  radius: number;
}
export interface SportLook {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
}

/** Height under the raw crosshair, held back from either end of the body. */
function aimedHeight(look: SportLook, target: SportTarget): number {
  const horizontal = len3(look.dx, 0, look.dz);
  const rayY = look.y + (look.dy * len3(target.x - look.x, 0, target.z - look.z)) / Math.max(0.001, horizontal);
  return Math.max(target.y + 0.12 * target.height, Math.min(target.y + 0.9 * target.height, rayY));
}

export function sportTargetVisible(
  world: CollisionWorld,
  fields: FieldSet | null,
  look: SportLook,
  target: SportTarget,
): boolean {
  return !sportWorldHit(world, look, { x: target.x, y: aimedHeight(look, target), z: target.z }, 0.005, fields);
}

/** A larger score means closer to the reticle, with near targets winning exact ties. */
export function sportAimScore(look: SportLook, target: SportTarget, locked = false): number {
  const x = target.x - look.x,
    z = target.z - look.z,
    y = aimedHeight(look, target) - look.y;
  const distance = len3(x, y, z);
  if (distance < 0.2 || distance > SPORT_AIM_RANGE) return -Infinity;
  const dot = (x * look.dx + y * look.dy + z * look.dz) / distance;
  return dot >= (locked ? RETAIN : ACQUIRE) ? dot - distance * 1e-8 : -Infinity;
}

/** Gravity is additive and linear drag is proportional, so one unit launch gives every speed's displacement. */
const curves = new Map<number, Float64Array>();
function curve(drag: number): Float64Array {
  let values = curves.get(drag);
  if (values) return values;
  values = new Float64Array(2 * (SPORT_PREVIEW_TICKS + 1));
  const unit: Flight = { x: 0, y: 0, z: 0, vx: 1, vy: 0, vz: 0 };
  for (let i = 1; i <= SPORT_PREVIEW_TICKS; i++) {
    advanceSportFlight(unit, drag, TICK_DT);
    values[i * 2] = unit.x;
    values[i * 2 + 1] = unit.y;
  }
  curves.set(drag, values);
  return values;
}

/** Adjusts only launch direction. A target glimpsed behind a wall or beyond this throw's reach gets no correction. */
export function guideSportThrow(
  flight: Flight,
  look: SportLook,
  target: SportTarget,
  drag: number,
  radius: number,
  world: CollisionWorld,
  fields: FieldSet | null,
  locked = false,
): boolean {
  if (!Number.isFinite(sportAimScore(look, target, locked))) return false;
  const y = aimedHeight(look, target);
  if (!sportTargetVisible(world, fields, look, target)) return false;
  const speed = len3(flight.vx, flight.vy, flight.vz);
  if (!(speed > 0)) return false;
  const values = curve(drag);
  let prev = len3(target.x - flight.x, y - flight.y, target.z - flight.z);
  for (let i = 1; i <= SPORT_PREVIEW_TICKS; i++) {
    const lead = Math.min(i * TICK_DT, 0.35);
    const tx = target.x + target.vx * lead - flight.x,
      ty = y + target.vy * lead - flight.y,
      tz = target.z + target.vz * lead - flight.z;
    const fall = values[2 * i + 1]!,
      dist = values[2 * i]!;
    const gap = len3(tx, ty - fall, tz) - speed * dist;
    if (gap > 0) {
      prev = gap;
      continue;
    }
    const mix = prev / (prev - gap || 1),
      time = (i - 1 + mix) * TICK_DT,
      ahead = Math.min(time, 0.35);
    const drop = values[2 * i - 1]! * (1 - mix) + fall * mix;
    const dx = target.x + target.vx * ahead - flight.x,
      dy = y + target.vy * ahead - flight.y - drop,
      dz = target.z + target.vz * ahead - flight.z;
    const length = len3(dx, dy, dz);
    if (length < 0.001 || (dx * flight.vx + dy * flight.vy + dz * flight.vz) / (length * speed) < RETAIN) return false;
    const vx = (dx * speed) / length,
      vy = (dy * speed) / length,
      vz = (dz * speed) / length;
    const at = { ...flight, vx, vy, vz },
      next = { ...at };
    for (let j = 0; j < i; j++) {
      Object.assign(next, at);
      advanceSportFlight(next, drag, j === i - 1 ? mix * TICK_DT : TICK_DT);
      if (sportWorldHit(world, at, next, radius, fields)) return false;
      Object.assign(at, next);
    }
    flight.vx = vx;
    flight.vy = vy;
    flight.vz = vz;
    return true;
  }
  return false;
}
