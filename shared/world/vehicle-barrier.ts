// A short vertical obstacle at bumper height presents its own face to a fast car.
import type { VehicleSpec, VehicleState } from "../sim/vehicle.ts";
import type { Solid } from "./convex.ts";
import type { SolidContact } from "./vehicle-solid.ts";

export function barrierFace(hit: SolidContact, obstacle: Solid, car: Readonly<VehicleState>, spec: VehicleSpec): void {
  if (hit.ny < .4 || hit.y < car.y + spec.clearance + .04 || hit.y > car.y + spec.height * .45) return;
  const across = Math.sqrt(hit.nx * hit.nx + hit.nz * hit.nz);
  if (across < .1) return;
  for (let i = 0; i < obstacle.faces * 3; i += 3) {
    if (Math.abs(obstacle.face[i + 1]!) > .01) continue;
    const dot = (obstacle.face[i]! * hit.nx + obstacle.face[i + 2]! * hit.nz) / across;
    if (Math.abs(dot) < .98) continue;
    const nx = Math.sign(dot) * obstacle.face[i]!, nz = Math.sign(dot) * obstacle.face[i + 2]!;
    if (-(nx * car.vx + nz * car.vz) < 14) continue;
    let low = Infinity, high = -Infinity;
    for (let j = 0; j < obstacle.corners * 3; j += 3) {
      const position = obstacle.at[j]! * nx + obstacle.at[j + 2]! * nz;
      low = Math.min(low, position); high = Math.max(high, position);
    }
    if (high - low >= spec.wheelbase * .8 || Math.abs(hit.x * nx + hit.z * nz - high) > .08) continue;
    hit.nx = nx; hit.ny = 0; hit.nz = nz;
    return;
  }
}
