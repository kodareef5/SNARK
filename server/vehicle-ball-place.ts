import { quatUnrotate } from "../shared/math/quat.ts";
import { RESULT_OK } from "../shared/net/protocol.ts";
import { LOOSE_REACH } from "../shared/sim/balls.ts";
import { boatRestY } from "../shared/sim/boat.ts";
import { FIELD_BAR_IN, FIELD_BAR_OUT } from "../shared/sim/field-flags.ts";
import { vehicleRotation, type VehicleFrame } from "../shared/sim/vehicle-frame.ts";
import { hullParts } from "../shared/sim/vehicle-hull.ts";
import { stanceEye } from "../shared/sim/character.ts";
import { isBoatVehicle, isJetVehicle, isWheelVehicle, type WheelVehicleDefinition, type VehicleDefinition } from "../shared/sim/vehicle.ts";
import { groundUnder } from "../shared/world/collide.ts";
import { jetRestY } from "../shared/world/jet.ts";
import { castWorld, HIT_NONE, rayHit } from "../shared/world/ray.ts";
import { StaticVehicleSolids, type SolidFrame } from "../shared/world/vehicle-solid.ts";
import { carShapes, vehicleSolidRadius } from "../shared/world/vehicle-shapes.ts";
import { bodyAlong, seaHere } from "../shared/world/water.ts";
import { shellsFor } from "./place.ts";
import { vehiclePlaceProblem, vehiclePlaceVisible } from "./vehicle-service.ts";
import type { ServerWorld } from "./world.ts";

interface Place { x: number; y: number; z: number }

export type VehicleRestFrame = VehicleFrame & SolidFrame;

const parking = new WeakMap<ServerWorld, StaticVehicleSolids>();

function wheelBlocked(world: ServerWorld, def: WheelVehicleDefinition, frame: VehicleRestFrame): boolean {
  let solids = parking.get(world);
  if (!solids) { solids = new StaticVehicleSolids(world); parking.set(world, solids); }
  return !!solids.blocked(frame, frame, carShapes(def.spec), undefined, false, 0);
}

export function vehicleRestFrame(world: ServerWorld, def: VehicleDefinition, x: number, y: number, z: number, yaw: number, fitGround = true): VehicleRestFrame {
  const upright = { x, y, z, yaw, pitch: 0, roll: 0, qx: 0, qy: Math.sin(yaw / 2), qz: 0, qw: Math.cos(yaw / 2) };
  if (!fitGround || !isWheelVehicle(def)) return upright;
  // Fit the ground under the authored axles. The chassis origin can be off-centre between them.
  const sn = Math.sin(yaw), cs = Math.cos(yaw);
  const height = (side: number, along: number) => world.hf.heightAt(x + cs * side + sn * along, z - sn * side + cs * along);
  const spec = def.spec, axles = spec.axles ?? [{ z: spec.wheelbase / 2, track: spec.track }, { z: -spec.wheelbase / 2, track: spec.track }];
  const tyres = axles.map(a => ({ ...a, left: height(-a.track / 2, a.z), right: height(a.track / 2, a.z) }));
  const front = tyres[0]!, rear = tyres.at(-1)!;
  const along = (front.left + front.right - rear.left - rear.right) / (2 * (front.z - rear.z));
  const cross = tyres.reduce((sum, a) => sum + (a.right - a.left) / a.track, 0) / tyres.length;
  const placedY = (front.left + front.right) / 2 - front.z * along;
  const normal = 1 / Math.hypot(cross, along, 1), travel = spec.suspensionTravel ?? .18;
  const onPlane = tyres.every(a => {
    const centre = placedY + a.z * along, rise = cross * a.track / 2;
    return Math.max(Math.abs(a.left - centre + rise), Math.abs(a.right - centre - rise)) * 4 < travel;
  });
  if (normal === 1 || normal < spec.minGroundNormal || !onPlane || Math.abs(placedY - y) >= travel) return upright;
  const roll = Math.atan(cross), pitch = Math.asin(along * normal);
  const q = new Float64Array(4);
  vehicleRotation({ x, y, z, yaw, pitch, roll }, q);
  const frame = { x, y: placedY, z, yaw, pitch, roll, qx: q[0]!, qy: q[1]!, qz: q[2]!, qw: q[3]! };
  return wheelBlocked(world, def, frame) ? upright : frame;
}

export function vehicleRestY(world: ServerWorld, def: VehicleDefinition, x: number, z: number, yaw: number, floor?: number): number {
  if (isBoatVehicle(def)) return boatRestY(def.spec, world.hf.waterAt(x, z));
  const ground = floor ?? groundUnder(world.hf, x, z, def.spec.halfWidth);
  return isJetVehicle(def) ? jetRestY(world, x, z, yaw, ground + 2, 8, def) : ground;
}

