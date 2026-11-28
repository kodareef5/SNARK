// The ordinary Body/snapshot/prediction path owns vehicle state too. No second simulation or player.
import type { Registry } from "../content/registry.ts";
import { TAU, clamp } from "../math/scalar.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { BTN_BURST, BTN_JUMP, BTN_SPRINT, Body, MODE_NONE, stepOut } from "./character.ts";
import { familyOf } from "./families.ts";
import { ROTOR } from "./families/rotor.ts";
import type { HelicopterInput } from "./helicopter.ts";
import type { RotorVehicleDefinition, VehicleDefinition, VehicleWorld, WheelVehicleDefinition } from "./vehicle.ts";
import { stepHitched } from "./vehicle-hitch.ts";
import { loadState, state, staticWorld, storeState, trailerState, vehicleStep } from "./vehicle-state.ts";
import { TICK_DT } from "../coords.ts";
import { fieldHullBars, fieldHullPush, fieldOut, fieldSlide, type FieldSet } from "./field-set.ts";

export { vehicleStep } from "./vehicle-state.ts";

/** Empties the last step's report, so what one vehicle met is never read as another's. */
function clearStep(): void {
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
  const family = familyOf(def);
  if (!family) throw new Error(`no vehicle family moves by ${String(def.movement)}`);
  const x0 = b.x, y0 = b.y, z0 = b.z, q0 = [b.vehicleQx, b.vehicleQy, b.vehicleQz, b.vehicleQw];
  family.step(w, b, moveX, moveZ, buttons, def, pilot, environment, yaw, pitch);
  if (w.fields) fieldHull(w.fields, b, def, x0, y0, z0, q0);
}

/** The metres from a vehicle's middle its hull reaches: what the shells it meets are gathered within. */
export function hullReach(def: VehicleDefinition): number {
  const spec = def.spec as { halfWidth?: number; halfLength?: number; height?: number };
  return Math.max(spec.halfWidth ?? 1, spec.halfLength ?? 1, (spec.height ?? 2) * 0.5);
}

/** The hull's capsule: its radius, and the half length of its line along the vehicle's way. */
export function hullShape(def: VehicleDefinition): { r: number; half: number } {
  const spec = def.spec as { halfWidth?: number; halfLength?: number };
  const r = spec.halfWidth ?? 1, l = spec.halfLength ?? 1;
  return { r, half: l > r ? l - r : 0 };
}

/** The unit way a vehicle's quaternion points its length. */
function ahead(qx: number, qy: number, qz: number, qw: number, out: number[]): void {
  out[0] = 2 * (qx * qz + qw * qy);
  out[1] = 2 * (qy * qz - qw * qx);
  out[2] = 1 - 2 * (qx * qx + qy * qy);
}
const way0 = [0, 0, 1], way1 = [0, 0, 1];
/** A tractor and its trailer as they began a step, to hold the pair. */
const held2: [Body, Body] = [new Body(), new Body()];

const reaches = new WeakMap<Registry, Float32Array>();
/**
 * The metres about a body of `kind` its step gathers shells within, as its own radius: a vehicle's hull, and a tractor's
 * the longest trailer it may tow besides. Server and client ask the same.
 */
export function fieldRadiusOf(reg: Registry, kind: number): number {
  let r = reaches.get(reg);
  if (!r) {
    let trailer = 0;
    for (const def of reg.vehicle) if (def && (def.spec as { kingpin?: unknown }).kingpin) trailer = Math.max(trailer, 2 * hullReach(def) + 2);
    r = Float32Array.from(reg.bodyRadius, (radius, k) => {
      const def = reg.vehicle[k];
      if (!def) return radius;
      return Math.max(radius, hullReach(def) + ((def.spec as { fifthWheel?: unknown }).fifthWheel ? trailer : 0));
    });
    reaches.set(reg, r);
  }
  return r[kind]!;
}

/**
 * A vehicle meets a shell it may not cross as a capsule along its length, as wide as its half width: set back on the
 * shell, losing its speed into it. True where it was held, at the shell or where it began.
 */
