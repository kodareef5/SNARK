// A helicopter's autopilot: from where it should be to the cyclic, collective and pedals of the rotor model. The freight
// carrier, Cast's pilots and the agent fly by it. Its parts are shared/flight/heli-autopilot.ts, which the helicopter's
// pilot flies by too.
import type { Body } from "./sim/character.ts";
import type { HelicopterInput } from "./sim/helicopter.ts";
import type { HelicopterSpec } from "./sim/vehicle.ts";
import { rotorAutopilot, type CarrierGoal } from "./flight/heli-autopilot.ts";

export type { CarrierGoal };

/** Commands that bring the aircraft to the goal and hold it there: brake in time, bank into turns, settle level. */
export function autopilot(b: Body, p: HelicopterSpec, goal: CarrierGoal, out: HelicopterInput): HelicopterInput {
  return rotorAutopilot(b.x, b.y, b.z, b.vx, b.vz, b.vehicleYaw, b.vehicleYawRate, p, goal, out);
}