export function vehicleBallAim(world: ServerWorld, def: VehicleDefinition, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, yaw: number): Place | null {
  const reach = LOOSE_REACH + def.spec.halfLength;
  const hit = castWorld(world, ox, oy, oz, dx, dy, dz, reach);
  let t = hit === HIT_NONE ? reach : rayHit.t;
  const floor = hit !== HIT_NONE && rayHit.ny > .5 ? oy + dy * t : undefined;
  if (isBoatVehicle(def)) {
    if (dy >= 0) return null;
    const { hf } = world;
    const sea = (hf.seaLevel - oy) / dy;
    const lake = bodyAlong(hf.water, ox, oy, oz, dx, dy, dz, t);
    t = Math.min(lake, sea >= 0 && sea <= t && seaHere(hf.water, ox + dx * sea, oz + dz * sea) ? sea : Infinity);
    if (!Number.isFinite(t)) return null;
  } else if (hit !== HIT_NONE && floor === undefined) {
    t = Math.max(0, t - def.spec.halfLength);
  }
  const x = ox + dx * t, z = oz + dz * t;
  const y = vehicleRestY(world, def, x, z, yaw, floor);
  return Number.isFinite(y) ? { x, y, z } : null;
}

// The line to the middle can clear a shell while a bumper or rotor lies on its far side.
function hullAcrossShell(world: ServerWorld, thrower: number, eyeY: number, def: VehicleDefinition, frame: VehicleRestFrame): boolean {
  const { x, y, z } = frame;
  const fields = shellsFor(world, thrower, x, y, z, vehicleSolidRadius(def));
  if (!fields) return false;
  const parts = hullParts(0, 0, 0, 0, def), ents = world.ents;
  const rotation = new Float64Array(4), center = new Float64Array(3);
  vehicleRotation(frame, rotation);
  for (let i = 0; i < fields.n; i++) {
    const cx = fields.x[i]!, cy = fields.y[i]!, cz = fields.z[i]!, radius = fields.r[i]!;
    const outside = Math.hypot(ents.x[thrower]! - cx, eyeY - cy, ents.z[thrower]! - cz) >= radius;
    if (!(fields.flags[i]! & (outside ? FIELD_BAR_IN : FIELD_BAR_OUT))) continue;
    quatUnrotate(rotation, 0, cx - x, cy - y, cz - z, center, 0);
    const sx = center[0]!, sy = center[1]!, sz = center[2]!;
    for (const part of parts) {
      const horizontal = Math.hypot(part.x - sx, part.z - sz);
      if (outside) {
        const vertical = Math.max(part.y - sy, sy - part.y - part.height, 0);
        if (Math.hypot(Math.max(0, horizontal - part.radius), vertical) < radius) return true;
      } else {
        const vertical = Math.max(Math.abs(part.y - sy), Math.abs(part.y + part.height - sy));
        if (Math.hypot(horizontal + part.radius, vertical) > radius) return true;
      }
    }
  }
  return false;
}

// A throw can miss an edge by a little without moving the hull past what the survivor aimed at.
const OFFSETS = [[0, 0], [.6, 0], [.6, -.6], [.6, .6]] as const;

export function vehicleBallPlace(world: ServerWorld, thrower: number, def: VehicleDefinition, x: number, y: number, z: number, yaw: number): VehicleRestFrame | null {
  const { ents } = world, move = world.reg.move[ents.kind[thrower]!];
  if (!move || ![x, y, z, yaw].every(Number.isFinite)) return null;
  const ox = ents.x[thrower]!, oy = ents.y[thrower]! + stanceEye(move, ents.stance[thrower]!), oz = ents.z[thrower]!;
  const dx = x - ox, dz = z - oz, flat = Math.hypot(dx, dz);
  const fx = flat > .001 ? dx / flat : Math.sin(yaw), fz = flat > .001 ? dz / flat : Math.cos(yaw);
  for (const [nearer, side] of OFFSETS) {
    const px = x - fx * nearer + fz * side, pz = z - fz * nearer - fx * side;
    let floor = y;
    if (nearer && !isBoatVehicle(def)) {
      floor = castWorld(world, px, y + .5, pz, 0, -1, 0, 1) !== HIT_NONE && rayHit.ny > .5
        ? y + .5 - rayHit.t : groundUnder(world.hf, px, pz, def.spec.halfWidth);
    }
    const py = vehicleRestY(world, def, px, pz, yaw, floor);
    const vertical = Math.max(py - oy, oy - py - def.spec.height, 0);
    if (Math.hypot(px - ox, vertical, pz - oz) > LOOSE_REACH + def.spec.halfLength + .001) continue;
    if (!Number.isFinite(py) || (nearer && Math.abs(py - y) > .5)) continue;
    const frame = vehicleRestFrame(world, def, px, py, pz, yaw);
    if (!vehiclePlaceVisible(world, thrower, px, frame.y + def.spec.height * .5, pz) || hullAcrossShell(world, thrower, oy, def, frame)) continue;
    if (isWheelVehicle(def) && frame.pitch === 0 && frame.roll === 0 && wheelBlocked(world, def, frame)) continue;
    if (vehiclePlaceProblem(world, px, py, pz, yaw, def, -1, true, frame) === RESULT_OK) return frame;
  }
  return null;
}
