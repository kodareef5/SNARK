// Unilateral normal constraints for a wheel chassis touching several fixed surfaces in one substep.
import { applyVehicleImpulse, vehiclePointInverseMass, vehiclePointVelocity, type VehicleRigidSpec } from "./vehicle-rigid.ts";
import type { VehicleContact, VehicleState } from "./vehicle.ts";

export class CarContactManifold {
  count = 0;
  private readonly rows = new Float64Array(16 * 7);
  private readonly velocity = new Float64Array(3);

  meet(s: VehicleState, p: VehicleRigidSpec, hit: VehicleContact, points: Float64Array, count: number): void {
    const previous = this.count, rows = this.rows;
    for (let i = 0; i < count && this.count < 16; i++) {
      const row = this.count++ * 7;
      const x = points[3 * i]!, y = points[3 * i + 1]!, z = points[3 * i + 2]!;
      rows[row] = x; rows[row + 1] = y; rows[row + 2] = z;
      rows[row + 3] = hit.nx; rows[row + 4] = hit.ny; rows[row + 5] = hit.nz;
      rows[row + 6] = vehiclePointInverseMass(s, p, x, y, z, hit.nx, hit.ny, hit.nz);
    }
    if (!previous) return;
    for (let pass = 0; pass < 12; pass++) {
      let worst = 0;
      for (let k = 0; k < this.count; k++) {
        const row = (pass % 2 ? this.count - 1 - k : k) * 7;
        const x = rows[row]!, y = rows[row + 1]!, z = rows[row + 2]!;
        const nx = rows[row + 3]!, ny = rows[row + 4]!, nz = rows[row + 5]!;
        vehiclePointVelocity(s, p, x, y, z, this.velocity);
        const closing = -(this.velocity[0]! * nx + this.velocity[1]! * ny + this.velocity[2]! * nz);
        if (closing <= .000001) continue;
        worst = Math.max(worst, closing);
        const impulse = closing / rows[row + 6]!;
        applyVehicleImpulse(s, p, x, y, z, impulse * nx, impulse * ny, impulse * nz);
      }
      if (worst < .0001) break;
    }
  }
}
