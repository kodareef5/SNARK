import { quatUnrotate } from "../shared/math/quat.ts";
import { RESULT_OK } from "../shared/net/protocol.ts";
import { LOOSE_REACH } from "../shared/sim/balls.ts";
import { boatRestY } from "../shared/sim/boat.ts";
import { FIELD_BAR_IN, FIELD_BAR_OUT } from "../shared/sim/field-flags.ts";
import { WET_SKIN } from "../shared/sim/fields.ts";
import { vehicleRotation, type VehicleFrame } from "../shared/sim/vehicle-frame.ts";
import { familyOf } from "../shared/sim/families.ts";
import type { Solid } from "../shared/world/convex.ts";
import { stanceEye } from "../shared/sim/character.ts";
import { isBoatVehicle, isJetVehicle, isWheelVehicle, type VehicleDefinition } from "../shared/sim/vehicle.ts";
import { groundUnder } from "../shared/world/collide.ts";
import { jetRestY } from "../shared/world/jet.ts";
import { castWorld, HIT_NONE, rayHit } from "../shared/world/ray.ts";
import type { SolidFrame } from "../shared/world/vehicle-solid.ts";
import { vehicleSolidRadius } from "../shared/world/vehicle-shapes.ts";
import { bodyAlong, seaHere } from "../shared/world/water.ts";
import { shellsFor } from "./place.ts";
import { vehiclePlaceProblem, vehiclePlaceVisible, wheelBlocked } from "./vehicle-service.ts";
import type { ServerWorld } from "./world.ts";

interface Place { x: number; y: number; z: number }

export type VehicleRestFrame = VehicleFrame & SolidFrame;

export function vehicleRestFrame(world: ServerWorld, def: VehicleDefinition, x: number, y: number, z: number, yaw: number, fitGround = true): VehicleRestFrame {
  const upright = { x, y, z, yaw, pitch: 0, roll: 0, qx: 0, qy: Math.sin(yaw / 2), qz: 0, qw: Math.cos(yaw / 2) };
  if (!fitGround || !isWheelVehicle(def)) return upright;
  // Fit the ground under the authored axles. The chassis origin can be off-centre between them.
  const sn = Math.sin(yaw), cs = Math.cos(yaw);
  const support = { hf: world.hf, structs: world.structs }, deck = y - world.hf.heightAt(x, z) > .2;
  const height = (side: number, along: number) => {
    const px = x + cs * side + sn * along, pz = z - sn * side + cs * along;
    if (deck && castWorld(support, px, y + .5, pz, 0, -1, 0, 1) !== HIT_NONE && rayHit.ny >= def.spec.minGroundNormal) return y + .5 - rayHit.t;
    return world.hf.heightAt(px, pz);
  };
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
    // A dry shell opens the water there: no boat floats in its hole.
    const top = oy + dy * t - WET_SKIN;
    if (hf.waterTop(ox + dx * t, top, oz + dz * t) <= top) return null;
  } else if (hit !== HIT_NONE && floor === undefined) {
    t = Math.max(0, t - def.spec.halfLength);
  }
  const x = ox + dx * t, z = oz + dz * t;
  const y = vehicleRestY(world, def, x, z, yaw, floor);
  return Number.isFinite(y) ? { x, y, z } : null;
}

