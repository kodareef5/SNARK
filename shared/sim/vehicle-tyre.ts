// Front and rear grip left for cornering at full lateral demand, and the steering a driver can use at speed.
import { detAtan2, square } from "../math/scalar.ts";
import type { VehicleSpec } from "./vehicle.ts";

export interface VehicleTyreSpec {
  readonly frontTraction: number;
  readonly rearTraction: number;
  readonly frontAntiLock: number;
  readonly rearAntiLock: number;
  readonly peakSlip: number;
  readonly slideGrip: number;
  readonly steerAlign: number;
  readonly brakeHold: number;
  readonly steerSlack: number;
  readonly steerTime: number;
}

export const TYRE_RANGES = {
  frontTraction: [0, 1], rearTraction: [0, 1], frontAntiLock: [0, 1], rearAntiLock: [0, 1],
  peakSlip: [0, .35], slideGrip: [.5, 1], steerAlign: [0, 1],
  brakeHold: [.05, 8], steerSlack: [.1, 8], steerTime: [.025, 1],
} as const satisfies Record<keyof VehicleTyreSpec, readonly [number, number]>;

export function validateTyreSpec(t: VehicleTyreSpec): void {
  if (!t || Object.keys(t).some(k => !Object.hasOwn(TYRE_RANGES, k))) throw new Error("invalid car tyre fields");
  for (const k of Object.keys(TYRE_RANGES) as (keyof VehicleTyreSpec)[]) {
    const [lo, hi] = TYRE_RANGES[k];
    if (!Number.isFinite(t[k]) || t[k] < lo || t[k] > hi) throw new Error("invalid car tyre " + k);
  }
}

export function steerLock(p: VehicleSpec, forward: number, grip = 7, handbrake = false): number {
  const rack = p.maxSteer / (1 + square(Math.abs(forward) / (p.steerSpeed ?? 18)));
  if (!p.tyre || handbrake) return rack;
  const v = Math.max(1, Math.abs(forward)), corner = grip * (p.frontGrip ?? 1.08);
  const slip = corner / ((p.corneringStiffness ?? 7) * v);
  return Math.min(rack, detAtan2(p.wheelbase * corner, v * v) + p.tyre.steerSlack * slip);
}

/** Share of the longitudinal budget available when this much lateral force is requested. */
export function pedalGrip(lateralDemand: number, reserve: number): number {
  return Math.sqrt(1 - square(reserve * Math.min(1, Math.abs(lateralDemand))));
}

/** Side force rises smoothly to its peak and falls toward the sliding share beyond it. */
export function cornerForce(demand: number, side: number, along: number, grip: number, tyre: VehicleTyreSpec): number {
  const x = Math.min(Math.abs(demand) / Math.max(1, 1.5 * grip), Math.abs(side) / Math.max(.001, Math.abs(along) * tyre.peakSlip));
  const share = x <= 1 ? x * (1.5 - .5 * x * x) : tyre.slideGrip + (1 - tyre.slideGrip) / (1 + square(x - 1));
  return Math.sign(demand) * grip * share;
}
