// The release, air drag and gravity used by the server and the thrower's arc.
import { sportWorldHit } from "../world/sport-sweep.ts";
import type { CollisionWorld } from "../world/collide.ts";
import type { FieldSet } from "./field-set.ts";
import { TAU, detCos, detSin } from "../math/scalar.ts";
import type { Flight } from "./projectiles.ts";
import { sportGripOffset, type SportBallProfile } from "./sport-profile.ts";

const GRAVITY = 9.81;
const POWER = [1, 0.68, 1, 1];
const LIFT = [0.025, 0, 0.035, 0.14];

/** Yaw and pitch use the body's wire units. The hand inherits the thrower's velocity. */
export function sportLaunch(profile: SportBallProfile, style: number, charge: number,
  x: number, y: number, z: number, eyeHeight: number, yaw: number, pitch: number, vx = 0, vy = 0, vz = 0): Flight {
  const angle = yaw * TAU / 65536, facingX = detSin(angle), facingZ = detCos(angle);
  const offset = sportGripOffset(style, eyeHeight, profile.radius);
  const lift = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch * TAU / 65536 + LIFT[style]!));
  const speed = profile.speed * POWER[style]! * (0.22 + 0.78 * Math.min(1, Math.max(0, charge)));
  return { x: x + facingX * offset.forward - facingZ * offset.right, y: y + offset.up,
    z: z + facingZ * offset.forward + facingX * offset.right,
    vx: vx + facingX * detCos(lift) * speed, vy: vy + detSin(lift) * speed, vz: vz + facingZ * detCos(lift) * speed };
}

/** Brings the hand back along the release segment when a ball would start beyond a solid. */
export function clampSportRelease(world: CollisionWorld, eye: Pick<Flight, "x" | "y" | "z">, flight: Flight, radius: number, fields: FieldSet | null = null): void {
  const dx = flight.x - eye.x, dy = flight.y - eye.y, dz = flight.z - eye.z;
  const hit = sportWorldHit(world, eye, flight, radius, fields);
  if (!hit) return;
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const part = Math.max(0, hit.fraction - 0.001 / Math.max(length, 0.001));
  flight.x = eye.x + dx * part; flight.y = eye.y + dy * part; flight.z = eye.z + dz * part;
}

/** Advances a sphere in free air for dt seconds with linear drag along all three axes. */
export function advanceSportFlight(f: Flight, drag: number, dt: number): void {
  const stay = 1 / (1 + drag * dt);
  const vx = f.vx * stay, vy = (f.vy - GRAVITY * dt) * stay, vz = f.vz * stay;
  f.x += (f.vx + vx) * 0.5 * dt; f.y += (f.vy + vy) * 0.5 * dt; f.z += (f.vz + vz) * 0.5 * dt;
  f.vx = vx; f.vy = vy; f.vz = vz;
}

export { sportWorldHit, type SportWorldHit } from "../world/sport-sweep.ts";