/** The nearest point of a convex solid lies on a face, an edge or a corner. */
function sphereMeets(solid: Solid, x: number, y: number, z: number, radius: number): boolean {
  const { at, face, corners } = solid, end = 3 * corners, planes: number[] = [];
  let gap = -Infinity, px = x, py = y, pz = z;
  for (let i = 0; i < 3 * solid.faces; i += 3) {
    const nx = face[i]!, ny = face[i + 1]!, nz = face[i + 2]!;
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j < end; j += 3) {
      const d = nx * at[j]! + ny * at[j + 1]! + nz * at[j + 2]!;
      lo = Math.min(lo, d); hi = Math.max(hi, d);
    }
    const h = nx * x + ny * y + nz * z, offset = h < lo ? h - lo : Math.max(0, h - hi);
    if (Math.abs(offset) >= radius) return false;
    if (Math.abs(offset) > gap) {
      gap = Math.abs(offset);
      px = x - nx * offset; py = y - ny * offset; pz = z - nz * offset;
    }
    planes.push(lo, hi);
  }
  if (gap === 0) return true;
  let onFace = true;
  for (let i = 0; i < solid.faces; i++) {
    const d = px * face[3 * i]! + py * face[3 * i + 1]! + pz * face[3 * i + 2]!;
    if (d < planes[i * 2]! - 1e-8 || d > planes[i * 2 + 1]! + 1e-8) { onFace = false; break; }
  }
  if (onFace) return true;
  // The chords include every edge and stay inside the solid.
  for (let i = 0; i < end; i += 3) for (let j = i + 3; j < end; j += 3) {
    const dx = at[j]! - at[i]!, dy = at[j + 1]! - at[i + 1]!, dz = at[j + 2]! - at[i + 2]!;
    const vx = x - at[i]!, vy = y - at[i + 1]!, vz = z - at[i + 2]!;
    const t = Math.max(0, Math.min(1, (vx * dx + vy * dy + vz * dz) / (dx * dx + dy * dy + dz * dz || 1)));
    if (Math.hypot(vx - t * dx, vy - t * dy, vz - t * dz) < radius) return true;
  }
  return false;
}

function hullAcrossShell(world: ServerWorld, thrower: number, source: Place & { team: number }, def: VehicleDefinition, frame: VehicleRestFrame): boolean {
  const reach = vehicleSolidRadius(def), { x, y, z } = frame;
  const fields = thrower >= 0 ? shellsFor(world, thrower, x, y, z, reach) : world.shells?.gather(x, y, z, reach, world.tick, source.team);
  if (!fields?.n) return false;
  const family = familyOf(def)!, mounts = family.mounts(def, frame), center = new Float64Array(3);
  for (let i = 0; i < fields.n; i++) {
    const cx = fields.x[i]!, cy = fields.y[i]!, cz = fields.z[i]!, radius = fields.r[i]!;
    const outside = Math.hypot(source.x - cx, source.y - cy, source.z - cz) >= radius;
    if (!(fields.flags[i]! & (outside ? FIELD_BAR_IN : FIELD_BAR_OUT))) continue;
    for (const part of family.parts(def)) {
      const p = part.joint === undefined ? frame : mounts![part.joint]!;
      quatUnrotate([p.qx, p.qy, p.qz, p.qw], 0, cx - p.x, cy - p.y, cz - p.z, center, 0);
      const sx = center[0]!, sy = center[1]!, sz = center[2]!, { at, corners } = part.solid;
      if (outside) {
        if (sphereMeets(part.solid, sx, sy, sz, radius)) return true;
      } else for (let k = 0; k < corners * 3; k += 3) {
        if (Math.hypot(at[k]! - sx, at[k + 1]! - sy, at[k + 2]! - sz) > radius) return true;
      }
    }
  }
  return false;
}

// A throw can miss an edge by a little without moving the hull past what the survivor aimed at.
const OFFSETS = [[0, 0], [.6, 0], [.6, -.6], [.6, .6]] as const;

export function vehicleBallPlace(world: ServerWorld, thrower: number, def: VehicleDefinition, x: number, y: number, z: number, yaw: number, orphanTeam?: number): VehicleRestFrame | null {
  const { ents } = world, move = world.reg.move[ents.kind[thrower]!];
  if ((!move && orphanTeam === undefined) || ![x, y, z, yaw].every(Number.isFinite)) return null;
  const ox = move ? ents.x[thrower]! : x, oz = move ? ents.z[thrower]! : z;
  const oy = move ? ents.y[thrower]! + stanceEye(move, ents.stance[thrower]!) : y + def.spec.height / 2;
  const source = { x: ox, y: oy, z: oz, team: orphanTeam ?? ents.team[thrower]! };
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
    if (!vehiclePlaceVisible(world, thrower, px, frame.y + def.spec.height * .5, pz, move ? undefined : source)) continue;
    if (hullAcrossShell(world, thrower, source, def, frame)) continue;
    if (vehiclePlaceProblem(world, px, py, pz, yaw, def, -1, true, frame) === RESULT_OK) return frame;
  }
  return null;
}
