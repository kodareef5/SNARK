// The ordinary Body/snapshot/prediction path owns vehicle state too. No second simulation or player.
import type { CollisionWorld } from "../world/collide.ts";
import { BTN_BURST, BTN_JUMP, BTN_SPRINT, MODE_NONE, type Body, stepOut } from "./character.ts";
import { familyOf } from "./families.ts";
import { familyStep, flyRotor } from "./family-steps.ts";
import type { HelicopterInput } from "./helicopter.ts";
import type { RotorVehicleDefinition, VehicleDefinition, VehicleWorld, WheelVehicleDefinition } from "./vehicle.ts";
import { stepHitched } from "./vehicle-hitch.ts";
import { loadState, state, staticWorld, storeState, trailerState, vehicleStep } from "./vehicle-state.ts";
import { TICK_DT } from "../coords.ts";

export { vehicleStep } from "./vehicle-state.ts";

/** Empties the last step's report, so what one vehicle met is never read as another's. */
function clearStep(): void {
  vehicleStep.crash = undefined;
  vehicleStep.skateHurt = 0;
  stepOut.landSpeed = 0;
  vehicleStep.blocked = null; vehicleStep.impactSpeed = vehicleStep.landSpeed = vehicleStep.fuelUsed = 0; vehicleStep.rotorHit = vehicleStep.water = false;
  vehicleStep.propHit = vehicleStep.capsized = false; vehicleStep.immersion = vehicleStep.propellerImmersion = vehicleStep.planing = 0;
}

/**
 * Inputs use the ordinary signed bytes/buttons. Each family reads them its own way (families.ts). `yaw` and `pitch` are
 * the look the input holds, in 1/65536 turns: a jet's flight controls chase it.
 */
export function stepVehicleBody(w: CollisionWorld, b: Body, moveX: number, moveZ: number, buttons: number, def: VehicleDefinition, dt = TICK_DT, yaw = b.yaw, pilot = true, environment?: VehicleWorld, pitch = 0): void {
  if (dt !== TICK_DT) throw new Error("vehicles step at the shared fixed tick");
  clearStep();
  if (b.mode === MODE_NONE) { b.vx = b.vy = b.vz = 0; return; }
  const family = familyOf(def), step = family && familyStep(family);
  if (!step) throw new Error(`no vehicle family moves by ${String(def.movement)}`);
  // The shells it may not cross (shared/sim/field-set.ts) hold its hull after its own step.
  const fs = w.fields;
  fs?.begin(b);
  step(w, b, moveX, moveZ, buttons, def, pilot, environment, yaw, pitch);
  fs?.vehicle(b, def);
}

/**
 * A tractor and the trailer on its fifth wheel step together (vehicle-hitch.ts). The trailer's own step result is in
 * `trailerStep`. Both must be wheeled; the trailer is stepped with its towed spec.
 */
export const trailerStep: { impactSpeed: number; landSpeed: number; blocked: string | null } = { impactSpeed: 0, landSpeed: 0, blocked: null };
export function stepHitchedBodies(w: CollisionWorld, b: Body, moveX: number, moveZ: number, buttons: number, def: WheelVehicleDefinition, trailer: Body, trailerDef: WheelVehicleDefinition, pilot = true, environment?: VehicleWorld): void {
  clearStep();
  const world = staticWorld(w);
  const fs = w.fields;
  fs?.beginPair(b, trailer);
  loadState(state, b); loadState(trailerState, trailer);
  const [own, towed] = stepHitched(state, { throttle: moveZ / 127, steer: -moveX / 127, brake: 0, handbrake: (buttons & BTN_JUMP) !== 0, pilot,
    boost: (buttons & BTN_SPRINT) !== 0, burst: (buttons & BTN_BURST) !== 0 }, def.spec, trailerState, trailerDef.towed ?? trailerDef.spec, environment ?? world, world);
  Object.assign(vehicleStep, own);
  trailerStep.impactSpeed = towed.impactSpeed; trailerStep.landSpeed = towed.landSpeed; trailerStep.blocked = towed.blocked;
  stepOut.landSpeed = vehicleStep.landSpeed;
  storeState(b, state); storeState(trailer, trailerState);
  fs?.pair(b, def, trailer, trailerDef);
}

/** A rotor vehicle flown by analog commands rather than keys: an autopilot (shared/autopilot.ts). */
export function stepRotorBody(w: CollisionWorld, b: Body, input: HelicopterInput, def: RotorVehicleDefinition): void {
  clearStep();
  if (b.mode === MODE_NONE) { b.vx = b.vy = b.vz = 0; return; }
  const fs = w.fields;
  fs?.begin(b);
  flyRotor(w, b, input, def);
  fs?.vehicle(b, def);
  stepOut.landSpeed = vehicleStep.landSpeed;
}

export { packVehiclePose, unpackVehiclePitch, unpackVehicleRoll, unpackVehicleSteering, quantVehicleWheel, unpackVehicleWheel, packVehicleRide, unpackVehicleGroundPitch, unpackVehicleGroundRoll, unpackVehicleRideOffset, vehicleRideGrounded, packVehicleDrive, unpackVehicleGear, unpackVehicleRpm, unpackVehicleMissingPanels, unpackVehicleLightMode, vehicleShifting } from "./vehicle-words.ts";
export { vehicleDoor, withVehicleDoor } from "./vehicle-panels.ts";
