// A boat's and a rotor craft's state as they are set down, and where a boat floats at rest: what placing one asks
// (shared/world/boat.ts, helicopter.ts) without their steps.
import { clamp, detCos, detSin } from "../math/scalar.ts";
import type { BoatState } from "./boat.ts";
import type { HelicopterState } from "./helicopter.ts";
import type { BoatSpec, HelicopterSpec } from "./vehicle.ts";
import { validateBoatSpec, validateHelicopterSpec } from "./vehicle-checks.ts";

export function boatRestY(p: BoatSpec, water: number, payloadMass = 0): number {
  if (!Number.isFinite(water) || !Number.isFinite(payloadMass) || payloadMass < 0 || p.mass + payloadMass >= p.displacement) return -Infinity;
  let low = -p.height - p.buoyancyHeight, high = p.height + p.buoyancyHeight;
  for (let i = 0; i < 32; i++) {
    const y = (low + high) / 2;
    const volume = p.buoyancyPoints.reduce((sum, b) => sum + b.weight * clamp((-y - b.at[1]) / p.buoyancyHeight + .5, 0, 1), 0);
    if (volume * p.displacement > p.mass + payloadMass) low = y; else high = y;
  }
  return water + (low + high) / 2;
}
export function createBoat(p: BoatSpec, x: number, y: number, z: number, yaw = 0, fuel = p.fuelCapacity): BoatState {
  validateBoatSpec(p);
  if (![x, y, z, yaw, fuel].every(Number.isFinite) || fuel < 0 || fuel > p.fuelCapacity) throw new Error("invalid boat state");
  return { x, y, z, yaw, pitch: 0, roll: 0, qx: 0, qy: detSin(yaw / 2), qz: 0, qw: detCos(yaw / 2),
    vx: 0, vy: 0, vz: 0, grounded: false, yawRate: 0, pitchRate: 0, rollRate: 0, groundPitch: 0, groundRoll: 0,
    rideOffset: 0, rideVelocity: 0, steering: 0, wheelAngle: 0, fuel, gear: 0, engineRpm: 0, shiftTime: 0,
    payloadMass: 0, engineCondition: 1, engineOn: false, hullCondition: 1, flooding: 0 };
}

export function createHelicopter(p: HelicopterSpec, x: number, y: number, z: number, yaw = 0, fuel = p.fuelCapacity): HelicopterState {
  validateHelicopterSpec(p);
  if (![x, y, z, yaw, fuel].every(Number.isFinite) || fuel < 0 || fuel > p.fuelCapacity) throw new Error("invalid helicopter state");
  return { x, y, z, yaw, pitch: 0, roll: 0, qx: 0, qy: detSin(yaw / 2), qz: 0, qw: detCos(yaw / 2),
    vx: 0, vy: 0, vz: 0, grounded: true, yawRate: 0, pitchRate: 0, rollRate: 0,
    groundPitch: 0, groundRoll: 0, rideOffset: 0, rideVelocity: 0, steering: 0, wheelAngle: 0, fuel,
    gear: 0, engineRpm: 0, shiftTime: 0, payloadMass: 0, rotorRpm: 0, rotorPhase: 0,
    engineCondition: 1, rotorCondition: 1, engineOn: false, collective: 0 };
}