function fieldHull(fs: FieldSet, b: Body, def: VehicleDefinition, x0: number, y0: number, z0: number, q0: readonly number[]): boolean {
  const { r, half } = hullShape(def);
  ahead(q0[0]!, q0[1]!, q0[2]!, q0[3]!, way0);
  ahead(b.vehicleQx, b.vehicleQy, b.vehicleQz, b.vehicleQw, way1);
  const [f0x, f0y, f0z, f1x, f1y, f1z] = [way0[0]! * half, way0[1]! * half, way0[2]! * half, way1[0]! * half, way1[1]! * half, way1[2]! * half];
  if (!fieldHullBars(fs, x0 - f0x, y0 - f0y, z0 - f0z, x0 + f0x, y0 + f0y, z0 + f0z, b.x - f1x, b.y - f1y, b.z - f1z, b.x + f1x, b.y + f1y, b.z + f1z, r)) return false;
  fieldHullPush(fs, x0 - f0x, y0 - f0y, z0 - f0z, x0 + f0x, y0 + f0y, z0 + f0z, b.x - f1x, b.y - f1y, b.z - f1z, b.x + f1x, b.y + f1y, b.z + f1z, r);
  const [mx, my, mz] = [fieldOut.x, fieldOut.y, fieldOut.z];
  const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const [nx, ny, nz] = [b.x + mx, b.y + my, b.z + mz];
  if (fieldHullBars(fs, x0 - f0x, y0 - f0y, z0 - f0z, x0 + f0x, y0 + f0y, z0 + f0z, nx - f1x, ny - f1y, nz - f1z, nx + f1x, ny + f1y, nz + f1z, r)) {
    [b.x, b.y, b.z] = [x0, y0, z0];
    b.vx = b.vy = b.vz = 0;
  } else {
    fieldSlide(b.vx, b.vy, b.vz);
    b.x = Math.fround(nx);
    b.y = Math.fround(ny);
    b.z = Math.fround(nz);
    b.vx = Math.fround(fieldOut.vx);
    b.vy = Math.fround(fieldOut.vy);
    b.vz = Math.fround(fieldOut.vz);
  }
  const lost = speed - Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  vehicleStep.blocked = "field";
  if (lost > vehicleStep.impactSpeed) vehicleStep.impactSpeed = lost;
  return true;
}

/**
 * A tractor and the trailer on its fifth wheel step together (vehicle-hitch.ts). The trailer's own step result is in
 * `trailerStep`. Both must be wheeled; the trailer is stepped with its towed spec.
 */
export const trailerStep: { impactSpeed: number; landSpeed: number; blocked: string | null } = { impactSpeed: 0, landSpeed: 0, blocked: null };
export function stepHitchedBodies(w: CollisionWorld, b: Body, moveX: number, moveZ: number, buttons: number, def: WheelVehicleDefinition, trailer: Body, trailerDef: WheelVehicleDefinition, pilot = true, environment?: VehicleWorld): void {
  clearStep();
  const world = staticWorld(w);
  const [x0, y0, z0, tx, ty, tz] = [b.x, b.y, b.z, trailer.x, trailer.y, trailer.z];
  const q0 = [b.vehicleQx, b.vehicleQy, b.vehicleQz, b.vehicleQw], tq0 = [trailer.vehicleQx, trailer.vehicleQy, trailer.vehicleQz, trailer.vehicleQw];
  const hold = w.fields ? held2 : null;
  if (hold) {
    hold[0].copy(b);
    hold[1].copy(trailer);
  }
  loadState(state, b); loadState(trailerState, trailer);
  const [own, towed] = stepHitched(state, { throttle: moveZ / 127, steer: -moveX / 127, brake: 0, handbrake: (buttons & BTN_JUMP) !== 0, pilot,
    boost: (buttons & BTN_SPRINT) !== 0, burst: (buttons & BTN_BURST) !== 0 }, def.spec, trailerState, trailerDef.towed ?? trailerDef.spec, environment ?? world, world);
  Object.assign(vehicleStep, own);
  trailerStep.impactSpeed = towed.impactSpeed; trailerStep.landSpeed = towed.landSpeed; trailerStep.blocked = towed.blocked;
  stepOut.landSpeed = vehicleStep.landSpeed;
  storeState(b, state); storeState(trailer, trailerState);
  if (w.fields && hold) {
    // The pair is held as one: a trailer that may not go on holds its tractor where both began.
    fieldHull(w.fields, b, def, x0, y0, z0, q0);
    if (fieldHull(w.fields, trailer, trailerDef, tx, ty, tz, tq0)) {
      b.copy(hold[0]);
      trailer.copy(hold[1]);
      b.vx = b.vy = b.vz = trailer.vx = trailer.vy = trailer.vz = 0;
      vehicleStep.blocked = "field";
    }
  }
}

