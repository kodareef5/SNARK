// The vehicles' code (vehicle-late.ts) comes after the first frame: the own vehicle's step and prediction
// (vehicle-drive.ts), the riders' seats and poses (vehicle-ride.ts), and the dash, placement and air support
// (vehicle-dash.ts). It is asked for on the app's second frame, and at once, before the first frame is drawn, when the
// own body sits in a seat or saddle or is driven. Until it comes, other players' vehicles are drawn as their snapshots
// have them, a rider sits plain, no dash is drawn, and the own vehicle is drawn as the server tells it, not predicted.

import type { Registry } from "../../shared/content/registry.ts";
import type { stepVehicleBody, vehicleStep } from "../../shared/sim/vehicle-body.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { NodeField } from "../../shared/world/nodes.ts";
import type { VehiclePrediction } from "./vehicle-prediction.ts";
import type { PredictedTrees } from "./vehicle-trees.ts";

/** Whether the vehicles' code has come. */
export const VEHICLES: { here: boolean } = { here: false };

/** Whether the own body wants the vehicles' code to be drawn and moved: it sits in a seat or saddle, drives, or is a vehicle. */
export const seatedOrDriving = (seat: number, driving: number, vehicle: boolean): boolean => seat !== 0 || driving >= 0 || vehicle;

let asked: Promise<unknown> | null = null;

/** The vehicles' code, fetched once. A fetch that fails may be asked again. */
export function askVehicles(): Promise<unknown> {
  return (asked ??= import("./vehicle-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

/**
 * Whether a frame waits for the vehicles' code. It is asked for once a world frame is drawn, and before the first while
 * the own body is seated, which that frame waits for.
 */
export function waitForVehicles(worldFrames: number, seated: boolean, ask: () => Promise<unknown> = askVehicles): boolean {
  if (VEHICLES.here || (!seated && worldFrames === 0)) return false;
  ask().catch(() => {});
  return seated && worldFrames === 0;
}

/** What the session drives its own vehicle with (vehicle-drive.ts). */
export interface DriveCode {
  readonly step: typeof stepVehicleBody;
  /** What the last step met. */
  readonly report: typeof vehicleStep;
  trees(world: CollisionWorld, reg: Registry, field: NodeField | null): PredictedTrees;
  prediction(world: CollisionWorld, reg: Registry, trees: () => PredictedTrees, own: PredictedTrees): VehiclePrediction;
}

/** The own vehicle's step and prediction, once the vehicles' code has come. */
export const DRIVE_CODE: { code: DriveCode | null } = { code: null };
