// How the eye meets a body the client sees, a vehicle by its hull, and what a seat is on. The use key's words at a
// vehicle come with the vehicles' code (vehicle-prompt.ts).

import type { Registry } from "../../shared/content/registry.ts";
import { rayVehicle, useVehicle } from "../../shared/sim/vehicle-frame.ts";
import { rayBox } from "../../shared/world/ray.ts";
import type { VehicleRenderPose } from "./render/characters.ts";
import type { Ridden } from "./seat-notice.ts";
import type { RemoteSample } from "./session.ts";
import { remoteVehiclePose } from "./vehicle-view.ts";

const pose: VehicleRenderPose = { pitch: 0, roll: 0, steering: 0, wheelAngle: 0 };

/**
 * How far along the look `d` (a unit direction from the eye at ox, oy, oz) remote body `i`, of scale `size`, is met, or
 * Infinity. With `use`, as the use key meets it: a boat by its whole hull. Else as a name tag or an order does: a boat by
 * its solid parts, so the crew in its open cockpit are seen.
 */
export function lookAt(reg: Registry, r: RemoteSample, i: number, ox: number, oy: number, oz: number, d: ArrayLike<number>, size: number, use = false): number {
  const kind = r.kind[i]!, hull = reg.vehicle[kind];
  if (hull) return (use ? useVehicle : rayVehicleLook)(hull, r.x[i]!, r.y[i]!, r.z[i]!, r.yaw[i]!, ox, oy, oz, d[0]!, d[1]!, d[2]!, remoteVehiclePose(r, i, pose));
  const radius = reg.bodyRadius[kind]! * size;
  return rayBox(ox, oy, oz, d[0]!, d[1]!, d[2]!, r.x[i]! - radius, r.y[i]!, r.z[i]! - radius,
    r.x[i]! + radius, r.y[i]! + reg.bodyHeight[kind]! * size, r.z[i]! + radius);
}
const rayVehicleLook: typeof useVehicle = (def, x, y, z, yaw, ox, oy, oz, dx, dy, dz, attitude) => rayVehicle(def, x, y, z, yaw, ox, oy, oz, dx, dy, dz, def.spec.height, attitude);

/** What a seat on remote body kind `kind` is on, for the words of a refusal, or null where it is no vehicle and has no saddle. */
export function riddenOf(reg: Registry, kind: number, saddled: boolean): Ridden | null {
  const def = reg.vehicle[kind];
  if (def) return def.movement === "rotor" || def.movement === "jet" ? "rotor" : def.movement === "boat" ? "boat" : "wheeled";
  return saddled ? "creature" : null;
}
