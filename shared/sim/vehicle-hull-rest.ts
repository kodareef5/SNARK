import { quatUnrotate } from "../math/quat.ts";
import { detCos, detSin, len3 } from "../math/scalar.ts";
import { vehicleRotation } from "./vehicle-frame.ts";
import type { VehicleSpec, VehicleState, VehicleWorld } from "./vehicle.ts";

const q = new Float64Array(4), normal = new Float64Array(3);

export function hullAtRest(s: VehicleState, p: VehicleSpec, w: VehicleWorld, still: boolean, parkedTyres: boolean): boolean {
  const support = w.contact(s, { ...s, y: s.y - .02, grounded: false }, p);
  if (!support || support.ny < .4) return false;
  vehicleRotation(s, q);
  quatUnrotate(q, 0, support.nx, support.ny, support.nz, normal, 0);
  const face = Math.max(Math.abs(normal[0]!), Math.abs(normal[1]!)) > .97;
  if (face && support.balanced && len3(support.nx, 0, support.nz) < support.ny * .45) return true;
  if (!still) return false;
  if (parkedTyres) return true;
  const sn = detSin(s.yaw), cs = detCos(s.yaw);
  return betweenFaces(s, p, w, sn, cs) || betweenFaces(s, p, w, cs, -sn);
}

function betweenFaces(s: VehicleState, p: VehicleSpec, w: VehicleWorld, x: number, z: number): boolean {
  const a = w.contact(s, { ...s, x: s.x - x * .035, z: s.z - z * .035 }, p);
  if (!a || a.nx * x + a.nz * z < .15) return false;
  const reason = a.reason;
  const b = w.contact(s, { ...s, x: s.x + x * .035, z: s.z + z * .035 }, p);
  return !!b && b.reason !== reason && b.nx * x + b.nz * z < -.15;
}
