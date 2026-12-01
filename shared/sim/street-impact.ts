// A road car spends energy at the actual contact point. The caller decides what the struck piece becomes.
import { applyVehicleImpulse, vehicleMassProperties, vehiclePointInverseMass, vehiclePointVelocity } from "./vehicle-rigid.ts";
import type { VehicleContact, VehicleSpec, VehicleState } from "./vehicle.ts";

const point = new Float64Array(3);
export function spendImpact(state: VehicleState, spec: VehicleSpec, hit: VehicleContact, breakFor: (energy: number) => number): number | null {
  if (hit.x === undefined || hit.y === undefined || hit.z === undefined) return null;
  vehiclePointVelocity(state, spec, hit.x, hit.y, hit.z, point);
  const closing = -(point[0]! * hit.nx + point[1]! * hit.ny + point[2]! * hit.nz);
  if (closing < 3) return null;
  const inverseMass = vehiclePointInverseMass(state, spec, hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz);
  const mass = vehicleMassProperties(spec, state).mass, curb = mass - Math.max(0, state.payloadMass);
  const usable = curb + Math.min(Math.max(0, state.payloadMass), curb * .5);
  const energy = .5 * closing * closing / (inverseMass * mass / usable), work = breakFor(energy);
  if (!(work > 0 && work <= energy)) return null;
  const after = closing * Math.sqrt(Math.max(0, (1 - work / energy) * (1 - .12)));
  const impulse = (closing - after) / inverseMass;
  applyVehicleImpulse(state, spec, hit.x, hit.y, hit.z, hit.nx * impulse, hit.ny * impulse, hit.nz * impulse);
  return Math.sqrt(Math.max(0, closing * closing - after * after));
}
