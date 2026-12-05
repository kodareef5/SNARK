// The vehicles' code (vehicle-late.ts) comes after the first frame: the own vehicle's step and prediction
// (vehicle-drive.ts), the riders' seats and poses (vehicle-ride.ts), and the dash, placement and air support
// (vehicle-dash.ts). It is asked for on the app's second frame, and at once, before the first frame is drawn, when the
// own body sits in a seat or saddle or is driven. Until it comes, other players' vehicles are drawn as their snapshots
// have them, a rider sits plain, no dash is drawn, and the own vehicle is drawn as the server tells it, not predicted.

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
