// How each family's body steps (families.ts holds what it is and what it meets). Apart from the families, so a page meets
// and draws vehicles before it has their steps (client/core/vehicle-load.ts). A family whose code comes later, the jet's,
// steps by its own row.

import { boatWorld } from "../world/boat.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { helicopterWorld } from "../world/helicopter.ts";
import { stepBoat } from "./boat.ts";
import { BTN_BURST, BTN_CROUCH, BTN_JUMP, BTN_MOD, BTN_PRIMARY, BTN_PRONE, BTN_SECONDARY, BTN_SPRINT, stepOut, type Body } from "./character.ts";
import type { VehicleFamily } from "./families.ts";
import { stepHelicopter, type HelicopterInput } from "./helicopter.ts";
import { stepSkateboard } from "./skateboard.ts";
import { isSkateboard, type BoatVehicleDefinition, type RotorVehicleDefinition, type VehicleDefinition, type VehicleWorld, type WheelVehicleDefinition } from "./vehicle.ts";
import { stepVehicle } from "./vehicle-chassis.ts";
import { loadState, state, staticWorld, storeState, vehicleStep } from "./vehicle-state.ts";

/**
 * One fixed tick of a body driven by `moveX`, `moveZ` and `buttons`, the ordinary signed bytes and buttons; each family
 * reads them its own way. `yaw` and `pitch` are the look the input holds, in 1/65536 turns, for a family that flies by
 * it. What happened is left in `vehicleStep` (vehicle-state.ts).
 */
export type FamilyStep = (w: CollisionWorld, b: Body, moveX: number, moveZ: number, buttons: number, def: VehicleDefinition, pilot: boolean, environment?: VehicleWorld, yaw?: number, pitch?: number) => void;

function stepWheeled(w: CollisionWorld, b: Body, moveX: number, moveZ: number, buttons: number, def: WheelVehicleDefinition, pilot: boolean, environment?: VehicleWorld): void {
  if (isSkateboard(def)) {
    vehicleStep.surface = "ground";
    stepSkateboard(w, b, moveX, moveZ, buttons, def.spec, pilot, vehicleStep, def.skate);
    return;
  }
  const world = staticWorld(w);
  loadState(state, b);
  Object.assign(vehicleStep, stepVehicle(state, { throttle: moveZ / 127, steer: -moveX / 127, brake: 0, handbrake: (buttons & BTN_JUMP) !== 0, pilot,
    boost: (buttons & BTN_SPRINT) !== 0, burst: (buttons & BTN_BURST) !== 0 }, def.spec, environment ?? world));
  stepOut.landSpeed = vehicleStep.landSpeed;
  storeState(b, state);
}

/** One tick of a rotor body under an order: a pilot's keys, or an autopilot's analog order. */
export function flyRotor(w: CollisionWorld, b: Body, input: HelicopterInput, def: RotorVehicleDefinition): void {
  loadState(state, b);
  state.rotorRpm = b.vehicleRotorRpm; state.rotorPhase = b.vehicleRotorPhase; state.collective = b.vehicleCollective;
  state.rotorCondition = b.vehicleRotorCondition;
  Object.assign(vehicleStep, stepHelicopter(state, input, def, helicopterWorld(w)));
  b.vehicleRotorRpm = state.rotorRpm; b.vehicleRotorPhase = state.rotorPhase; b.vehicleCollective = state.collective;
  b.vehicleRotorCondition = state.rotorCondition;
  storeState(b, state);
}

function stepRotor(w: CollisionWorld, b: Body, moveX: number, moveZ: number, buttons: number, def: RotorVehicleDefinition, pilot: boolean): void {
  flyRotor(w, b, {
    right: moveX / 127, forward: moveZ / 127, yaw: ((buttons & BTN_PRIMARY) !== 0 ? 1 : 0) - ((buttons & BTN_SECONDARY) !== 0 ? 1 : 0),
    climb: ((buttons & BTN_JUMP) !== 0 ? 1 : 0) - ((buttons & BTN_CROUCH) !== 0 ? 1 : 0),
    brake: (buttons & BTN_PRONE) !== 0, cruise: (buttons & BTN_SPRINT) !== 0, direct: (buttons & BTN_MOD) !== 0, pilot,
  }, def);
  stepOut.landSpeed = vehicleStep.landSpeed;
}

function stepBoatBody(w: CollisionWorld, b: Body, moveX: number, moveZ: number, buttons: number, def: BoatVehicleDefinition, pilot: boolean): void {
  loadState(state, b);
  Object.assign(vehicleStep, stepBoat(state, {
    throttle: moveZ / 127 * ((buttons & BTN_SPRINT) !== 0 ? .25 : 1), steer: -moveX / 127,
    neutral: (buttons & BTN_JUMP) !== 0, pilot,
  }, def, boatWorld(w)));
  stepOut.landSpeed = vehicleStep.landSpeed;
  storeState(b, state);
}

/** By family name. A family only ever gets definitions its `is` accepts. */
const STEPS: Readonly<Record<string, FamilyStep>> = {
  wheeled: stepWheeled as FamilyStep,
  rotor: stepRotor as FamilyStep,
  boat: stepBoatBody as FamilyStep,
};

/** How a body of `family` steps; undefined for none. */
export const familyStep = (family: VehicleFamily): FamilyStep | undefined => STEPS[family.name] ?? family.step;