/** A rotor vehicle flown by analog commands rather than keys: an autopilot (shared/autopilot.ts). */
export function stepRotorBody(w: CollisionWorld, b: Body, input: HelicopterInput, def: RotorVehicleDefinition): void {
  clearStep();
  if (b.mode === MODE_NONE) { b.vx = b.vy = b.vz = 0; return; }
  const x0 = b.x, y0 = b.y, z0 = b.z, q0 = [b.vehicleQx, b.vehicleQy, b.vehicleQz, b.vehicleQw];
  ROTOR.fly(w, b, input, def);
  if (w.fields) fieldHull(w.fields, b, def, x0, y0, z0, q0);
  stepOut.landSpeed = vehicleStep.landSpeed;
}

// Remote presentation: one active bit, three signed 10-bit angles, plus a separate 16-bit wheel angle.
const ANGLE = 511 / (TAU / 4);
const angle = (n: number): number => Math.round(clamp(n, -TAU / 4, TAU / 4) * ANGLE) & 1023;
const unpack = (n: number): number => ((n & 512) ? (n & 1023) - 1024 : n & 1023) / ANGLE;
export function packVehiclePose(pitch: number, roll: number, steering: number): number { return (0x80000000 | angle(pitch) | (angle(roll) << 10) | (angle(steering) << 20)) >>> 0; }
export const unpackVehiclePitch = (n: number): number => unpack(n);
export const unpackVehicleRoll = (n: number): number => unpack(n >>> 10);
export const unpackVehicleSteering = (n: number): number => unpack(n >>> 20);
export const quantVehicleWheel = (n: number): number => Math.round(n * 65536 / TAU) & 65535;
export const unpackVehicleWheel = (n: number): number => n * TAU / 65536;

/** Wheel support plane, chassis heave and ground contact, separate from body roll/pitch. */
export function packVehicleRide(pitch: number, roll: number, offset: number, grounded = true): number {
  const heave = Math.round(clamp(offset, -0.5, 0.5) * 1022) & 1023;
  return (angle(pitch) | (angle(roll) << 10) | (heave << 20) | (grounded ? 0x40000000 : 0)) >>> 0;
}
export const unpackVehicleGroundPitch = (n: number): number => unpack(n);
export const unpackVehicleGroundRoll = (n: number): number => unpack(n >>> 10);
export const unpackVehicleRideOffset = (n: number): number => { const v = (n >>> 20) & 1023; return (v & 512 ? v - 1024 : v) / 1022; };
export const vehicleRideGrounded = (n: number): boolean => (n & 0x40000000) !== 0;
export { vehicleDoor, withVehicleDoor } from "./vehicle-panels.ts";

/** Observer engine state is presentation data; the driver's prediction receives the full mechanical Body. */
export function packVehicleDrive(gear: number, rpm: number, shifting: boolean, lightMode = 0, missingPanels = 0): number {
  return ((Math.round(clamp(gear, -1, 12)) + 1) | (Math.round(clamp(rpm, 0, 32767)) << 4) | (shifting ? 1 << 19 : 0) | ((lightMode & 3) << 20) | (missingPanels << 22)) >>> 0;
}
export const unpackVehicleGear = (n: number): number => (n & 15) - 1;
export const unpackVehicleRpm = (n: number): number => (n >>> 4) & 32767;
export const unpackVehicleMissingPanels = (n: number): number => n >>> 22;
export const unpackVehicleLightMode = (n: number): number => (n >>> 20) & 3;
export const vehicleShifting = (n: number): boolean => (n & (1 << 19)) !== 0;
