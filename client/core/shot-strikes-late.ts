// The late game wiring for shot and harvest impacts.

import type { AppFrame } from "./frame.ts";
import type { Shots } from "./shots.ts";
import { SOURCE_VEHICLE } from "./emitters.ts";
import { NodeShakes } from "./node-shakes-late.ts";
import { Impacts, type StrikeView } from "./impacts-late.ts";
import { VehicleEmitter, vehicleRounds } from "./vehicle-emitter.ts";

export { Impacts as ShotStrikes, STRIKES_A_FRAME, STRIKES_A_SECOND, STRIKE_PARTICLES } from "./impacts-late.ts";

/** From now on the strikes of `shots` are drawn among the scene's details, and a vehicle's gun is placed as it is drawn. */
export function strikes(f: AppFrame, shots: Shots): Impacts {
  const view: StrikeView = {
    get details() { return f.scene.details; },
    get tier() { return f.scene.assets.tier; },
    get world() { return f.world; },
    cam: f.cam,
  };
  const drawn = new Impacts(shots.reg, view, (kind) => shots.tekImpacts.accepts(kind));
  f.scene.nodeShakes = new NodeShakes(shots.reg, f.world, f.scene.batches);
  shots.onStrike = drawn.tell;
  shots.emitFrom(SOURCE_VEHICLE, new VehicleEmitter(f), vehicleRounds(shots.reg));
  return drawn;
}
