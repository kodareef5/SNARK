import { expect, test } from "bun:test";
import { ROAD_FLEET } from "../../content/vehicles/road-fleet.ts";
import { isWheelVehicle } from "../../shared/sim/vehicle.ts";
import { handlingRow } from "../../tools/vehicles/lab.ts";

test("road cars steer under braking and complete both reversing turns", () => {
  for (const species of ROAD_FLEET) {
    const v = species.vehicle;
    if (!v || !isWheelVehicle(v) || !v.spec.tyre) continue;
    const row = handlingRow(v.spec);
    expect(row.shiftStep, v.id).not.toBeNull();
    expect(row.brakeSide, v.id).toBeGreaterThan(1);
    expect(row.brakeYaw, v.id).toBeGreaterThan(0);
    expect(row.powerSlip, v.id).toBeLessThan(25);
    expect(row.jTurnSeconds, v.id).toBeGreaterThan(0);
    expect(row.handSeconds, v.id).toBeGreaterThan(0);
    expect(row.handSeconds, v.id).toBeLessThan(3);
    if (v.spec.tyre.peakSlip) {
      const linear = handlingRow({ ...v.spec, tyre: { ...v.spec.tyre, peakSlip: 0, steerAlign: 0 } });
      expect(row.tap, v.id).toBeLessThan(linear.tap);
      expect(row.responseMs, v.id).toBeLessThanOrEqual(linear.responseMs);
      expect(row.slalom, v.id).toBeGreaterThanOrEqual(linear.slalom);
      expect(row.recoverSeconds, v.id).toBeLessThanOrEqual(linear.recoverSeconds);
    }
  }
});
